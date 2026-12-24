import { writeFileSync, renameSync, mkdirSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { getPreviousQuarter } from './quarter';
import { resolveQuarterTerm, fetchReportFilesForTerm, type ReportTerm, type ReportFile } from './vietstock-reports';
import { periodDisplayLabel, periodFolderSlug } from './period-label';
import { filterReports, filterExclusionReason } from './filter';
import { downloadOne, DownloadTimeoutError } from './download';
import { sleep } from './http';
import { creditAllowsOcr } from './credit-gate';
import { resolveReportSourceFiles, cleanupDownloadedFile, type ResolvedReportFile } from './report-source';
import { extractReportContent, type ReportContentResult } from './report-extract';
import { hasBothPrimaryStatements, MAX_PROBE_PAGES, shouldRetryIncompleteReport } from './export/financial-statements';
import { computeAnalysisRows } from './analysis';
import { classifyStatementScope } from './statement-scope';
import { saveProductionOcrMarkdown } from './ocr-markdown-store';
import type { FetchStatus, DownloadedReport, FailedReport, ExcludedReport } from './status';
import { reportIdentityKey } from './report-identity';
import { DEFAULT_OCR_MODE, type OcrMode } from './ocr-mode';

const DATA_DIR = join(process.cwd(), 'data');

// SUA 2026-10-25: trang thai khong con nam o 1 file data/latest-fetch.json ma
// tach thanh data/fetch-status/{index,<ky>}.json - xem lib/status-store.ts ve
// ly do (file don da 52MB, va moi lan chay commit lai toan bo). Re-export o
// day de MOI noi dang goi readStatus tu '@/lib/pipeline' khong phai sua gi.
//
// Cac chot cu van giu nguyen trong status-store: backfill interruptedReports/
// excludedReports khi doc du lieu ghi boi ban cu (SUA 2026-07-20/07-21), va
// ghi qua file tam roi rename cho atomic (SUA 2026-07-20, sau su co Mistral
// nghen hang doi lam batch chay ~30 phut ma ket qua chi ghi 1 lan o cuoi).
export { readStatus, readStatusMeta } from './status-store';
import { readStatus, writeStatus } from './status-store';

// Dung cho lib/custom-source.ts - them 1 bao cao tim duoc qua "nguon rieng"
// vao CUNG danh sach voi bao cao Vietstock, khong tao trang thai rieng (giu 1
// nguon du lieu duy nhat cho UI).
export function addCustomReport(report: DownloadedReport): FetchStatus {
  const status = readStatus();
  status.reports = [...status.reports, report];
  status.generatedAt = new Date().toISOString();
  writeStatus(status);
  return status;
}

// Dung cho lib/custom-source.ts - ghi ket qua "tim/khong tim thay" (xem
// FetchStatus.lastCustomSourceCheck) - LUON goi (ke ca found:false) de
// app/CustomSourceForm.tsx (polling) phan biet duoc "chua xong" voi "xong
// nhung khong thay".
export function writeCustomSourceCheck(check: NonNullable<FetchStatus['lastCustomSourceCheck']>): FetchStatus {
  const status = readStatus();
  status.lastCustomSourceCheck = check;
  status.generatedAt = new Date().toISOString();
  writeStatus(status);
  return status;
}

// Nut "Xoa" o tab Ket qua (app/ClearResultsButton.tsx, dispatch qua
// app/api/clear-results, mode=clear) - xoa ket qua da tich luy tu truoc den
// nay (nguoc lai voi runFetchPipeline moi lan chi BO SUNG, khong tu xoa - xem
// comment o duoi).
//
// SUA 2026-07-17 (yeu cau nguoi dung - moi tab "Ket qua {ky}" can nut "Xoa
// ket qua" rieng, co the xoa CHI vai bao cao da tick thay vi luon xoa het):
// them tham so filePaths TUY CHON. Khong truyen (hoac mang rong) = giu nguyen
// hanh vi cu (xoa TOAN BO, ve trang thai rong nhu chua tung chay lan nao).
// Co truyen = CHI loai cac report co filePath khop khoi status.reports, giu
// nguyen totalFound/totalMatched/downloaded/failed (cac so nay mo ta 1 LAN
// CHAY cu the trong qua khu, khong phai dem song theo reports.length hien
// tai - xoa vai report cu KHONG lam sai lech y nghia cua chung).
export function clearResults(filePaths?: string[]): FetchStatus {
  if (!filePaths || filePaths.length === 0) {
    const status: FetchStatus = {
      running: false,
      generatedAt: new Date().toISOString(),
      periodLabel: null,
      year: null,
      totalFound: 0,
      totalMatched: 0,
      downloaded: 0,
      failed: [],
      interruptedReports: [],
      excludedReports: [],
      reports: [],
      lastCustomSourceCheck: null,
    };
    writeStatus(status);
    return status;
  }

  const toRemove = new Set(filePaths);
  const status = readStatus();
  status.reports = status.reports.filter((report) => !toRemove.has(report.filePath));
  status.generatedAt = new Date().toISOString();
  writeStatus(status);
  return status;
}

// Khoa nhan dien "cung 1 bao cao" khi cong don ket qua qua nhieu lan "Tai
// BCTC" (xem runFetchPipeline duoi) - ma CK + ky (nam+hau to) + tieu de (da
// phan biet Hop nhat/Rieng le vi title Vietstock luon ghi ro, vd "BCTC Hợp
// nhất quý 2 năm 2026" khac "BCTC Công ty mẹ quý 2 năm 2026"). Dinh nghia
// dung chung o lib/report-identity.ts (khong co import Node-only) de
// app/FetchControls.tsx (client) tinh truoc cung 1 khoa nay khi tu tick sẵn
// cac bao cao con thieu luc bam "Tu lan tai cuoi".
//
// GIA DINH TREN ("title Vietstock luon ghi ro") KHONG PHAI LUC NAO CUNG DUNG
// (bug that: VCI Q2/2026, 2026-07-21) - xem dedupeReportsWithinRun duoi.

const CORRECTION_NOTICE_WARNING_PREFIX = 'CANH BAO: day co ve la CONG VAN DINH CHINH';

// Khu trung cho 2 danh sach CONG DON qua nhieu lan chay (failed /
// excludedReports - xem buildStatus trong runFetchPipeline). Khoa dinh danh
// dung DUNG cap stockCode+title ma buildStatus van dung de doi chieu "da
// thanh cong", GIU BAN CUOI CUNG (moi nhat) trong khi van giu nguyen THU TU
// xuat hien dau tien - de danh sach tren UI khong nhay lung tung giua cac lan
// chay. Khong dung cho `reports` (da co dedupeReportsWithinRun voi quy tac
// uu tien rieng - cong van dinh chinh/scope/lastUpdate).
export function dedupeByIdentityKeepingLast<T extends { stockCode: string; title: string }>(items: T[]): T[] {
  const latestByKey = new Map<string, T>();
  for (const item of items) latestByKey.set(`${item.stockCode}::${item.title}`, item);
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const key = `${item.stockCode}::${item.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(latestByKey.get(key)!);
  }
  return result;
}

// Loc TRUNG LAP trong PHAM VI 1 LAN CHAY - khac han dedup o buildStatus duoi
// (newKeys/keptReports, CHI so sanh report MOI voi report DA CO TU TRUOC).
// Bug that phat hien 2026-07-21: VCI Q2/2026 co 2 fileInfoID KHAC NHAU tren
// Vietstock (1 file PDF le luc 01:14, 10 phut sau dong lai thanh zip luc
// 01:24 - co ve Vietstock tu dang lai) nhung CUNG mot title chung chung
// "BCTC quý 2 năm 2026" (khong ghi ro Hop nhat/Rieng le nhu gia dinh o tren) -
// ca 2 deu qua duoc filterReports + OCR thanh cong doc lap, cho ra 2 dong KET
// QUA TRUNG (cung reportIdentityKey) trong CUNG 1 lan chay - dedup cu khong
// bat duoc vi no khong so sanh CAC report moi VOI NHAU.
//
// Uu tien xu ly 1 nhom trung (yeu cau nguoi dung 2026-07-21):
// 1. Neu 1/nhieu ban la CONG VAN DINH CHINH (warnings[0] bat dau bang
//    CORRECTION_NOTICE_WARNING_PREFIX, xem isCorrectionNoticeMarkdown trong
//    lib/export/financial-statements.ts) va CON LAI KHONG phai - loai BO cac
//    ban cong van dinh chinh (uu tien ban BCTC that).
// 2. Neu sau (1) van con >1 ban VA statementScope KHAC NHAU (vd "Hợp nhất"
//    vs "Chung") - coi la 2 TAI LIEU THAT SU KHAC NHAU (Vietstock dat title
//    chung chung nen khong phan biet duoc chi qua ten) - GIU CA HAI, KHONG
//    tu y bo bat ky ban nao (an toan hon la doan sai va mat du lieu that).
// 3. Neu van con >1 ban CUNG statementScope (nhu VCI - ca 2 deu "Chung",
//    cung noi dung/canh bao, chi khac gio Vietstock dang lai) - coi la TAI
//    UPLOAD LAI cung 1 tai lieu, GIU BAN MOI NHAT (lastUpdate lon nhat).
//
// BO SUNG BUOC (1b) 2026-11-09 - bug that DDM Q3/2026 (nguoi dung bao "DDM
// dang thieu toan bo chi tieu"), xac nhan qua log GitHub Actions cua chinh
// lan chay da sinh ra du lieu: DDM co HAI ho so cung title/cung pham vi "Hợp
// nhất" tren Vietstock - 1 file .zip (ben trong la BCTC that, 10 trang, parse
// ra 110 dong BCDKT + 22 dong KQKD) va 1 file .pdf chi DUNG 1 TRANG, dang
// trang bia/van ban phu, ca 3 bang deu 0 dong. Ban .pdf 1 trang lai co
// lastUpdate MOI HON (Vietstock dang lai sau), nen buoc (3) "giu ban moi
// nhat" da chon dung ban KHONG CO SO LIEU NAO va loai han ban BCTC that -
// bao cao ra rong sach, moi chi tieu "—", ma khong co canh bao nao ro nguyen
// nhan. (Lop loc "van ban phu" san co - dropShortAncillaryPdfs trong
// lib/report-source.ts, va `usable`/hasBothPrimaryStatements trong chinh ham
// chay pipeline o duoi - CHI so sanh cac file BEN TRONG 1 ho so, khong the
// thay 2 ho so RIENG BIET nhu truong hop nay.)
//
// Quy tac moi: TRUOC khi xet pham vi/thoi gian, neu trong nhom co >=1 ban
// doc duoc CA HAI bang bat buoc (BCDKT + KQKD, xem hasBothPrimaryStatements -
// dung dung tieu chuan ma pipeline da dung de quyet dinh "file nay da cho du
// lieu that") thi CHI giu cac ban do. Noi cach khac: khong bao gio de 1 ban
// rong thang 1 ban co so lieu, bat ke no moi hon hay pham vi khac. Neu KHONG
// ban nao doc duoc du 2 bang (vd ca ho so that su bi scan hong), giu nguyen
// toan bo nhom nhu truoc de canh bao "ca 3 bang rong" van noi len binh thuong
// - khong tu dong ket luan ban nao dung.
// Export de script kiem chung (scripts/_debug-dedupe-*.ts) goi duoc DUNG ham
// production nay thay vi dung lai logic rieng - chi co lib/pipeline.ts goi no
// trong luong that.
export function dedupeReportsWithinRun(reports: DownloadedReport[]): DownloadedReport[] {
  const groups = new Map<string, DownloadedReport[]>();
  for (const report of reports) {
    const key = reportIdentityKey(report);
    const group = groups.get(key);
    if (group) group.push(report);
    else groups.set(key, [report]);
  }

  const result: DownloadedReport[] = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }
    const isCorrectionNotice = (r: DownloadedReport) => r.warnings[0]?.startsWith(CORRECTION_NOTICE_WARNING_PREFIX) ?? false;
    const nonCorrectionNotice = group.filter((r) => !isCorrectionNotice(r));
    const afterCorrectionNotice = nonCorrectionNotice.length > 0 ? nonCorrectionNotice : group;

    // (1b) Uu tien ban DOC DUOC DU BCDKT + KQKD - xem comment dau ham (bug
    // that DDM Q3/2026: ban .pdf 1 trang rong nhung moi hon da thang ban BCTC
    // that 10 trang).
    const withPrimaryStatements = afterCorrectionNotice.filter((r) => hasBothPrimaryStatements(r.statements));
    const candidates = withPrimaryStatements.length > 0 ? withPrimaryStatements : afterCorrectionNotice;
    if (withPrimaryStatements.length > 0 && withPrimaryStatements.length < afterCorrectionNotice.length) {
      for (const dropped of afterCorrectionNotice.filter((r) => !hasBothPrimaryStatements(r.statements))) {
        console.log(
          'bo ban trung lap khong doc duoc du BCDKT+KQKD (da co ban khac cung bao cao co so lieu that)',
          dropped.stockCode,
          dropped.filePath
        );
      }
    }

    const scopes = new Set(candidates.map((r) => r.statementScope));
    if (scopes.size > 1) {
      result.push(...candidates);
      continue;
    }

    const newest = candidates.reduce((a, b) => (new Date(b.lastUpdate).getTime() > new Date(a.lastUpdate).getTime() ? b : a));
    result.push(newest);
  }
  return result;
}

function buildStatementScopeInput(
  resolved: ResolvedReportFile,
  contentText: string | undefined
): { metadataText: string; contentText?: string } {
  const metadataText = [resolved.report.title, resolved.report.fullName, resolved.entryName].filter(Boolean).join(' ');
  return { metadataText, contentText };
}

export interface RunFetchPipelineOptions {
  // Luong MOI (web UI, xem app/FetchControls.tsx): 1 ky da chon TU DANH SACH
  // THAT cua Vietstock (app/api/report-terms, lib/vietstock-reports.ts
  // fetchReportTerms) - co the la Quy 1-4, "6T", "9T", hoac "Nam", KHONG chi
  // Quy nhu truoc (xem lib/period-label.ts).
  term?: ReportTerm;
  // Luong CU (CLI, scripts/run-fetch.ts qua FETCH_QUARTER/FETCH_YEAR) - chi
  // ho tro Quy 1-4, se tu quy doi sang ReportTerm o duoi.
  quarter?: number;
  year?: number;
  // "Tu lan tai cuoi" (app/FetchControls.tsx) - CHI tai bu nhung bao cao CHUA
  // co san trong ket qua da tich luy cua CHINH ky nay (so khop qua
  // reportIdentityKey), BAT KE bao cao do xuat hien tren Vietstock truoc hay
  // sau lan tai gan nhat.
  //
  // SUA 2026-07-20 (yeu cau nguoi dung, thay the hoan toan ban cu loc theo
  // THOI GIAN "lastUpdate >= X gio truoc"): ban cu bo sot dung truong hop
  // nguoi dung mo ta - 1 bao cao (B/C) da xuat hien tren Vietstock TRUOC lan
  // tai gan nhat (lastUpdate < moc gio) nhung CHUA tung tai duoc (vd bi
  // timeout Mistral giua chung o 1 lan chay truoc, hoac lan do chi chon tay
  // vai bao cao thay vi tai het) - ban cu se KHONG BAO GIO tai lai duoc B/C vi
  // lastUpdate cua chung da qua cu so voi moc gio, du chung van con thieu that
  // su. Loc theo SU HIEN DIEN (co/chua co trong reports) thay vi THOI GIAN
  // giai quyet dung goc van de nay - xem scopedReports duoi.
  onlyMissing?: boolean;
  // Loc theo so luong - gioi han lay N bao cao moi cap nhat gan nhat. Luon co
  // the chon (moi ky), rieng Quy "vua qua" UI cho chon giua day va onlyMissing.
  reportLimit?: number;
  // Tick chon tay tung bao cao (app/FetchControls.tsx, mode 'select') - danh
  // sach ReportFile.fileInfoID. Khi co mat (mang khong rong), UU TIEN CAO
  // NHAT - ghi de hoan toan onlyMissing/reportLimit, CHI tai dung cac bao cao
  // nay (xem scopedReports duoi).
  selectedFileInfoIds?: number[];
  // Sync/batch (yeu cau nguoi dung 2026-07-21, xem lib/ocr-mode.ts) - nguoi
  // dung chon tren UI (app/FetchControls.tsx) moi lan "Tai BCTC". Khong
  // truyen = DEFAULT_OCR_MODE (batch, giu hanh vi cu cho caller CLI/script cu
  // chua sua, vd scripts/run-fetch.ts khi khong co FETCH_OCR_MODE).
  ocrMode?: OcrMode;
}

// Dung chung boi ca CLI (scripts/run-fetch.ts) va GitHub Actions
// (.github/workflows/fetch-bctc.yml, dispatch tu app/api/trigger-fetch) - ca
// hai deu chi la caller cua cung 1 pipeline.
//
// Flow (chot 2026-07-06, don gian hoa lai theo dung y dinh goc cua user: OCR
// 3 bang la buoc RE luc "Tai BCTC", OCR TOAN VAN la buoc RIENG, TON KEM hon,
// CHI lam khi user chon xuat 1 bao cao cu the - xem lib/export/full-document.ts,
// app/api/report-file/route.ts): tai TAT CA bao cao trong ky -> chuan hoa
// dinh dang (pdf/docx/doc, giai nen zip/rar neu can - lib/report-source.ts) ->
// trich 3 bang (Mistral OCR pham vi truoc "Thuyet minh" cho pdf, doc truc
// tiep cho docx/doc - lib/report-extract.ts) -> ap tieu chi doc BCTC
// (lib/analysis.ts, hien TODO) -> phan loai Hop nhat/Rieng le/Chung
// (lib/statement-scope.ts) cho TAT CA bao cao trich thanh cong -> ghi
// data/latest-fetch.json (CHI file nay, KHONG con ghi .xlsx/.clean.pdf o day
// nua - buoc do dua sang luc user bam "Xuat", tai lai file goc tu fileUrl).
export async function runFetchPipeline(options: RunFetchPipelineOptions = {}): Promise<FetchStatus> {
  const term: ReportTerm =
    options.term ??
    (await (async () => {
      const { quarter, year } = options.quarter && options.year ? { quarter: options.quarter, year: options.year } : getPreviousQuarter();
      const resolved = await resolveQuarterTerm(quarter, year);
      if (!resolved) throw new Error(`vietstock: khong tim thay ky bao cao "Quý ${quarter}" nam ${year}`);
      return resolved;
    })());
  const ocrMode: OcrMode = options.ocrMode ?? DEFAULT_OCR_MODE;

  writeStatus({ ...readStatus(), running: true, error: undefined });

  try {
    console.time('[perf] fetchReportFilesForTerm');
    const allReports = await fetchReportFilesForTerm(term);
    console.timeEnd('[perf] fetchReportFilesForTerm');

    // Doc TRUOC khi loc scopedReports (can cho nhanh onlyMissing duoi day) va
    // dung lam nen cho MOI lan flushProgress o cuoi ham, xem comment tai do.
    const previousStatus = readStatus();
    const periodSlug = periodFolderSlug(term);

    // Loc theo dung tham so caller truyen (xem comment RunFetchPipelineOptions
    // o tren) - KHONG tu gate theo loai ky o day, UI (app/FetchControls.tsx)
    // da quyet dinh lua chon nao duoc phep hien cho tung loai ky.
    let scopedReports = allReports;
    if (options.selectedFileInfoIds && options.selectedFileInfoIds.length > 0) {
      const idSet = new Set(options.selectedFileInfoIds);
      scopedReports = allReports.filter((r) => idSet.has(r.fileInfoID));
    } else if (options.onlyMissing) {
      // SUA 2026-07-23 (bug that NGHIEM TRONG QTP Q2/2026): TRUOC DAY coi 1
      // bao cao la "DA CO" (bo qua vinh vien khoi moi lan chay sau, ke ca sau
      // khi code fix duoc ap dung) chi dua vao reportIdentityKey TON TAI,
      // KHONG can biet du lieu do co doc duoc gi khong - QTP bi loc nham file
      // that (bug rieng, da sua o lib/report-source.ts) chi con lai 2 van ban
      // phu RONG ca 3 bang duoc luu vao cache, khien MOI lan chay incremental
      // sau (ke ca sau khi bug loc file da duoc sua) van coi QTP la "xong",
      // khong bao gio tai lai - fix code "tuong nhu hoat dong" nhung du lieu
      // that khong bao gio duoc lam moi. Loai khoi existingKeys (cho phep tai
      // lai) bat ky bao cao nao con THIEU BANG (xem shouldRetryIncompleteReport,
      // lib/export/financial-statements.ts - chi tru 2 truong hop biet CHAC
      // se rong VINH VIEN du tai may lan (cong van dinh chinh/thu tu bang sai
      // THAT cua chinh tai lieu goc) de tranh vong lap tai lai vo ich mai mai.
      const existingKeys = new Set(
        previousStatus.reports
          .filter(
            (r) =>
              r.periodYear === term.yearPeriod &&
              r.periodSlug === periodSlug &&
              !shouldRetryIncompleteReport(r.statements, r.warnings)
          )
          .map(reportIdentityKey)
      );
      scopedReports = allReports.filter((r) => !existingKeys.has(`${r.stockCode}::${term.yearPeriod}-${periodSlug}::${r.title}`));
    } else if (options.reportLimit) {
      scopedReports = [...allReports]
        .sort((a, b) => b.lastUpdate.getTime() - a.lastUpdate.getTime())
        .slice(0, options.reportLimit);
    }

    // Loc so bo theo metadata (san GD, "Rieng le"/Cong ty me trong title/fullName...)
    // TRUOC khi tai - xem lib/filter.ts. Rieng, khong lien quan toi tieu chi
    // loc theo noi dung so lieu.
    const matched = filterReports(scopedReports);

    // Ghi lai LY DO cu the cho tung report bi loai o vong nay (yeu cau nguoi
    // dung 2026-07-21, xem ExcludedReport lib/status.ts) - AP DUNG CA KHI
    // report do duoc CHON TAY qua checkbox (mode 'select') - loc van dung (xac
    // nhan voi nguoi dung), chi la truoc day KHONG AI BIET report nao/vi sao.
    const excludedByFilter: ExcludedReport[] = scopedReports.flatMap((r) => {
      const reason = filterExclusionReason(r);
      return reason ? [{ stockCode: r.stockCode, title: r.title, reason }] : [];
    });

    const destDir = join(DATA_DIR, 'reports', `${term.yearPeriod}-${periodSlug}`);
    mkdirSync(destDir, { recursive: true });

    // Goi dau tai -> giai nen -> OCR theo TUNG bao cao (2026-07-08, thay cho 3
    // giai doan tuan tu theo batch truoc day: tai HET -> giai nen HET -> OCR
    // HET) - moi worker xu ly TRON 1 bao cao qua ca 3 buoc truoc khi lay bao
    // cao tiep theo, thay vi bat bao cao dau tien phai cho bao cao cuoi cung
    // tai xong moi duoc OCR. So worker uu tien cho buoc tai (huong loi nhieu
    // nhat tu concurrency, giong DOWNLOAD_CONCURRENCY cu).
    //
    // SUA 2026-07-21 (cau hoi nguoi dung "sync thi khong chay song song
    // duoc a?" - CO, van chay song song duoc, comment cu de gay hieu lam):
    // ca 2 nhanh OCR deu AN TOAN voi PIPELINE_CONCURRENCY worker chay dong
    // thoi, nhung vi 2 LY DO khac nhau, khong phai vi bi ep tuan tu:
    // - nhanh batch: moi bao cao la 1 batch job DOC LAP tren Mistral, khong
    //   dung chung gioi han request-rate nao ca (nut that cua batch la hang
    //   doi xu ly phia Mistral - dang nghen, xem memory
    //   project_mistral_congestion_2026-07-20 - khong phai so luong request
    //   client gui).
    // - nhanh sync: TAT CA worker (bat ke may cai) dung CHUNG 1 bo dieu tiet
    //   theo ngan sach 1.100 trang/60s trong lib/ai/mistral-ocr.ts (paced())-
    //   dong thoi VAN duoc phep (khong ep tuan tu ve 1 request/giay nhu ban
    //   cu 2026-07-08, DA LOI THOI - viet truoc khi bat billing 12/7, chua
    //   bao gio kiem chung lai voi so lieu that tu admin console Mistral),
    //   chi la TONG so trang ca 5 worker cong lai bi cham lai neu cham tran
    //   ngan sach do, khong phai serialize tung request 1.
    const PIPELINE_CONCURRENCY = 5;
    // Gan idx theo thu tu trong `matched` de sap xep lai reports/failed o
    // cuoi - cac worker hoan thanh khong theo thu tu (concurrency), nhung UI
    // (STT o app/ReportsSummaryTable.tsx) van muon thu tu on dinh, de doi
    // chieu voi danh muc goc.
    const reportEntries: { idx: number; report: DownloadedReport }[] = [];
    const failedEntries: { idx: number; failed: FailedReport }[] = [];
    // Xem ExcludedReport (lib/status.ts) - nhanh SAU khi tai, khac
    // excludedByFilter (TRUOC khi tai). Day vao khi TOAN BO file trong 1 nhom
    // (resolved, xem worker duoi) deu bi coi la khong phai tieng Viet - truoc
    // day (bug PMP Q2/2026, 2026-07-21) truong hop nay hoan toan IM LANG,
    // khong o dau ca trong FetchStatus.
    const excludedEntries: { idx: number; excluded: ExcludedReport }[] = [];
    let downloadedCount = 0;
    // Hang doi index trong `matched` ma cac worker rut dan. Tach ra thanh bien
    // (thay vi dem thang tu 0 toi matched.length) de co the nap lai bang 1 tap
    // index KHAC o VONG TAI BU cuoi lan chay - xem downloadFailedIndices duoi.
    let queue: number[] = matched.map((_, idx) => idx);
    let queuePos = 0;

    // Cac index that bai RIENG o buoc TAI FILE (chua he OCR, nen chay lai
    // KHONG ton them dong nao ngoai chi phi OCR dang le da phai tra o lan nay).
    // Loi OCR/trich xuat KHONG duoc vao day - thu lai nhung loi do la tra tien
    // OCR lan 2 cho cung 1 bao cao.
    const downloadFailedIndices = new Set<number>();

    // Danh dau 1 index trong `matched` la DA XU LY XONG (du ket qua la them
    // vao reportEntries, failedEntries, hay bo qua co chu dich - vd file
    // khong phai tieng Viet) - xem InterruptedReport (lib/status.ts). Khac voi
    // downloadedCount (chi bao "da TAI file", chua chac da OCR xong), tap hop
    // nay chi nhan 1 index SAU KHI ca vong lap worker cho index do chay xong
    // toan bo (qua het buoc tai + giai nen + trich + cleanup). Neu tien trinh
    // bi GitHub Actions giet giua chung (cham timeout-minutes), cac index CHUA
    // kip vao day se lo ra qua buildStatus() duoi - phat hien dung bao cao nao
    // bi bo do, thay vi im lang bien mat (xem downloaded).
    const processedIndices = new Set<number>();

    // Dung chung boi flushProgress (sau MOI bao cao) va khoi ket thuc ham (sau
    // Promise.all) - CHI khac o `running`. BO SUNG vao previousStatus.reports/
    // failed giong het logic cu (khong tao dong trung lap - xem
    // reportIdentityKey), chi khac la duoc goi NHIEU LAN thay vi 1 lan duy
    // nhat o cuoi.
    function buildStatus(running: boolean): FetchStatus {
      const newReports = dedupeReportsWithinRun(reportEntries.sort((a, b) => a.idx - b.idx).map((e) => e.report));
      const newFailed = failedEntries.sort((a, b) => a.idx - b.idx).map((e) => e.failed);
      const newExcludedAfterDownload = excludedEntries.sort((a, b) => a.idx - b.idx).map((e) => e.excluded);
      const newKeys = new Set(newReports.map(reportIdentityKey));
      const keptReports = previousStatus.reports.filter((r) => !newKeys.has(reportIdentityKey(r)));
      const mergedReports = [...keptReports, ...newReports];
      const interruptedReports = matched
        .filter((_, idx) => !processedIndices.has(idx))
        .map((report) => ({ stockCode: report.stockCode, title: report.title }));
      // Bug that D11 (2026-07-23): failed/excludedReports CONG DON qua cac lan
      // chay (khong tu xoa, xem comment ExcludedReport o lib/status.ts) - nhung
      // neu 1 bao cao THAT BAI/BI LOAI o 1 lan chay TRUOC do sau nay lai duoc
      // tai/OCR THANH CONG (co mat trong `reports`), entry that bai/bi loai cu
      // van con nguyen MAI MAI, khien UI hien "D11 bi loai vi khong phai tieng
      // Viet" du D11 da co ket qua that hop le - gay nham lan nguoi dung di dieu
      // tra 1 bug khong con ton tai. Loc bo entry failed/excluded co CUNG
      // stockCode+title voi 1 bao cao da thanh cong trong `reports` (titles
      // phan biet du theo scope, vd "BCTC Cong ty me..." vs "BCTC Hop nhat...",
      // xem doi chieu that SD3/PTV/HUB/NVS - khong lo xoa nham loai tru co chu
      // dich con dang dung, vd Rieng le trung lap voi Hop nhat cung ma).
      // SUA 2026-10-20 (su co that: 6 bao cao Q3/2026 that bai 404 o 2 lan
      // chay lien tiep -> UI hien DUNG 12 dong, moi ma 2 lan y het nhau; kem
      // theo ca cac dong tu Quy 2/2026 tu thang 8 van con nguyen): phep gop
      // `[...previousStatus.failed, ...newFailed]` chi loai entry da THANH
      // CONG, KHONG he khu trung - nen 1 bao cao that bai lap lai qua N lan
      // chay se de lai DUNG N dong giong het nhau, lam danh sach loi phinh
      // mai va nguoi dung tuong la "loi N lan khac nhau". `reports` da co
      // dedupeReportsWithinRun/reportIdentityKey tu lau, rieng failed/
      // excludedReports thi khong - dung lo hong nhat quan kieu do. Khu trung
      // theo CUNG 1 khoa dinh danh (stockCode::title) da dung ngay o tren de
      // doi chieu "da thanh cong", GIU BAN MOI NHAT (thong diep loi cua lan
      // chay gan nhat moi phan anh tinh trang hien tai).
      const succeededKeys = new Set(mergedReports.map((r) => `${r.stockCode}::${r.title}`));
      const failed = dedupeByIdentityKeepingLast(
        [...previousStatus.failed, ...newFailed].filter((f) => !succeededKeys.has(`${f.stockCode}::${f.title}`))
      );
      const excludedReports = dedupeByIdentityKeepingLast(
        [...previousStatus.excludedReports, ...excludedByFilter, ...newExcludedAfterDownload].filter(
          (e) => !succeededKeys.has(`${e.stockCode}::${e.title}`)
        )
      );
      return {
        running,
        generatedAt: new Date().toISOString(),
        periodLabel: periodDisplayLabel(term),
        year: term.yearPeriod,
        totalFound: allReports.length,
        totalMatched: matched.length,
        downloaded: downloadedCount,
        failed,
        interruptedReports,
        excludedReports,
        reports: mergedReports,
        lastCustomSourceCheck: previousStatus.lastCustomSourceCheck,
      };
    }

    // SUA 2026-07-20 (yeu cau nguoi dung, sau su co Mistral nghen hang doi
    // lam ca batch chay ~30 phut ma KET QUA CHI duoc ghi 1 LAN DUY NHAT sau
    // Promise.all - neu job bi GitHub Actions huy giua chung vi cham
    // timeout-minutes, MAT SACH ca cac bao cao da OCR xong tu truoc): ghi
    // data/latest-fetch.json ra dia NGAY sau moi bao cao (thanh cong hay that
    // bai deu flush), khong doi het toan bo Promise.all. Neu process bi kill
    // giua chung, file tren dia van la ban gan nhat co the, khong phai rong.
    // Day chi la NUA sau cua fix - nua con lai la workflow (.github/workflows/
    // fetch-bctc.yml) phai co `if: always()` o buoc commit de buoc do VAN
    // chay ke ca khi job bi huy vi timeout (mac dinh GitHub SKIP cac buoc sau
    // buoc bi huy, xem comment tai workflow).
    function flushProgress() {
      writeStatus(buildStatus(true));
    }

    // Hoi so du Mistral truoc khi tai/OCR (xem lib/credit-gate.ts). Uoc tinh theo tran trang/bao cao nen la muc CAO
    // NHAT. Khong duoc phep thi de hang doi rong: moi bao cao tu vao interruptedReports, khong mat gi, chay lai duoc.
    const creditOk = await creditAllowsOcr(
      matched.length * MAX_PROBE_PAGES,
      ocrMode,
      `BCTC ${periodDisplayLabel(term)}, ${matched.length} báo cáo`
    );
    if (!creditOk) queue = [];

    console.time('[perf] downloadResolveExtract');
    async function worker() {
      while (queuePos < queue.length) {
        const index = queue[queuePos++];
        const report: ReportFile = matched[index];

        let filePath: string;
        try {
          filePath = await downloadOne(report, destDir);
          downloadedCount++;
        } catch (error) {
          console.error('download error', report.stockCode, report.fileUrl, error);
          failedEntries.push({
            idx: index,
            failed: { stockCode: report.stockCode, title: report.title, error: error instanceof Error ? error.message : String(error) },
          });
          // Qua han tai (30 phut cho 1 file) KHONG vao vong bu - xem
          // DownloadTimeoutError.
          if (!(error instanceof DownloadTimeoutError)) downloadFailedIndices.add(index);
          processedIndices.add(index);
          flushProgress();
          continue;
        }

        // Chuan hoa dinh dang (pdf/docx/doc giu nguyen 1-1; zip/rar giai nen ->
        // co the ra NHIEU file/1 lan tai, VD vua co ban Hop nhat vua Rieng le
        // trong cung 1 zip) - xem lib/report-source.ts.
        const { resolved, errors, filingStructureWarnings } = await resolveReportSourceFiles({ report, filePath });
        for (const error of errors) {
          failedEntries.push({ idx: index, failed: { stockCode: report.stockCode, title: report.title, error } });
        }

        // Trich 3 bang cho tung file da chuan hoa - dung lam dau vao cho buoc
        // phan tich % (lib/analysis.ts). KHONG con buoc "chep toan van"/"ghi
        // .xlsx/.clean.pdf" o day nua (xem comment ham runFetchPipeline).
        //
        // SUA 2026-07-15 (theo yeu cau nguoi dung: "lọc trước khi chuyển cho
        // OCR", KHONG duoc OCR het roi moi loc - ton tien that): xu ly TUAN
        // TU tung file trong `resolved`, DUNG NGAY khi gap 1 file cho ra du
        // lieu THAT (Vietnamese + >=1 dong o it nhat 1 trong 3 bang) - KHONG
        // OCR tiep cac file con lai trong nhom nay nua. Van ban phu (cong
        // van/giai trinh...) da bi loai TRUOC KHI toi day qua SO TRANG (lib/
        // report-source.ts dropShortAncillaryPdfs, mien phi, khong OCR) trong
        // da so truong hop - vong lap tuan tu o day CHI la luoi an toan cho
        // truong hop hiem van ban phu dai bat thuong lot qua loc so trang,
        // hoac ban dich tieng Anh co ten file khong khop isEnglishVariantEntry
        // (vd CTS "m88_...financial_statements...", cung kich thuoc voi ban
        // that nen khong bi loc boi so trang) - resolved.length van > 1 trong
        // 2 truong hop nay. Neu file DAU TIEN da tot, cac file sau KHONG BAO
        // GIO duoc goi OCR (khong ton tien); chi thu file tiep theo neu file
        // truoc do that bai (null = sai ngon ngu, phat hien MIEN PHI/re qua
        // text layer hoac dung sau 12 trang dau - xem NonVietnameseContentError -
        // hoac rong hoan toan).
        const extracted: { resolvedFile: ResolvedReportFile; content: ReportContentResult }[] = [];
        let foundUsable = false;
        for (const resolvedFile of resolved) {
          if (foundUsable) break; // da co du lieu THAT tu 1 file truoc do trong nhom nay - KHONG OCR them file nao nua
          try {
            const content = await extractReportContent(resolvedFile, ocrMode);
            // null = file bi loai co chu dich (vd ban dich tieng Anh cua
            // CHINH bao cao nay, xem lib/report-extract.ts) - khong phai loi,
            // bo qua im lang, khong day vao reportEntries lan failedEntries.
            if (!content) {
              console.log('bo qua file khong phai tieng Viet', resolvedFile.filePath);
              continue;
            }
            extracted.push({ resolvedFile, content });
            // SUA 2026-10-26 (INC Q3/2026 that): dieu kien cu la "KHONG rong
            // hoan toan" (isEmptyParse) - chi can 1 bang BAT KY co dong la
            // dung thu cac file con lai. Qua long: 1 bang THUYET MINH chi tiet
            // bi phan loai nham thanh LCTT cung du lam dung som, bo lai chinh
            // file chua 3 bang. Doi hoi 2 bang BAT BUOC (BCDKT + KQKD) - xem
            // hasBothPrimaryStatements.
            if (hasBothPrimaryStatements(content.statements)) foundUsable = true;
          } catch (error) {
            console.error('extract report content error', resolvedFile.filePath, error);
            failedEntries.push({
              idx: index,
              failed: {
                stockCode: resolvedFile.report.stockCode,
                title: resolvedFile.report.title,
                error: error instanceof Error ? error.message : String(error),
              },
            });
          }
        }

        // TOAN BO file trong nhom deu tra ve null (khong phai tieng Viet, xem
        // extractReportContent) VA khong co loi nao khac cho index nay - truoc
        // day IM LANG hoan toan (bug that PMP Q2/2026, 2026-07-21: khong o
        // dau trong FetchStatus, khong cach nao dieu tra duoc sau nay). Chi
        // ghi khi resolved.length > 0 (co file de thu that su) - resolved
        // rong da duoc bao qua `errors` cua resolveReportSourceFiles roi.
        if (extracted.length === 0 && resolved.length > 0) {
          excludedEntries.push({
            idx: index,
            excluded: {
              stockCode: report.stockCode,
              title: report.title,
              reason: 'Toàn bộ file trong nhóm bị coi là không phải tiếng Việt (kiểm tra text layer trước OCR hoặc nội dung sau OCR) - cần xem tay trên PDF gốc nếu nghi ngờ sai',
            },
          });
        }

        // Neu da tim duoc du lieu THAT, chi giu (cac) file do - loai am tham
        // (khong can bao "xem tay") (cac) file rong da lo OCR TRUOC no trong
        // CHINH vong lap nay (vd file dau la van ban phu rong, file thu 2 moi
        // la BCTC that). Neu KHONG file nao cho du lieu that (foundUsable van
        // false sau khi thu HET resolved) - GIU NGUYEN tat ca ket qua rong da
        // co, de canh bao "CANH BAO: ca 3 bang...rong" (financial-statements.ts)
        // tu nhien noi len, vi day co the la loi OCR/scan that tren chinh
        // BCTC, khong phai van ban phu - khong the tu dong ket luan an toan.
        // Loc theo CUNG tieu chuan da dung de dung vong lap (2 bang bat buoc)
        // - truoc day loc bang isEmptyParse nen 1 file thuyet minh "co vai
        // dong bang phu" van duoc giu lam 1 ket qua RIENG ben canh file BCTC
        // that, tao 2 dong cho cung 1 bao cao.
        const usable = foundUsable ? extracted.filter(({ content }) => hasBothPrimaryStatements(content.statements)) : extracted;
        if (foundUsable) {
          for (const { resolvedFile, content } of extracted) {
            if (!hasBothPrimaryStatements(content.statements))
              console.log('bo qua file khong co du BCDKT+KQKD (van ban phu/thuyet minh, da co nguon khac cho du lieu that)', resolvedFile.filePath);
          }
        }

        for (const { resolvedFile, content } of usable) {
          if (content.warnings.length > 0) {
            console.warn('bang so lieu con lech sau khi cau truc hoa', resolvedFile.filePath, content.warnings);
          }
          const statementScope = classifyStatementScope(buildStatementScopeInput(resolvedFile, content.fullText ?? undefined));
          // Luu markdown OCR THO (2026-07-16, theo yeu cau nguoi dung sau su
          // co MCH/ABB/TPB: LCTT rong tren live nhung khong co markdown nao
          // de dieu tra ma khong ton OCR that lan 2) - GHI DE theo ma+ky+pham
          // vi, cung duoc commit lai voi data/latest-fetch.json (xem
          // .github/workflows/fetch-bctc.yml). content.markdown la null khi
          // extractReportContent doc qua nhanh full-text (khong phai nhanh
          // OCR probe) - khong co gi de luu trong truong hop do.
          if (content.markdown) {
            saveProductionOcrMarkdown(resolvedFile.report.stockCode, `${term.yearPeriod}-${periodSlug}-${statementScope}`, content.markdown);
          }
          reportEntries.push({
            idx: index,
            report: {
              source: 'vietstock',
              stockCode: resolvedFile.report.stockCode,
              exchange: resolvedFile.report.exchange,
              companyName: resolvedFile.report.companyName,
              title: resolvedFile.report.title,
              lastUpdate: resolvedFile.report.lastUpdate.toISOString(),
              statementScope,
              businessType: content.businessType,
              analysis: computeAnalysisRows(content.statements, content.businessType, content.unreliableCells),
              statements: content.statements,
              financeUrl: resolvedFile.report.financeUrl,
              fileUrl: resolvedFile.report.fileUrl,
              filePath: resolvedFile.filePath,
              format: resolvedFile.format,
              entryName: resolvedFile.entryName ?? null,
              periodYear: term.yearPeriod,
              periodSlug,
              warnings: [...filingStructureWarnings, ...content.warnings],
            },
          });
        }

        // Da OCR xong (thanh cong hay that bai deu vay) - file goc khong con
        // can nua, xoa NGAY (khong doi het batch nhu truoc) de data/reports/
        // khong phinh dan qua giua chung khi chay batch lon.
        await cleanupDownloadedFile(filePath);
        processedIndices.add(index);
        flushProgress();
      }
    }

    const runWorkers = () => Promise.all(Array.from({ length: Math.min(PIPELINE_CONCURRENCY, queue.length) }, worker));

    const pipelineStartedAt = Date.now();
    await runWorkers();

    // VONG TAI BU (2026-10-25, su co that: 8 bao cao Q3/2026 KKC/SPB/TOP/THS/
    // PJC/HAH/PV2/SMT mat trong lan chay 24/10 vi static2.vietstock.vn nghen
    // lien tuc ~25 phut, tra ve xen ke 520/522/525 va cat ket noi giua chung).
    // Backoff dai hon trong lib/download.ts chiu duoc mot nhip nghen vai phut;
    // vong nay la luoi do tiep cho nhip nghen DAI hon the. Chay lai TRON VEN
    // (tai -> giai nen -> trich) dung cac bao cao that bai o buoc TAI, sau khi
    // moi bao cao khac da xong - luc do thuong da cach cua so nghen hang chuc
    // phut. CHI 1 vong, CHI cho loi tai file: bao cao that bai o buoc OCR
    // KHONG vao day (thu lai se tra tien OCR lan 2 cho cung 1 bao cao).
    const RETRY_ROUND_DELAY_MS = 3 * 60 * 1000;
    // Tran thoi gian: bo qua vong bu neu lan chay da qua dai, de khong bi
    // GitHub Actions giet o timeout-minutes: 120 ngay giua vong bu.
    const RETRY_ROUND_MAX_ELAPSED_MS = 80 * 60 * 1000;
    if (downloadFailedIndices.size > 0) {
      const retryIndices = [...downloadFailedIndices].sort((a, b) => a - b);
      downloadFailedIndices.clear();
      const codes = retryIndices.map((idx) => matched[idx].stockCode).join(', ');
      const elapsedMs = Date.now() - pipelineStartedAt;
      if (elapsedMs > RETRY_ROUND_MAX_ELAPSED_MS) {
        console.warn(
          `[download] ${retryIndices.length} bao cao that bai o buoc tai file (${codes}) - BO QUA vong tai bu vi lan chay da keo dai ${Math.round(
            elapsedMs / 60000
          )} phut.`
        );
      } else {
        console.warn(
          `[download] ${retryIndices.length} bao cao that bai o buoc tai file (${codes}) - cho ${Math.round(
            RETRY_ROUND_DELAY_MS / 60000
          )} phut roi chay lai 1 vong bu.`
        );
        await sleep(RETRY_ROUND_DELAY_MS);
        // Bo cac dong loi cu cua chinh cac index nay - neu vong bu that bai
        // tiep, worker se ghi lai dong loi moi; neu thanh cong, khong con dong
        // loi nao sot lai. (buildStatus cung tu loc failed trung voi bao cao da
        // thanh cong, day chi la don cho sach ngay tu nguon.)
        const retrySet = new Set(retryIndices);
        for (let i = failedEntries.length - 1; i >= 0; i--) {
          if (retrySet.has(failedEntries[i].idx)) failedEntries.splice(i, 1);
        }
        queue = retryIndices;
        queuePos = 0;
        await runWorkers();
        console.warn(`[download] vong tai bu xong - con ${downloadFailedIndices.size}/${retryIndices.length} bao cao van that bai o buoc tai.`);
      }
    }
    console.timeEnd('[perf] downloadResolveExtract');

    // BO SUNG vao ket qua da co (khong tu xoa) - yeu cau user 2026-07-08: moi
    // lan bam "Tai BCTC" truoc day GHI DE toan bo status.reports, xoa mat ket
    // qua cac lan chay truoc. Trung "ma CK + ky + tieu de" (vd tai lai DUNG
    // bao cao cua 1 cong ty trong CUNG ky) -> CHI giu 1 ban (ban MOI thay the
    // ban cu, du lieu moi hon), khong tao dong trung lap - theo dung yeu cau
    // user. Xoa het qua nut "Xoa" rieng (xem clearResults o tren), khong tu
    // dong xoa o day. (previousStatus da doc 1 lan truoc vong lap - xem
    // buildStatus - dung chung cho ca cac lan flushProgress giua chung lan
    // lan ghi cuoi nay.)
    const status = buildStatus(false);
    writeStatus(status);
    return status;
  } catch (error) {
    const status: FetchStatus = {
      ...readStatus(),
      running: false,
      error: error instanceof Error ? error.message : String(error),
    };
    writeStatus(status);
    throw error;
  }
}
