import { createWriteStream } from 'fs';
import { mkdir } from 'fs/promises';
import { basename, extname, join } from 'path';
import axios from 'axios';
import { BROWSER_DOWNLOAD_HEADERS, BROWSER_USER_AGENT, withTransientRetry } from './http';
import { DOWNLOAD_RETRY_ATTEMPTS, DOWNLOAD_RETRY_DELAYS_MS } from './download';
import { callMistralChat } from './ai/mistral-chat';
import { CREDIT_STOP_NOTE, creditAllowsOcr } from './credit-gate';
import { MAX_PROBE_PAGES } from './export/financial-statements';
import { resolveReportSourceFiles, cleanupDownloadedFile } from './report-source';
import { extractReportContent } from './report-extract';
import { computeAnalysisRows } from './analysis';
import type { StatementScope } from './statement-scope';
import { normalizeLabelText } from './export/statement-shared';
import { addCustomReport, writeCustomSourceCheck } from './pipeline';
import type { ReportFile } from './vietstock-reports';
import type { DownloadedReport, FetchStatus } from './status';
import { DEFAULT_OCR_MODE, type OcrMode } from './ocr-mode';

// Nut "Them nguon rieng" (paste link web cong ty) - dung AI (Mistral chat,
// xem lib/ai/mistral-chat.ts) duyet trang de tu tim file BCTC quy vua ket
// thuc, vi khac Vietstock (co API JSON co cau truc san), website tung cong ty
// khong co quy uoc chung nao - phai "doc hieu" trang nhu nguoi that. Toi da
// MAX_HOPS lan nhay trang (vd tu trang chu -> "Quan he co dong" -> "Bao cao
// tai chinh") truoc khi ket luan "Chua co".
const MAX_HOPS = 4;
const MAX_LINKS_SENT_TO_AI = 150;
const MAX_PAGE_TEXT_CHARS = 6000;
const REQUEST_TIMEOUT_MS = 15000;

export type CustomSourceResult = { found: true; report: DownloadedReport } | { found: false; message: string };

// Nguoi dung tu dien (form "Them nguon rieng", app/CustomSourceForm.tsx) thay
// vi de trong/doan (2026-07-29, yeu cau nguoi dung sau khi phat hien Ma
// CK/Loai BCTC luon bi de trong hoac doan sai tren cac bao cao qua nguon
// rieng): website tung cong ty khong co quy uoc chung, khac Vietstock (co san
// stockCode/ky that qua API) nen KHONG the tu suy ra chinh xac - de nguoi
// dung nhap thang thay vi co doan qua AI/getPreviousQuarter.
export interface CustomSourceOverrides {
  stockCode: string;
  exchange: string;
  quarter: number;
  year: number;
  statementScope: StatementScope;
}

interface PageLink {
  href: string;
  text: string;
}

interface BrowseDecision {
  action: 'download' | 'visit' | 'not_found';
  url?: string;
  companyNameGuess?: string;
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

const RELEVANT_KEYWORDS = ['BAO CAO TAI CHINH', 'BCTC', 'QUAN HE CO DONG', 'NHA DAU TU', 'INVESTOR', 'FINANCIAL', 'REPORT', 'QUY'];

// Uu tien link "co ve lien quan" len dau (dua theo tu khoa trong text/href) -
// vi trang web that co the co hang tram link, chi gui toi da
// MAX_LINKS_SENT_TO_AI link cho AI (tranh prompt qua dai/ton token), khong
// muon cat mat dung link lien quan chi vi no nam cuoi trang.
function rankLinks(links: PageLink[]): PageLink[] {
  return [...links]
    .map((link) => {
      const normalized = normalizeLabelText(`${link.text} ${link.href}`);
      const score = RELEVANT_KEYWORDS.reduce((acc, kw) => acc + (normalized.includes(kw) ? 1 : 0), 0);
      return { link, score };
    })
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.link);
}

