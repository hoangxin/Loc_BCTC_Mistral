// OCR TOAN VAN theo "phieu" (ocr-online/jobs/<job_id>.json) - dung cho skill ocr-market-data chay tren may chu
// dam may cua Claude Cowork (khong co cho cat MISTRAL_API_KEY an toan). Key CHI nam trong GitHub Secrets cua repo
// nay; workflow .github/workflows/ocr-online.yml chay script nay khi co phieu moi duoc day len nhanh ocr-online.
//
// TUAN THU CLAUDE.md cua repo:
//  - KHONG tu viet vong lap goi OCR: goi THANG 2 client production callMistralOcrBatch (mac dinh, re hon) /
//    callMistralOcr (sync) voi `pages` cu the - y het cach lib/export/financial-statements.ts goi, nen pacing
//    1.100 trang/phut tinh DUNG so trang (khong de pageCount = 0 nhu full-document.ts).
//  - Moi request tai file di qua lib/http.ts (BROWSER_DOWNLOAD_HEADERS + withTransientRetry).
//  - Xac nhan chi phi: moi phieu ghi quoted_pages = so trang Claude da bao gia va nguoi dung vua dong y
//    trong cuoc tro chuyen cho RIENG lan nay (khong phai tran trang co dinh). Tong so trang CAN OCR
//    (sau khi tru cache) vuot quoted_pages -> dung ca phieu, KHONG goi OCR trang nao.
//  - Luu output tho NGAY sau moi lan goi thanh cong (results/<sha>.part.md), cache theo sha256 noi dung file:
//    file da co results/<sha>.md thi KHONG bao gio OCR lai.
//
// Dinh dang phieu:
// { "job_id": "HPG-20261209-1530", "ma": "HPG", "ocr_mode": "batch" | "sync", "quoted_pages": 316,
//   "items": [ { "url": "https://...pdf", "loai": "BCTN", "nhan": "2025", "referer": "https://...",
//                "zip_member": "ten-file-trong-zip.pdf", "zip_index": 3 (chi khi url la file .zip) } ] }
// Ket qua: ocr-online/status/<job_id>.json (trang thai tung muc) + ocr-online/results/<sha256>.md.
//
// OCR_ONLINE_DRY_RUN=1: chay het moi buoc (tai, dem trang, cache, kiem tra so trang) nhung KHONG goi Mistral -
// dung de kiem thu mien phi.

import { existsSync } from 'fs';
import { mkdir, readdir, readFile, rename, writeFile, rm } from 'fs/promises';
import { createHash } from 'crypto';
import { join } from 'path';
import { tmpdir } from 'os';
import axios from 'axios';
import AdmZip from 'adm-zip';
import { PDFDocument } from 'pdf-lib';
import { BROWSER_DOWNLOAD_HEADERS, withTransientRetry } from '../lib/http';
import { callMistralOcrBatch } from '../lib/ai/mistral-ocr-batch';
import { callMistralOcr } from '../lib/ai/mistral-ocr';
import { parseOcrMode, type OcrMode } from '../lib/ocr-mode';
import { CREDIT_STOP_NOTE, creditAllowsOcr } from '../lib/credit-gate';

const ROOT = 'ocr-online';
const JOB_DIR = join(ROOT, 'jobs');
const RES_DIR = join(ROOT, 'results');
const STATUS_DIR = join(ROOT, 'status');
// So trang moi lan goi client: production cat file con vai chuc trang de payload nho (tranh HTTP 400 cua gateway
// Mistral voi file nguyen ban vai chuc MB - xem comment trong lib/ai/mistral-ocr-batch.ts).
const CHUNK_PAGES = 25;
const DRY_RUN = process.env.OCR_ONLINE_DRY_RUN === '1';

interface JobItem { url: string; loai: string; nhan?: string; referer?: string; zip_member?: string; zip_index?: number }
interface Job { job_id: string; ma: string; ocr_mode?: string; quoted_pages: number; items: JobItem[] }
interface ItemStatus {
  url: string; loai: string; nhan?: string; state: string; sha256?: string; pages?: number;
  result?: string; cached?: boolean; error?: string;
}
interface JobStatus {
  job_id: string; ma: string; state: string; ocr_mode: OcrMode; quoted_pages: number;
  pages_to_ocr?: number; started_at: string; finished_at?: string; dry_run: boolean; items: ItemStatus[]; note?: string;
}