function extractPageContent(html: string, baseUrl: string): { text: string; links: PageLink[] } {
  const withoutScriptsAndStyles = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');

  const seen = new Set<string>();
  const links: PageLink[] = [];
  for (const match of withoutScriptsAndStyles.matchAll(/<a\s+[^>]*href=["']([^"'#][^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let absolute: string;
    try {
      absolute = new URL(match[1].trim(), baseUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:\/\//i.test(absolute) || seen.has(absolute)) continue;
    seen.add(absolute);
    const text = htmlToPlainText(match[2]).trim();
    links.push({ href: absolute, text: text || absolute });
  }

  return { text: htmlToPlainText(withoutScriptsAndStyles).slice(0, MAX_PAGE_TEXT_CHARS), links: rankLinks(links).slice(0, MAX_LINKS_SENT_TO_AI) };
}

async function askMistralForReportLink(input: {
  quarter: number;
  year: number;
  pageUrl: string;
  pageText: string;
  links: PageLink[];
}): Promise<BrowseDecision> {
  const linksList = input.links.map((link, i) => `${i + 1}. [${link.text}](${link.href})`).join('\n');
  const prompt = `Bạn đang giúp tìm file BÁO CÁO TÀI CHÍNH (BCTC) Quý ${input.quarter}/${input.year} của 1 công ty trên website của chính công ty đó.

Trang đang xem: ${input.pageUrl}

Nội dung trang (rút gọn):
"""
${input.pageText}
"""

Danh sách link trên trang (đã đánh số):
${linksList}

Trả lời ĐÚNG 1 JSON object, không giải thích gì thêm, theo đúng 1 trong 3 dạng:
- Nếu THẤY link tải trực tiếp file BCTC Quý ${input.quarter}/${input.year} (PDF hoặc Word): {"action": "download", "url": "<link tải file>", "companyNameGuess": "<tên công ty nếu đoán được, không thì bỏ qua>"}
- Nếu CHƯA thấy nhưng có link có thể dẫn tới trang chứa BCTC (vd "Quan hệ cổ đông", "Báo cáo tài chính", "Nhà đầu tư"): {"action": "visit", "url": "<link đó>"}
- Nếu KHÔNG có dấu hiệu gì liên quan: {"action": "not_found"}`;

  try {
    const raw = await callMistralChat(
      [
        { role: 'system', content: 'Bạn là trợ lý tìm kiếm tài liệu trên website doanh nghiệp, chỉ trả về JSON, không trả lời gì khác.' },
        { role: 'user', content: prompt },
      ],
      { jsonMode: true }
    );
    const parsed = JSON.parse(raw);
    if (parsed?.action === 'download' || parsed?.action === 'visit' || parsed?.action === 'not_found') {
      return parsed as BrowseDecision;
    }
  } catch (error) {
    console.error('custom-source: AI tra ve khong hop le', error);
  }
  return { action: 'not_found' };
}

async function downloadFile(fileUrl: string, destDir: string): Promise<string> {
  await mkdir(destDir, { recursive: true });
  const rawName = basename(new URL(fileUrl).pathname) || 'bctc';
  const filePath = join(destDir, `${Date.now()}-${decodeURIComponent(rawName)}`);

  // SUA 2026-10-20: dung CHUNG header trinh duyet voi lib/download.ts (xem
  // lib/http.ts) - truoc day file nay van gui UA ngan 'Mozilla/5.0', dung cai
  // da bi WAF/Cloudflare chan trong su co 404 Q3/2026.
  //
  // SUA 2026-10-23 (cung dot voi lib/download.ts, xem comment
  // isTransientNetworkError trong lib/http.ts): (1) them retry loi tam thoi -
  // truoc day 1 lan ket noi bi cat la mat han bao cao; (2) QUAN TRONG: them
  // `response.data.on('error')` - thieu no thi khi stream nguon loi giua
  // chung, writer khong bao gio phat 'finish' LAN 'error', Promise nay treo
  // VINH VIEN (khong phai bao loi - la treo han ca worker).
  return withTransientRetry(
    async () => {
      const response = await axios.get(fileUrl, {
        responseType: 'stream',
        headers: BROWSER_DOWNLOAD_HEADERS,
        timeout: REQUEST_TIMEOUT_MS,
      });
      await new Promise<void>((resolve, reject) => {
        const writer = createWriteStream(filePath);
        const fail = (error: unknown) => {
          response.data.destroy();
          writer.destroy();
          reject(error);
        };
        response.data.pipe(writer);
        writer.on('finish', () => resolve());
        writer.on('error', fail);
        response.data.on('error', fail);
      });
      return filePath;
    },
    // SUA 2026-10-25: dung CHUNG so lan thu + backoff voi lib/download.ts
    // (truoc day lang le an theo mac dinh 3 lan x 3s/10s, qua ngan so voi dot
    // nghen CDN keo dai hang chuc phut da lam mat 8 bao cao Q3/2026).
    { attempts: DOWNLOAD_RETRY_ATTEMPTS, delaysMs: DOWNLOAD_RETRY_DELAYS_MS, retryNotFound: true }
  );
}

// Tai + trich 3 bang 1 file BCTC tim duoc qua link nguon rieng - CHI trich 3
// bang (KHONG OCR toan van/ghi file xuat o day nua, xem lib/pipeline.ts va
// lib/export/full-document.ts - OCR toan van gio la buoc RIENG, chi lam luc
// user bam "Xuat" cho 1 bao cao cu the qua app/api/report-file).
async function downloadAndProcessCustomReport(
  fileUrl: string,
  companyNameGuess: string | undefined,
  ocrMode: OcrMode,
  overrides: CustomSourceOverrides
): Promise<DownloadedReport> {
  const destDir = join(process.cwd(), 'data', 'reports', 'custom');
  const filePath = await downloadFile(fileUrl, destDir);

  // try/finally: da OCR xong (hoac loi giua chung) deu xoa file goc - khong
  // con dung toi nua (xem lib/report-source.ts cleanupDownloadedFile).
  try {
    const fakeReportFile: ReportFile = {
      fileInfoID: 0,
      stockCode: overrides.stockCode,
      exchange: overrides.exchange,
      companyName: companyNameGuess?.trim() || new URL(fileUrl).hostname,
      financeUrl: fileUrl,
      fileUrl,
      title: 'Nguồn riêng',
      fullName: basename(filePath),
      fileExt: extname(filePath),
      lastUpdate: new Date(),
    };

    const { resolved, errors, filingStructureWarnings } = await resolveReportSourceFiles({ report: fakeReportFile, filePath });
    if (resolved.length === 0) {
      throw new Error(errors.join('; ') || 'Không nhận diện được định dạng file (chỉ hỗ trợ PDF/DOCX/DOC/ZIP/RAR)');
    }

    // Nguon rieng chi ung voi 1 cong ty/1 lan paste link - neu zip/rar chua
    // nhieu file, UU TIEN file DAU TIEN (khac batch Vietstock, xem
    // lib/pipeline.ts, vi o day khong co "danh sach nhieu cong ty" de tach
    // dong rieng), nhung THU LAN LUOT sang file tiep theo neu file dang xet
    // bi loai vi khong phai tieng Viet (extractReportContent tra ve null,
    // xem lib/report-extract.ts) - "file dau tien" trong 1 zip khong dam bao
    // la ban tieng Viet (thu tu entry phu thuoc Vietstock dong goi).
    let resolvedFile = resolved[0];
    let content: Awaited<ReturnType<typeof extractReportContent>> = null;
    for (const candidate of resolved) {
      content = await extractReportContent(candidate, ocrMode);
      if (content) {
        resolvedFile = candidate;
        break;
      }
    }
    if (!content) {
      throw new Error('Không tìm thấy bản tiếng Việt của BCTC trong file này (chỉ có bản dịch tiếng Anh hoặc nội dung không đọc được)');
    }
    return {
      source: 'custom',
      stockCode: fakeReportFile.stockCode,
      exchange: fakeReportFile.exchange,
      companyName: fakeReportFile.companyName,
      title: fakeReportFile.title,
      lastUpdate: fakeReportFile.lastUpdate.toISOString(),
      statementScope: overrides.statementScope,
      businessType: content.businessType,
      analysis: computeAnalysisRows(content.statements, content.businessType, content.unreliableCells),
      statements: content.statements,
      financeUrl: fileUrl,
      fileUrl,
      filePath: resolvedFile.filePath,
      format: resolvedFile.format,
      entryName: resolvedFile.entryName ?? null,
      periodYear: overrides.year,
      periodSlug: `Q${overrides.quarter}`,
      warnings: [...filingStructureWarnings, ...content.warnings],
    };
  } finally {
    await cleanupDownloadedFile(filePath);
  }
}

async function browseForReport(startUrl: string, ocrMode: OcrMode, overrides: CustomSourceOverrides): Promise<CustomSourceResult> {
  const { quarter, year } = overrides;
  const visited = new Set<string>();
  let currentUrl = startUrl;

  try {
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      if (visited.has(currentUrl)) break;
      visited.add(currentUrl);

      let html: string;
      try {
        const response = await axios.get<string>(currentUrl, { headers: { 'User-Agent': BROWSER_USER_AGENT }, timeout: REQUEST_TIMEOUT_MS });
        html = response.data;
      } catch (error) {
        console.error('custom-source: khong tai duoc trang', currentUrl, error);
        break;
      }

      const { text, links } = extractPageContent(html, currentUrl);
      const decision = await askMistralForReportLink({ quarter, year, pageUrl: currentUrl, pageText: text, links });

      if (decision.action === 'download' && decision.url) {
        let absoluteUrl: string;
        try {
          absoluteUrl = new URL(decision.url, currentUrl).toString();
        } catch {
          break;
        }
        const report = await downloadAndProcessCustomReport(absoluteUrl, decision.companyNameGuess, ocrMode, overrides);
        return { found: true, report };
      }

      if (decision.action === 'visit' && decision.url) {
        try {
          const nextUrl = new URL(decision.url, currentUrl).toString();
          if (!visited.has(nextUrl)) {
            currentUrl = nextUrl;
            continue;
          }
        } catch {
          // URL AI tra ve khong hop le - dung duyet, roi ve "Chua co" o duoi.
        }
      }

      break; // not_found, hoac url khong hop le
    }
  } catch (error) {
    console.error('custom-source: loi khong luong truoc', startUrl, error);
  }

  return { found: false, message: 'Chưa có' };
}

// Diem vao goi tu scripts/run-fetch.ts (mode=custom, chay tren GitHub Actions
// runner - xem .github/workflows/fetch-bctc.yml) - LUON ghi lai
// lastCustomSourceCheck (ke ca found:false) qua writeCustomSourceCheck, day la
// cach DUY NHAT app/CustomSourceForm.tsx (polling app/api/fetch-status) biet
// duoc "da chay xong" thay vi cho toi khi het thoi gian poll.
export async function runCustomSourceCheck(
  url: string,
  requestId: string,
  overrides: CustomSourceOverrides,
  ocrMode: OcrMode = DEFAULT_OCR_MODE
): Promise<FetchStatus> {
  if (!(await creditAllowsOcr(MAX_PROBE_PAGES, ocrMode, `BCTC ${overrides.stockCode} từ link riêng`))) {
    return writeCustomSourceCheck({ requestId, url, found: false, message: CREDIT_STOP_NOTE });
  }
  const result = await browseForReport(url, ocrMode, overrides);

  if (result.found) {
    addCustomReport(result.report);
    return writeCustomSourceCheck({ requestId, url, found: true, message: '' });
  }

  return writeCustomSourceCheck({ requestId, url, found: false, message: result.message });
}