async function saveStatus(st: JobStatus): Promise<void> {
  await writeFile(join(STATUS_DIR, `${st.job_id}.json`), JSON.stringify(st, null, 1) + '\n', 'utf8');
}

async function download(item: JobItem): Promise<Buffer> {
  const url = item.url.startsWith('http://') ? 'https://' + item.url.slice('http://'.length) : item.url;
  const headers = { ...BROWSER_DOWNLOAD_HEADERS, ...(item.referer ? { Referer: item.referer } : {}) };
  const res = await withTransientRetry(
    () => axios.get<ArrayBuffer>(url, { responseType: 'arraybuffer', headers, timeout: 240_000, maxRedirects: 5 }),
    { attempts: 3, retryNotFound: false }
  );
  return Buffer.from(res.data);
}

async function ocrFile(filePath: string, totalPages: number, mode: OcrMode, partPath: string): Promise<string> {
  const parts: string[] = [];
  for (let start = 0; start < totalPages; start += CHUNK_PAGES) {
    const pages = Array.from({ length: Math.min(CHUNK_PAGES, totalPages - start) }, (_, i) => start + i);
    const result = mode === 'sync' ? await callMistralOcr(filePath, { pages }) : await callMistralOcrBatch(filePath, { pages });
    // Tai lieu gui di da cat con dung `pages` (danh so lai tu 0) - tra ve dung thu tu trang trong lat cat.
    const md = result.pages.sort((a, b) => a.index - b.index).map((p) => p.markdown).join('\n\n');
    parts.push(`<!-- trang ${start + 1}-${start + pages.length} -->\n${md}`);
    // Luu output tho NGAY (CLAUDE.md muc 4) - loi o lat cat sau khong lam mat lat cat da tra tien.
    await writeFile(partPath, parts.join('\n\n'), 'utf8');
    console.log(`  OCR xong trang ${start + 1}-${start + pages.length}/${totalPages}`);
  }
  return parts.join('\n\n');
}

async function processJob(jobFile: string): Promise<void> {
  const job = JSON.parse(await readFile(join(JOB_DIR, jobFile), 'utf8')) as Job;
  const statusPath = join(STATUS_DIR, `${job.job_id}.json`);
  if (existsSync(statusPath)) {
    const old = JSON.parse(await readFile(statusPath, 'utf8')) as JobStatus;
    if (['XONG', 'VUOT_SO_TRANG_DA_BAO_GIA', 'PHIEU_SAI'].includes(old.state)) {
      console.log(`Bo qua phieu ${job.job_id}: da xu ly (${old.state}).`);
      return;
    }
  }
  const mode = parseOcrMode(job.ocr_mode);
  const st: JobStatus = {
    job_id: job.job_id, ma: job.ma, state: 'DANG_CHAY', ocr_mode: mode, quoted_pages: job.quoted_pages,
    started_at: new Date().toISOString(), dry_run: DRY_RUN, items: [],
  };
  if (!job.job_id || !Array.isArray(job.items) || !(job.quoted_pages > 0)) {
    st.state = 'PHIEU_SAI';
    st.note = 'Phieu thieu job_id, items hoac quoted_pages > 0.';
    await saveStatus(st);
    return;
  }
  await saveStatus(st);

  // Buoc 1 (mien phi): tai, kiem tra PDF, sha256, dem trang, kiem tra cache.
  const work = join(tmpdir(), `ocr-online-${job.job_id}`);
  await mkdir(work, { recursive: true });
  const ready: { idx: number; path: string }[] = [];
  for (const [idx, item] of job.items.entries()) {
    const s: ItemStatus = { url: item.url, loai: item.loai, nhan: item.nhan, state: 'CHO' };
    st.items.push(s);
    try {
      let buf = await download(item);
      if (buf.subarray(0, 2).toString('latin1') === 'PK') {
        // File zip (Vietstock hay dong goi tai lieu DHDCD/BCTC thanh .zip): lay dung file PDF ma phieu chi dinh.
        if (!item.zip_member) throw new Error('File zip nhung phieu khong ghi zip_member');
        const entries = new AdmZip(buf).getEntries();
        // Khop theo ten; neu ten lech ma hoa (zip khong gan co UTF-8) thi dung thu tu, nhung chi khi muc do la PDF.
        const byIdx = item.zip_index !== undefined ? entries[item.zip_index] : undefined;
        const entry = entries.find((e) => e.entryName === item.zip_member)
          ?? (byIdx && byIdx.entryName.toLowerCase().endsWith('.pdf') ? byIdx : undefined);
        if (!entry) throw new Error(`Khong thay ${item.zip_member} trong file zip`);
        buf = entry.getData();
      }
      if (buf.subarray(0, 4).toString('latin1') !== '%PDF') throw new Error('Khong phai PDF (HTML/dang nhap?)');
      s.sha256 = createHash('sha256').update(buf).digest('hex');
      s.pages = (await PDFDocument.load(buf, { ignoreEncryption: true })).getPageCount();
      s.result = join(RES_DIR, `${s.sha256}.md`);
      if (existsSync(s.result)) {
        s.state = 'XONG';
        s.cached = true;
        continue;
      }
      const p = join(work, `${idx}.pdf`);
      await writeFile(p, buf);
      ready.push({ idx, path: p });
    } catch (e) {
      s.state = 'LOI_TAI';
      s.error = e instanceof Error ? e.message : String(e);
    }
  }
  // Trung noi dung trong cung phieu: chi OCR 1 lan.
  const seen = new Set<string>();
  const todo = ready.filter(({ idx }) => {
    const sha = st.items[idx].sha256!;
    if (seen.has(sha)) { st.items[idx].state = 'XONG'; st.items[idx].cached = true; return false; }
    seen.add(sha);
    return true;
  });
  st.pages_to_ocr = todo.reduce((n, { idx }) => n + (st.items[idx].pages ?? 0), 0);
  if (st.pages_to_ocr > job.quoted_pages) {
    st.state = 'VUOT_SO_TRANG_DA_BAO_GIA';
    st.note = `Can OCR ${st.pages_to_ocr} trang, vuot ${job.quoted_pages} trang da bao gia. Khong goi OCR trang nao.`;
    st.finished_at = new Date().toISOString();
    await saveStatus(st);
    return;
  }
  await saveStatus(st);
  if (!DRY_RUN && !(await creditAllowsOcr(st.pages_to_ocr, mode, `${job.ma}, ${st.pages_to_ocr} trang`))) {
    // Dung lai trang thai nay (khong dat ten moi): workflow va skill ocr-market-data deu hieu la phieu da dung han,
    // khong tu chay lai va khong tinh vao chi phi ngay. Ly do that nam o note; muon OCR thi gui phieu moi.
    st.state = 'VUOT_SO_TRANG_DA_BAO_GIA';
    st.note = CREDIT_STOP_NOTE;
    st.finished_at = new Date().toISOString();
    await saveStatus(st);
    return;
  }

  // Buoc 2 (TON PHI): OCR tung file chua co cache.
  for (const { idx, path } of todo) {
    const s = st.items[idx];
    const part = join(RES_DIR, `${s.sha256}.part.md`);
    try {
      s.state = 'DANG_OCR';
      await saveStatus(st);
      const md = DRY_RUN ? `(DRY RUN - khong goi Mistral) ${s.pages} trang` : await ocrFile(path, s.pages!, mode, part);
      const header = `<!-- ocr-online: ma=${job.ma} loai=${s.loai} nhan=${s.nhan ?? ''} nguon=${s.url} sha256=${s.sha256} ` +
        `trang=${s.pages} mode=${mode} model=${process.env.MISTRAL_OCR_MODEL || 'mistral-ocr-latest'} luc=${new Date().toISOString()} -->\n`;
      if (DRY_RUN) {
        s.state = 'DRY_RUN_OK';
      } else {
        await writeFile(part, header + md, 'utf8');
        await rename(part, s.result!);
        s.state = 'XONG';
      }
    } catch (e) {
      s.state = 'LOI_OCR';
      s.error = e instanceof Error ? e.message : String(e);
    }
    await saveStatus(st);
  }
  st.state = st.items.every((i) => ['XONG', 'DRY_RUN_OK'].includes(i.state)) ? 'XONG' : 'XONG_CO_LOI';
  st.finished_at = new Date().toISOString();
  await saveStatus(st);
  await rm(work, { recursive: true, force: true });
}

async function main(): Promise<void> {
  if (!DRY_RUN && !process.env.MISTRAL_API_KEY) throw new Error('Thieu MISTRAL_API_KEY (GitHub Secrets).');
  await mkdir(RES_DIR, { recursive: true });
  await mkdir(STATUS_DIR, { recursive: true });
  const jobs = (await readdir(JOB_DIR)).filter((f) => f.endsWith('.json')).sort();
  for (const f of jobs) {
    console.log(`Phieu ${f}`);
    await processJob(f);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
