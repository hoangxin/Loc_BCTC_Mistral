import {
  findLabelColumnIndex,
  isMetadataColumnName,
  normalizeGroupLabelForContentMatch,
  normalizeLabelText,
  valueColumnIndexes,
  type FinancialStatements,
  type StatementTable,
} from './statement-shared';

// Parse markdown Mistral OCR tra ve (dang bang "| a | b | c |") thanh
// FinancialStatements - hoan toan LOCAL, KHONG goi AI nao them (khac han cach
// cu qua Qwen vision, model tu tra JSON co san). Da kiem chung qua test that
// (2026-07-05) tren 2 bao cao (HSG, TIX) - 0 loi kiem tra cheo sau khi sua 2
// bug duoc ghi lai trong tung ham duoi day.

// QUAN TRONG: so sanh phai qua normalizeLabelText (bo dau, NFD) chu KHONG
// duoc chi .toUpperCase() tho - da gap that (2026-07-05, smoke test that dau
// tien tren production code): chuoi literal trong source code va chuoi
// Mistral tra ve co the dung 2 dang Unicode khac nhau cho cung 1 ky tu co dau
// (dung san/precomposed vs to hop/decomposed), nhin GIONG HET nhau khi hien
// thi nhung .includes() so sanh byte-for-byte se KHONG khop - lam mat trang
// "KET QUA HOAT DONG KINH DOANH" va "LUU CHUYEN TIEN TE" hoan toan (0 dong ca
// 2 bang, moi thu don het vao cashFlow). Day la loi da duoc ghi nhan nhieu
// lan truoc do trong project goc (Loc_BCTC) o cac cho khac - lap lai y het o
// day vi markdown-tables.ts la file moi, chua ap dung bai hoc do.
// incomeStatement can 2 bien the tieu de (da gap that 2026-07-06, OCR toan
// van BCTC SJ1: tieu de that su la "BÁO CÁO KẾT QUẢ KINH DOANH", KHONG co
// "HOAT DONG" - truoc day chi co 1 bien the nen bo sot, phai them bien the
// ngan hon nay, giong cach lib/pdf-text.ts isStatementSectionMarker da lam).
//
// KHONG con nhan dien theo TIEU DE truoc bang (da bo, xem classifyTableByContent
// duoi) - chot 2026-07-08 sau khi gap that voi IDV: tu Thong tu 99/2025/TT-BTC
// (hieu luc 27/10/2025), "Bang can doi ke toan" doi ten thanh "Bao cao tinh
// hinh tai chinh", VA trang bia BCTC theo mau moi liet ke ten ca 4 bang o
// dang DANH SACH THUONG (khong phai bang markdown "|...|"), vd dong "1 - Báo
// cáo tình hình tài chính (Mẫu số: B01a – DN)" - dong nay tu no da khop tieu
// de o VI TRI DAU TIEN trong van ban (truoc ca tieu de that o giua tai lieu),
// khien CA 3 bang bi gan sai pham vi hoan toan (balanceSheet/incomeStatement
// rong, cashFlow "nuot" het moi thu - dung loai loi tuong tu da gap voi MBS
// 2026-07-07, nhung lan nay ca voi doanh nghiep thuong, khong rieng CTCK).
// Doi sang nhan dien theo TEN CHI TIEU DAC TRUNG BEN TRONG tung bang - on
// dinh truoc thay doi ten bieu mau/thay doi thu tu trang bia, vi noi dung cac
// chi tieu (theo Thong tu 200/99) khong doi du ten bang co doi.

// Dung de CHAN pham vi truoc khi tim/gan bang (parseStatementsFromMarkdown
// duoi) khi dau vao la TOAN VAN CA TAI LIEU (ke ca Thuyet minh - xem
// lib/export/full-document.ts, goi ham nay tren markdown KHONG gioi han trang,
// khac voi lib/pipeline.ts Buoc 2 van chi truyen pham vi truoc Thuyet minh nhu
// cu). Neu khong chan, cac bang phu trong Thuyet minh (hang chuc bang) se lot
// vao vi cung co the trung tu khoa noi dung (xem classifyTableByContent). Cong
// ty CHUNG KHOAN (CTCK, Mau B04a-CTCK) co THEM 1 bao cao "Bao cao tinh hinh
// bien dong von chu so huu" nam GIUA cashFlow va Thuyet minh - bang nay KHONG
// thuoc 3 bang app dang xuat nen cung phai chan dung TRUOC no.
//
// SUA 2026-07-14 (theo de nghi nguoi dung, xem ly do chi tiet + lich su cac
// phuong an da thu ngay duoi ham containsCashFlowEndingSequence): thay vi tim
// diem BAT DAU "Thuyet minh" bang tu khoa (NOTES_SECTION_MARKERS, da GIU LAI
// duoi dang comment ngay canh containsHeadingMarkerNearStart, khong xoa), tim
// diem KET THUC cua CHINH LCTT qua 1 CHU KY 3 DONG bat buoc theo luat ke toan.

// Tieu de muc that su LUON la 1 dong NGAN (chi ten muc, vd "# **BẢNG CÂN ĐỐI
// KẾ TOÁN**", ~30 ky tu) - da gap that (2026-07-06, xuat toan van BCTC SJ1):
// cum "KET QUA HOAT DONG KINH DOANH" xuat hien giua 1 CAU VAN XUOI dai trong
// Thuyet minh ("...Ket qua hoat dong kinh doanh thuc te co the khac voi cac
// uoc tinh...") bi nham thanh tieu de muc "Ket qua kinh doanh" that, lam lech
// het pham vi 2 muc (incomeStatement bi day xuong cuoi van ban, "nuot" ca
// Thuyet minh; cashFlow bi cat ngan sai). Chi khi OCR TOAN VAN (nhieu chu hon
// han pham vi ngan truoc Thuyet minh cua buoc "Tai BCTC") moi lo ra rui ro
// nay - gioi han do dai dong de loai cau van xuoi dai, chi nhan dong ngan
// (tieu de that).
const MAX_HEADING_LINE_LENGTH = 80;

function looksLikeHeadingLine(rawLine: string): boolean {
  const trimmed = rawLine.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_HEADING_LINE_LENGTH && !trimmed.startsWith('|');
}

// LICH SU diem CAT truoc "Thuyet minh" (2026-07-14, PTI) - 3 phuong an DA THU,
// GIU LAI CA 2 phuong an truoc DUOI DANG COMMENT (khong xoa, phong khi can
// dung lai/ket hop them - yeu cau nguoi dung) truoc khi chot phuong an cuoi
// (CASH_FLOW_ENDING_SEQUENCE, xem duoi):
//
// (a) loai cau dan chieu theo TU NGU cu the ("PHAI DUOC DOC") - lot bien the
// khac ("PHAI DUOC XAC NHAN") ngay trong CUNG 1 tai lieu PTI.
// (b) doi diem cat sang dong "Tien va tuong duong tien cuoi ky" DON LE - va
// cham that voi dong "...cuoi ky CUA KHACH HANG" (CTCK, VND/BVS, bang ngoai
// BCTC), phai them dieu kien loai tru rieng.
// (c) dieu kien CAU TRUC: dong phai bat dau bang "#" (heading markdown that)
// moi duoc coi la tieu de muc - loai duoc CA 2 bien the cau dan chieu ma
// khong can biet truoc chung viet gi (moi tieu de muc THAT deu ra dang "#",
// cau van xuoi thi khong bao gio). Hoat dong dung, nhung van la 1 lop RIENG
// (thay vi noi tro thang vao tin hieu ket thuc LCTT that su) nen bi thay
// tiep boi phuong an (d) ben duoi theo de nghi nguoi dung 2026-07-14.
//
// const NOTES_SECTION_MARKERS = ['THUYET MINH BAO CAO TAI CHINH', 'THUYET MINH BCTC', 'BIEN DONG VON CHU SO HUU'];
// function containsHeadingMarkerNearStart(rawLine: string, markers: string[]): boolean {
//   const trimmed = rawLine.trim();
//   if (trimmed.length === 0 || trimmed.startsWith('|') || !trimmed.startsWith('#')) return false;
//   const normalized = normalizeLabelText(trimmed);
//   return markers.some((m) => {
//     const index = normalized.indexOf(m);
//     return index !== -1 && index + m.length <= MAX_HEADING_LINE_LENGTH;
//   });
// }

// SUA 2026-07-22 (xac nhan qua PPC/PVR that): mot so bao cao Mistral OCR GHEP
// nhan tieng Viet + ban dich tieng Anh vao CHUNG 1 O (2 dong markdown le ra
// tach rieng bi OCR nhap lai), vd o goc: "**TỔNG CỘNG TÀI SẢN (270 = 100 +
// 200)** ***TOTAL ASSETS (270 = 100 + 200)***" - lam nhan dai/xau va co the
// gop phan lam trat khop nhan (Nhom A). Tin hieu CAU TRUC AN TOAN (khong doan
// theo tu vung/ngon ngu, giong tinh than
// feedback_prefer_structural_over_wording_fixes): cong thuc trong ngoac
// "(NNN...)' (chua so, dac trung rieng cho tung dong BCTC) LAP LAI Y HET lan
// 2 trong CUNG 1 o - chi cat khi phat hien DUNG mau nay (an toan voi viet tat
// hop le nhu "FVTPL"/"TNDN", vi cac tu do khong bao gio tao ra 1 cong thuc
// trong ngoac lap lai 2 lan).
function stripDuplicateFormulaTranslation(cell: string): string {
  const formulaMatch = cell.match(/\([^()]*\d[^()]*\)/);
  if (!formulaMatch) return cell;
  const formula = formulaMatch[0];
  const firstEnd = cell.indexOf(formula) + formula.length;
  const secondIndex = cell.indexOf(formula, firstEnd);
  if (secondIndex === -1) return cell;
  return cell.slice(0, firstEnd).trim();
}

function splitMarkdownRow(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) return null;
  return trimmed
    .slice(1, -1)
    .split('|')
    .map((cell) => stripDuplicateFormulaTranslation(cell.replace(/\*\*/g, '').trim()));
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.every((c) => /^:?-+:?$/.test(c) || c === '');
}

// Dong 2 cua header 2-dong trong KQKD Quy - CHI chua "Nam nay"/"Nam truoc"
// (khong so lieu, khong nhan chi tieu that) o cac o khong trong - xem
// parseAllTablesInRange (goi ham nay) de biet ly do can gop dong nay vao
// header thay vi coi la dong du lieu.
//
// SUA 2026-07-27 (ABC that, nguoi dung phat hien tu doi chieu PDF goc): BCTC
// co so lieu Quy DUOC DIEU CHINH lai (bao cao co dinh chinh trong CUNG 1 ky,
// khac voi "cong van dinh chinh" 1 file rieng - xem project_correction_notice_filings)
// them 2 cot phu vao CHINH nhom "Quy nay": "So don vi VND" (so nhu da bao cao
// truoc dieu chinh) va "Dieu chinh VND" (chenh lech dieu chinh), TRUOC ca "Nam
// nay VND"/"Nam truoc VND" - ca 2 thuat ngu nay la tu ngu ke toan chuan (Thong
// tu 200) cho bao cao co dieu chinh, khong phai truong hop rieng le. Dieu kien
// CU "MOI o deu la Nam nay/Nam truoc" bi 2 cot nay lam FAIL toan bo (that ra
// day van la 1 dong tieu de phu, khong phai du lieu), khien dong nay bi coi
// nham la DONG DU LIEU DAU TIEN, header khong duoc gop - tuong tu cac cot van
// giu ten rong/nhom chung "Quy II nam 2026" cho CA 4 cot con, incomeStatementPeriodColumns
// (lib/analysis.ts) khong con tim thay "NAM NAY"/"NAM TRUOC" trong ten cot nao
// nua, roi vao fallback VI TRI SAI HOAN TOAN: currentIndex tro vao "So don vi"
// (so TRUOC dieu chinh, khong phai so CHINH THUC), priorIndex tro vao "Dieu
// chinh" (mot chenh lech nho, khong phai gia tri Quy II nam TRUOC that - da
// xac nhan qua ABC, "Chi phi tai chinh": currentValue=5.225.582.170 (dung ra
// la So don vi) lai duoc so sanh voi priorValue=-257.073.456 (dung ra la
// Dieu chinh) thay vi Nam truoc VND that = 4.591.950.346).
//
// Sua CAU TRUC (khong phai vi tri): cho phep them 2 nhan tu vung chuan nay
// ("SO DON VI", "DIEU CHINH") lam o phu trong dong tieu de phu, MIEN LA it
// nhat 1 o van la "Nam nay"/"Nam truoc" that (dam bao van dung dong tieu de
// phu KQKD Quy, khong khop nham 1 dong van ban khac). Sau khi gop, cot "Nam
// nay VND"/"Nam truoc VND" van duoc nhan dien dung qua TEN COT (khong doi gi
// o incomeStatementPeriodColumns), 2 cot "So don vi"/"Dieu chinh" tu nhien bi
// loai vi ten khong chua "NAM NAY"/"NAM TRUOC".
function looksLikePeriodSubHeaderRow(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter((c) => c !== '');
  if (nonEmpty.length === 0) return false;
  const isKnownSubHeaderCell = (normalized: string) =>
    normalized.includes('NAM NAY') ||
    normalized.includes('NAM TRUOC') ||
    normalized.includes('SO DON VI') ||
    normalized.includes('DIEU CHINH');
  const normalizedCells = nonEmpty.map((c) => normalizeLabelText(c));
  return (
    normalizedCells.every(isKnownSubHeaderCell) &&
    normalizedCells.some((c) => c.includes('NAM NAY') || c.includes('NAM TRUOC'))
  );
}

// 1 o header MO TA MOT KY bao cao bang chinh thoi gian cua ky do: "Nam 2026",
// "Quy III/2026", "Tu 01/07/2026 den 30/09/2026", "30/09/2026"... Dau hieu CAU
// TRUC (khong phai danh sach tu ngu): o co chua 1 nam 4 chu so. Dung de nhan
// dien DONG tieu de phu cua KQKD khi no KHONG ghi "Nam nay/Nam truoc" - xem
// looksLikePeriodDescriptionRow.
const PERIOD_YEAR_IN_CELL = /(^|\D)(19|20)\d{2}(\D|$)/;

// O nay co tu neu DU pham vi 1 ky khong ("Tu 01/07/2026 den 30/09/2026" = 2
// moc ngay) hay chi noi mo ho 1 nam ("Nam 2026") - quyet dinh co can muon them
// nhan nhom ("Quy III"/"Luy ke...") o dong header phia tren hay khong.
function cellHasFullDateRange(cell: string): boolean {
  return (cell.match(/\d{1,2}\/\d{1,2}\/\d{4}/g) ?? []).length >= 2;
}

// O phu duoc phep xuat hien chen giua cac o mo ta ky trong CUNG dong tieu de
// phu: don vi tien te, va 2 nhan cua bao cao co dieu chinh (xem
// looksLikePeriodSubHeaderRow). Khong nhan them loai o nao khac - moi o con
// lai phai la mo ta ky that.
function isAuxiliaryPeriodHeaderCell(normalized: string): boolean {
  return (
    normalized === 'VND' ||
    normalized === 'DONG' ||
    normalized.includes('DON VI TINH') ||
    normalized.includes('SO DON VI') ||
    normalized.includes('DIEU CHINH')
  );
}

// SUA 2026-10-26 (POS + LSG Q3/2026 that, nguoi dung bao "loi cac cot lien
// quan bao cao KQHDKD"): header KQKD cung bi Mistral tach lam 2 dong markdown
// y nhu truong hop "Nam nay/Nam truoc" o looksLikePeriodSubHeaderRow, nhung
// dong 2 ghi THANG TEN KY thay vi chu "nay/truoc":
//   LSG: |  CHI TIEU | Ma so | Thuyet minh | Quy III |   | Luy ke... |   |
//        |   |   |   |  Nam 2026 | Nam 2025 | Nam 2026 | Nam 2025  |
//   POS: |  CHI TIEU |  |  | Quy III |   |   | Don vi tinh: VND  |
//        |   |   |  | Tu 01/07/2026 den 30/09/2026 | Tu 01/07/2025 den ... |
// looksLikePeriodSubHeaderRow doi MOI o phai chua "NAM NAY"/"NAM TRUOC" nen
// truot ca 2 - dong tieu de phu bi coi la DONG DU LIEU DAU TIEN, roi
// realignRowByContent thay o "Tu 01/07/2026 den 30/09/2026" trong nhu 1 nhan
// (co chu) nen day no vao CHINH cot nhan, de lai 1 dong rac giua bang; con
// ten cac cot gia tri thi mat han (chi con "Quy III"/rong/"Don vi tinh: VND").
//
// Nhan dien theo CAU TRUC, khong theo tu ngu: moi o khong rong deu la mo ta 1
// KY (co nam 4 chu so) hoac 1 o phu duoc phep, va KHONG o nao la so thuan -
// moi dong du lieu that cua 3 bang deu co it nhat 1 o so (ma so hoac gia tri).
function looksLikePeriodDescriptionRow(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter((c) => c !== '');
  if (nonEmpty.length < 2) return false;
  if (nonEmpty.some((c) => SINGLE_NUMBER_PATTERN.test(c))) return false;
  const normalizedCells = nonEmpty.map((c) => normalizeLabelText(c));
  return (
    normalizedCells.every((c, idx) => PERIOD_YEAR_IN_CELL.test(nonEmpty[idx]) || isAuxiliaryPeriodHeaderCell(c)) &&
    normalizedCells.some((_, idx) => PERIOD_YEAR_IN_CELL.test(nonEmpty[idx]))
  );
}

// 1 o header dong 1 la NHAN NHOM KY ("Kỳ 3 tháng kết thúc ngày", "Quý III",
// "Lũy kế từ đầu năm") - trong PDF goc no la 1 o GOP phu NHIEU cot con, moi
// cot con duoc dat ten o dong 2 bang chinh ngay ket thuc ky.
const PERIOD_GROUP_LABEL_PATTERN = /^(KY\s+\d+\s+THANG|QUY|LUY KE|TU DAU NAM)/;

// O header chi ten cot METADATA (khong phai cot gia tri) - dung de chac chan
// phan dau dong 1 khong chua nhan nhom ky nao bi bo sot.
const HEADER_METADATA_CELL_PATTERN = /(MA SO|THUYET MINH|CHI TIEU|STT|NOI DUNG|DIEN GIAI|TAI SAN|NGUON VON)/;

// MOI 2026-10-30 (ACG Q3/2026 that - nguoi dung bao "doc sai so lieu cung ky
// nam truoc"): header KQKD co 2 NHOM ky, moi nhom phu 2 cot con:
//   | Mã số | Thuyết minh | Kỳ 3 tháng kết thúc ngày | Kỳ 9 tháng kết thúc ngày |
//   | 30.9.2026 VND | 30.9.2025 VND (...) | 30.9.2026 VND | 30.9.2025 VND (...) |
//   | 01 | Doanh thu bán hàng... | 1.209.751.595.413 | 1.184.774.240.300 | 3.576.634.668.219 | 2.960.366.093.667 |
// Dong 1 (4 o) va dong 2 (4 o) KHONG cung he cot: dong 1 dung 1 o cho CA nhom
// 2 cot, dong 2 moi la 4 cot gia tri that. Gop theo chi so (hanh vi cu) gan
// "Mã số" + "Thuyết minh" cho dung 2 cot gia tri dau, roi day ten "Kỳ 3
// tháng" sang cot LUY KE 9 THANG - app lay 3.576 ty (9 thang) lam so quy va
// 2.960 ty (9 thang nam truoc) lam cung ky, thay vi 1.201/1.175 ty cua rieng
// quy 3. Phan bo lai: moi nhan nhom phu deu so cot con cua no.
//
// Dieu kien HEP co chu dich (phai co >= 2 nhan nhom LIEN TIEP O CUOI dong 1,
// phan dau chi gom o metadata/rong, va so cot con chia het cho so nhom) - de
// khong dung toi cac bien the 2-dong-header da sua rieng truoc day: POS
// (2026-10-26, o cuoi dong 1 la "Đơn vị tính: VND" nen khong co nhan nhom nao
// o cuoi), DNC (2026-10-22), LSG.
function expandPeriodGroupHeader(headerCells: string[], peekCells: string[]): string[] | null {
  const groups: string[] = [];
  let idx = headerCells.length - 1;
  while (idx >= 0 && PERIOD_GROUP_LABEL_PATTERN.test(normalizeLabelText(headerCells[idx]))) {
    groups.unshift(headerCells[idx]);
    idx -= 1;
  }
  if (groups.length < 2) return null;
  const leadingCells = headerCells.slice(0, idx + 1);
  if (
    !leadingCells.every((c) => c.trim() === '' || HEADER_METADATA_CELL_PATTERN.test(normalizeLabelText(c)))
  ) {
    return null;
  }
  const periodCells = peekCells.map((c) => c.trim()).filter((c) => c !== '');
  if (periodCells.length <= groups.length || periodCells.length % groups.length !== 0) return null;
  const columnsPerGroup = periodCells.length / groups.length;
  const valueColumns = periodCells.map((period, i) => `${groups[Math.floor(i / columnsPerGroup)]} ${period}`.trim());
  return [...leadingCells, ...valueColumns];
}

// 1 dong GIUA bang thuc ra la HEADER duoc in lai o trang sau: moi o khong
// rong deu la TEN COT (metadata, nhan nhom ky, hoac mot moc thoi gian) va
// khong o nao la so lieu. Khac looksLikePeriodDescriptionRow (chi nhan dong
// phu CHI ghi moc thoi gian) - day la dong header DAY DU ("Mã số | | Thuyết
// minh | Kỳ 3 tháng kết thúc ngày | ..." cua ACG trang 6).
function looksLikeRepeatedHeaderRow(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter((c) => c !== '');
  if (nonEmpty.length < 2) return false;
  // parseNumericCell tra ve CHINH CHUOI khi o khong phai so (chi tra null khi
  // o rong) - phai xet typeof, khong phai !== null.
  if (nonEmpty.some((c) => typeof parseNumericCell(c) === 'number')) return false;
  return nonEmpty.every((c) => {
    const norm = normalizeLabelText(c);
    return (
      HEADER_METADATA_CELL_PATTERN.test(norm) ||
      PERIOD_GROUP_LABEL_PATTERN.test(norm) ||
      PERIOD_YEAR_IN_CELL.test(c)
    );
  });
}

// Tieu de bang BCDKT doi khi bi Mistral tach thanh 2 DONG markdown rieng, voi
// dong THU HAI moi la tieu de THAT - da xac nhan qua DNC that (2026-10-22,
// nguoi dung bao "DNC toan bo cac cot lien quan toi bang CDKT doc sai het"):
//   |  Chi tieu |   | Thuyet minh | So du  |   |      <- dong 1 (o "So du" gop
//   | --- | --- | --- | --- | --- |                      2 cot con)
//   |  Noi dung | Ma so |   | Cuoi ky (30.9.2026) | Dau ky (01.01.2026)  |
// Dong 1 KHONG he dat ten cot "Ma so" nen maSoIdx = -1, cot ma so bi tinh la
// cot GIA TRI dau tien => "ky nay" cua MOI chi tieu BCDKT doc ra chinh la MA
// SO (vd Tien = 230, Ton kho = 140), con cot "Cuoi ky" that bi hieu la "ky
// truoc" - sai het ca bang, va validate con bao "tong cac muc TS dai han
// (1680) khong khop" vi do la tong cac MA SO.
//
// looksLikePeriodSubHeaderRow (o tren) khong bat duoc truong hop nay vi no
// duoc thiet ke rieng cho tieu de phu "Nam nay/Nam truoc" cua KQKD Quy. Dieu
// kien o day chat de khong AN NHAM 1 dong du lieu that:
//   1. Dong 1 CHUA TUNG dat ten cot ma so (neu da co thi header da du, khong
//      can gop - tranh an mat 1 dong du lieu cua bang binh thuong).
//   2. Dong ung vien KHONG co o nao la 1 CON SO thuan (SINGLE_NUMBER_PATTERN):
//      moi dong du lieu BCDKT deu co it nhat o ma so hoac o gia tri la so.
//   3. Dong ung vien phai co o ten DUNG BANG "Ma so"/"Ma chi tieu" VA it nhat
//      1 o mang tu khoa ky ("Cuoi ky"/"Dau nam"/...) - 1 dong chi tieu that
//      khong bao gio co dang nay.
function looksLikeSplitHeaderRow(headerCells: string[], cells: string[]): boolean {
  const headerHasMaSo = headerCells.some((c) => {
    const normalized = normalizeLabelText(c);
    return normalized.includes('MA SO') || normalized.includes('MA CHI TIEU');
  });
  if (headerHasMaSo) return false;
  const nonEmpty = cells.map((c) => c.trim()).filter((c) => c !== '');
  if (nonEmpty.length < 2) return false;
  if (nonEmpty.some((c) => SINGLE_NUMBER_PATTERN.test(c))) return false;
  const normalizedCells = nonEmpty.map((c) => normalizeLabelText(c));
  const hasMaSo = normalizedCells.some((c) => c === 'MA SO' || c === 'MA CHI TIEU');
  const hasPeriod = normalizedCells.some((c) => /CUOI KY|CUOI QUY|CUOI NAM|DAU KY|DAU NAM|DAU QUY/.test(c));
  return hasMaSo && hasPeriod;
}

// KHONG cho phep khoang trang GIUA cac chu so nua (khac ban cu) - 1 con so
// THAT SU khong bao gio co khoang trang o giua. Da gap that MBS Q2/2026
// (2026-07-11): 1 vai o gia tri bi Mistral dinh 2 so lien tiep chi cach nhau
// 1 khoang trang (vd "308.845.773.308 20.932.707.542", KHONG co chu thich
// thuyet minh xen giua) - ban cu (cho phep \s trong nhom ky tu) am tham GHEP
// LUON 2 chuoi so lai thanh 1 SO KHONG LO SAI (vd "30884577330820932707542"),
// tra ve GIA TRI SAI TRONG NHU DUNG thay vi null - nguy hiem hon nhieu so
// voi 1 chi tieu tra ve null.
const SINGLE_NUMBER_PATTERN = /^\(?-?[\d.,]+\)?$/;

// SUA 2026-07-22 (xac nhan qua PPC that): 1 so bao cao dung KHOANG TRANG lam
// dau phan cach hang nghin thay vi dau "." (vd "3 331 514 267 301" thay vi
// "3.331.514.267.301"), bi tach thanh nhieu token RIENG BIET boi vong lap
// tren, khong token nao la "manh" (khong co dau phan cach/am/du 4 chu so) nen
// roi vao nhanh "khong chac chan" o duoi, tra ve chuoi tho - lam MOI chi tieu
// doc tu bang nay = null. KHAC HAN voi bug MBS da neu tren (2 so THAT SU
// DOC LAP, MOI so DA TU no co dau "." rieng, chi vo tinh dung canh nhau) -
// phan biet bang dieu kien BAT BUOC: khong token nao duoc co dau "."/","
// (neu co, chac chan la 1 so DA HOAN CHINH doc lap, khong duoc ghep tiep) VA
// nhom DAU 1-3 chu so, cac nhom SAU dung 3 chu so (dung quy tac nhom hang
// nghin chuan, giong cach extractIntegerDigits da kiem chung cho dau ".").
function looksLikeSpaceGroupedNumber(tokens: string[]): boolean {
  if (tokens.length < 2) return false;
  if (tokens.some((t) => /[.,]/.test(t))) return false;
  const core = tokens.map((t) => t.replace(/^\(/, '').replace(/\)$/, '').replace(/^-/, ''));
  if (!/^\d{1,3}$/.test(core[0])) return false;
  return core.slice(1).every((t) => /^\d{3}$/.test(t));
}

// Ghep cac token da xac nhan la 1 so duy nhat (looksLikeSpaceGroupedNumber)
// thanh 1 chuoi dang "." chuan - tai su dung nguyen logic am/dau ngoac +
// extractIntegerDigits co san ben duoi thay vi viet lai rieng.
function joinSpaceGroupedNumber(tokens: string[]): string {
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  const sign = first.startsWith('-') ? '-' : '';
  const openParen = first.startsWith('(') ? '(' : '';
  const closeParen = last.endsWith(')') ? ')' : '';
  const core = tokens.map((t) => t.replace(/^\(/, '').replace(/\)$/, '').replace(/^-/, ''));
  return `${sign}${openParen}${core.join('.')}${closeParen}`;
}

// Tham chieu thuyet minh dang "32(a)"/"8(b)" - hay bi Mistral dinh LIEN vao o
// gia tri ke ben (thay vi tach rieng cot Thuyet minh, thuong de trong) khi
// dong do THAT SU co chu thich - phat hien qua doi chieu that MBS Q2/2026.
const THUYET_MINH_REF_PATTERN = /^\d{1,3}\([a-z]\)$/i;

// "Gia tri manh": co dau ngoac/am (quy uoc so am ke toan VN) HOAC dau phan
// cach hang nghin/thap phan, HOAC >=4 chu so tran - phan biet voi 1 so thu tu
// thuyet minh TRAN dinh truoc gia tri that (xem BARE_THUYET_MINH_REF_PATTERN
// duoi day), vi thuyet minh BCTC VN chi danh so 1-99 (khong bao gio dai toi 4
// chu so), con gia tri tien that hau nhu luon co dau phan cach hang nghin/am.
function isFormattedValueToken(token: string): boolean {
  return /[().,-]/.test(token) || token.replace(/\D/g, '').length >= 4;
}

function parseNumericCell(value: string): string | number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  // Tach theo khoang trang, phan loai TUNG token: 1 con so co the (SINGLE_NUMBER_PATTERN),
  // 1 tham chieu thuyet minh dang "32(a)" (bo qua luon, khong bao gio la gia
  // tri that), hoac thu gi khac (khong chac chan, giu nguyen CA CHUOI - tra ve
  // null khi doc o lib/analysis.ts thay vi doan bua).
  const numberLikeTokens: string[] = [];
  for (const token of trimmed.split(/\s+/)) {
    if (THUYET_MINH_REF_PATTERN.test(token)) continue;
    if (SINGLE_NUMBER_PATTERN.test(token) && /\d/.test(token)) {
      numberLikeTokens.push(token);
      continue;
    }
    return trimmed;
  }

  // SUA 2026-07-13 (xac nhan qua ACG that): tham chieu thuyet minh doi khi
  // dinh vao gia tri o dang so TRAN, KHONG co dau ngoac quanh chinh no (vd "32
  // (30.725.460.877)" - "32" la so thuyet minh, "(30.725.460.877)" moi la gia
  // tri that) - THUYET_MINH_REF_PATTERN (yeu cau dang "32(a)", dinh lien
  // khong khoang trang) khong khop dang nay, truoc day ca o bi coi la "2 con
  // so mo ho" nen tra ve chuoi tho, lam "Chi phi thue TNDN hien hanh" doc
  // duoc = null, khien kiem tra cheo "LNST = LNTT - Chi phi thue TNDN" tinh
  // thieu han dong nay va bao SAI mismatch (da xac nhan qua chinh dang thuc ke
  // toan: LNTT - [30.725.460.877 + 3.019.863.797 (dong hoan lai, dinh tuong
  // tu)] = dung bang LNST bao cao). Neu CHI CO DUNG 1 token "manh" (co dau
  // ngoac/phan cach - chac chan la gia tri) va cac token con lai deu la so
  // TRAN NGAN (<=3 chu so, dang so thu tu thuyet minh) thi uu tien lay token
  // manh, bo qua cac token tran con lai. Truong hop CO TU 2 token "manh" tro
  // len (vd 2 gia tri that bi dinh lam 1, khong co chu thich de tach) VAN giu
  // nguyen an toan cu - tra ve chuoi tho, khong doan.
  const strongTokens = numberLikeTokens.filter(isFormattedValueToken);
  let numericToken: string;
  if (strongTokens.length === 1) {
    numericToken = strongTokens[0];
  } else if (numberLikeTokens.length === 1) {
    numericToken = numberLikeTokens[0];
  } else if (looksLikeSpaceGroupedNumber(numberLikeTokens)) {
    numericToken = joinSpaceGroupedNumber(numberLikeTokens);
  } else {
    return trimmed;
  }

  // SUA 2026-07-18 (GTA that): nhom hang nghin phan cach boi dau "." BAT BUOC
  // dung 3 chu so (tru nhom dau tien, 1-3 chu so) - vi du "112.763.996.9"
  // (nhom cuoi chi 1 chu so) la 1 o bi OCR CAT CUT/hong (thieu chu so), KHONG
  // PHAI so hop le. Truoc day digitsOnly chi noi TRAN cac nhom lai
  // ("1127639969") ma khong kiem tra do dai tung nhom, bien 1 o hong thanh 1
  // SO SAI TRONG NHU DUNG (nguy hiem hon tra ve null/chuoi tho - gay canh bao
  // sai lech hang ty dong o buoc kiem tra cheo phia sau). Neu vi pham, tra ve
  // chuoi tho (giong cac truong hop khong chac chan khac trong ham nay) de
  // downstream coi la KHONG CO tin hieu so, khong dung so sai.
  const isNegative = numericToken.startsWith('(') || numericToken.startsWith('-');
  const digitsOnly = extractIntegerDigits(numericToken);
  if (!digitsOnly) return trimmed;
  const num = Number(digitsOnly);
  return Number.isNaN(num) ? trimmed : isNegative ? -num : num;
}

// Tach phan nguyen (bo phan thap phan) tu 1 token so, ho tro CA 2 quy uoc
// phan cach: VN (dau "." nhom nghin, dau "," thap phan) VA quoc te (dau ","
// nhom nghin, dau "." thap phan). Nhom thap phan luon la nhom SAU CUNG chi co
// 1-2 chu so (khac nhom nghin luon dung DUNG 3 chu so) - day la tin hieu CAU
// TRUC de phan biet, khong doan theo ky tu cu the dau nao la gi.
//
// SUA 2026-07-20 (PHN that): file nay dung dau "," lam phan cach nghin
// ("219,304,461,655") nhung 2 dong "Số đầu năm" lai co duoi thap phan ".0"
// ("219,304,461,655.0") - dung quy uoc quoc te nguoc voi gia dinh VN cu. Ham
// cu chi kiem tra HINH DANG nhom (hasValidThousandGrouping, gia dinh cung "."
// la nhom nghin) roi xoa TRANG TRO moi ky tu khong phai so
// (.replace(/\D/g,'')) - VO TINH noi ca duoi thap phan vao phan nguyen thay
// vi BO no, lam gia tri gap 10 lan (219,304,461,655.0 -> "2193044616550" thay
// vi "219304461655"). VND khong co don vi le nen phan thap phan (neu co,
// thuong chi la ".0" do lam tron khi xuat file) LUON phai bi BO, khong duoc
// cong don vao phan nguyen. Kiem tra cheo (validateBalanceSheet) da tu phat
// hien va bao dung 5 canh bao lech 10 lan cho ca 2 dong bi anh huong (200 va
// 280) truoc khi co fix nay - xac nhan co che canh bao van hoat dong dung,
// chi thieu buoc TU SUA gia tri.
function extractIntegerDigits(numericToken: string): string | null {
  const core = numericToken.replace(/^[-(]+/, '').replace(/[)]+$/, '');
  const lastDot = core.lastIndexOf('.');
  const lastComma = core.lastIndexOf(',');

  if (lastDot !== -1 && lastComma !== -1) {
    // Ca 2 dau deu xuat hien: dau xuat hien SAU CUNG la ung vien thap phan,
    // dau con lai la nhom nghin.
    const decimalIsDot = lastDot > lastComma;
    const decimalIdx = decimalIsDot ? lastDot : lastComma;
    const thousandsSep = decimalIsDot ? ',' : '.';
    const integerPart = core.slice(0, decimalIdx);
    const fractionPart = core.slice(decimalIdx + 1);
    if (!/^\d{1,2}$/.test(fractionPart)) return null;
    const groups = integerPart.split(thousandsSep);
    if (!/^\d+$/.test(groups[0])) return null;
    if (!groups.slice(1).every((g) => /^\d{3}$/.test(g))) return null;
    return groups.join('');
  }

  if (lastDot !== -1 || lastComma !== -1) {
    const sep = lastDot !== -1 ? '.' : ',';
    const groups = core.split(sep);
    if (groups.length === 1) return /^\d+$/.test(groups[0]) ? groups[0] : null;
    const lastGroup = groups[groups.length - 1];
    if (/^\d{3}$/.test(lastGroup)) {
      if (!/^\d+$/.test(groups[0])) return null;
      if (!groups.slice(1).every((g) => /^\d{3}$/.test(g))) return null;
      return groups.join('');
    }
    if (groups.length === 2 && /^\d{1,2}$/.test(lastGroup)) {
      return /^\d+$/.test(groups[0]) ? groups[0] : null;
    }
    return null;
  }

  return /^\d+$/.test(core) ? core : null;
}

// Vai dong (vd mã 230 "Bất động sản đầu tư" trong TIX) bi thieu 1 cot GIUA
// (thuong la "TM" - Thuyet minh - nam giua Ma so va cac cot gia tri), KHONG
// phai luon thieu cot DAU (STT) nhu gia dinh don gian (kieu "shift deu ca
// dong") tung dung trong lib/ai/qwen-vision-era financial-statements.ts cu -
// 1 shift duy nhat khong du cho truong hop nay (da xac nhan qua debug that voi
// TIX: van mat mã 230 khoi tong neu chi shift). Phan loai theo NOI DUNG tung o
// thay vi vi tri: nhan (co chu cai) -> cot nhan; token ngan thuan so (2-4 chu
// so, co the kem 1 chu cai vd "230"/"411a") -> cot "Ma so"; con lai (dang tien
// te that, hoac "-") -> cac cot gia tri, gan vao cac cot gia tri O CUOI header
// (theo dung thu tu con lai) - vi cac cot gia tri luon o CUOI header va thu tu
// giua chung khong doi, chi co the bi thieu 1 cot metadata o giua.
const MA_SO_PATTERN = /^\d{2,4}[a-zA-Z]?$/;

// Chuoi CHI gom ky tu La Ma (I,V,X,L,C,D,M, co the kem 1 dau phan cach don le)
// - la STT MUC (vd "III.", "VIII", "II)"), KHONG PHAI nhan that - du co the
// TINH CO khop pattern "3+ chu cai lien tiep" duoi day (vd "III" = 3 chu "I").
// Da xac nhan qua CSV that (2026-07-17): dong that su la "III. | Các khoản
// phải thu ngắn hạn | 130 | ...| gia tri |" bi hieu SAI la "da dung vi tri
// san" (chi vi o dau tien "III." tinh co "trong nhu nhan that"), GIU NGUYEN
// hang thay vi phan loai lai theo noi dung - lam nhan THAT ("Các khoản phải
// thu ngắn hạn") bi ket qua o SAI cot (dinh o vi tri STT), khien dong nay
// KHONG con duoc nhan dien la ranh gioi nhom "cap-1" ke tiep, pha tan het
// pham vi tinh tong cho nhom truoc no. Loai truong hop nay TRUOC khi kiem tra
// pattern chu cai chung.
const PURE_ROMAN_NUMERAL_CELL = /^[IVXLCDM]+\s*[.\/)-]?\s*$/;

function looksLikeLabel(cell: string | null): boolean {
  if (typeof cell !== 'string') return false;
  if (PURE_ROMAN_NUMERAL_CELL.test(cell.trim())) return false;
  return /[a-zA-ZÀ-ỹ]{3,}/.test(cell);
}

// KHONG dung MA_SO_PATTERN o day (chi khop ma so DON gian nhu "212"/"117a") -
// se TU CHOI NHAM ca ma so con hop le co dau cham nhu "212.1"/"117.2" (dong
// chi tiet cap 4, rat pho bien), gay regression that (SSI 2026-07-11: dong
// "1.1. Các khoản đầu tư..." mã "212.1" bi coi la "khong hop le" chi vi co
// dau cham, kich hoat phan loai lai OAN, lam mat gia tri "Số cuối kỳ" that).
// Dung dieu kien NGUOC LAI voi looksLikeLabel() - ma so/STT KHONG BAO GIO
// chua 1 CHUOI CHU LIEN TIEP (>=3 ky tu) nhu nhan that, bat ke co dau cham/
// gach ngang hay khong - day moi la tin hieu on dinh de phan biet.
function looksLikeValidMaSoCell(cell: string | null): boolean {
  if (cell === null) return true;
  return !looksLikeLabel(cell);
}

// Ma so trong 1 o DUNG NGHIA: 1-4 chu so, co the kem 1 chu cai hoac 1 muc con
// sau dau cham ("01", "311.1", "411a"). Rong hon MA_SO_PATTERN (2-4 chu so) vi
// KQKD danh so tu "1" (POS: 1, 2, 10, 11, 20...) - va o day viec nhan nham 1 o
// khong lam hong gi ngay, chi gop vao mot phep dem ty le.
const MA_SO_LIKE_CELL = /^\d{1,4}([.,]\d{1,2})?[a-zA-Z]?$/;

// Suy ra cot "Ma so" khi header KHONG dat ten cot nao nhu vay. CHI dua vao cac
// dong DU so o (dong thieu o chua duoc canh lai nen vi tri chua dang tin), va
// doi DA SO ap dao (>=80%) cac o khong rong o cot ung vien la ma so - cot gia
// tri tien te khong bao gio dat nguong nay. Tra ve -1 khi khong du chac, de
// nguyen hanh vi cu.
function inferMaSoColumnIndex(rawRows: string[][], columnCount: number, labelIdx: number): number {
  const candidate = labelIdx + 1;
  if (labelIdx === -1 || candidate >= columnCount) return -1;
  const fullRows = rawRows.filter((row) => row.length === columnCount);
  let nonEmpty = 0;
  let maSoLike = 0;
  for (const row of fullRows) {
    const cell = (row[candidate] ?? '').trim();
    if (cell === '') continue;
    nonEmpty++;
    if (MA_SO_LIKE_CELL.test(cell)) maSoLike++;
  }
  return nonEmpty >= 5 && maSoLike >= nonEmpty * 0.8 ? candidate : -1;
}

function realignRowByContent(
  row: (string | null)[],
  columns: string[],
  labelColumnIndex: number,
  maSoIdx: number
): (string | null)[] {
  // Chi phan loai lai theo NOI DUNG khi THAT SU can (so luong o lech, HOAC o
  // dung vi tri "cot nhan" lai KHONG giong nhan - vd dong "TONG CONG TAI SAN"
  // bo qua cot STT rieng nen nhan bi lech vao dung vi tri cot STT du tong so
  // o van khop 6/6, xem vi du that o smoke test HSG 2026-07-05). Neu o dung vi
  // tri cot nhan DA la nhan that (truong hop binh thuong, da chiem da so cac
  // dong), GIU NGUYEN khong dong cham gi - tranh lam hong cac dong von da
  // dung (da gap that: thu phan loai lai VO DIEU KIEN cho MOI dong lam mot so
  // dong TS ngan han/dai han binh thuong bi xao tron sai, gay lech tong moi).
  //
  // THEM dieu kien: cot "Ma so" (neu co dat ten) phai chua gia tri HOP LY
  // (so ngan hoac trong/"-") - da gap that MBS Q2/2026 (2026-07-11): 1 trang
  // KQKD bi Mistral OCR THIEU dung 1 cot rong o header (7 cot thay vi 8 nhu
  // cac trang con lai CUNG bang), lam MOI ten cot tu vi tri do tro di lech 1
  // so voi du lieu that (header ghi "Ma so" nhung o do LAI la nhan chi tieu,
  // "Thuyet minh" nhung o do LAI la ma so that) - row.length VAN khop
  // columns.length (ca 2 deu 7, trung hop ngau nhien) VA o vi tri "nhan" gia
  // dinh (KE BEN "Ma so") van "trong nhu nhan" (that ra la nhan dung vi
  // tri, chi cac cot SAU no moi lech) nen dieu kien length+label o tren
  // KHONG bat duoc loi nay. Kiem tra them: gia tri O vi tri "Ma so" (theo
  // header) co dang hop le khong - neu KHONG (vd lai la 1 doan van ban dai)
  // thi chac chan header/du lieu da bi lech, phai phan loai lai theo NOI DUNG.
  if (
    row.length === columns.length &&
    looksLikeLabel(row[labelColumnIndex]) &&
    (maSoIdx === -1 || looksLikeValidMaSoCell(row[maSoIdx]))
  ) {
    return row;
  }

  const result: (string | null)[] = new Array(columns.length).fill(null);

  // SUA 2026-07-17 (backtest 16 bao cao Q2/2026 that, CSV): dung LAI
  // looksLikeLabel() (da loai STT La Ma thuan tuy nhu "III.") thay vi 1 regex
  // tho rieng o day - truoc day 2 noi nay dung 2 kiem tra KHAC NHAU (fast-path
  // o tren da sua, nhung buoc tim "o nao la nhan" trong nhanh phan loai lai
  // NAY van dung regex tho cu, KHONG duoc huong loi ich sua o tren) - dong
  // "III. | Các khoản phải thu ngắn hạn | 130 | ..." van bi chon o[0]="III."
  // lam nhan (van khop pattern "3+ chu cai" tho), day nhan THAT ("Các khoản
  // phải thu ngắn hạn") sang vi tri SAI (cot Ma so).
  const labelCellIdx = row.findIndex((cell) => looksLikeLabel(cell));
  if (labelCellIdx !== -1) result[labelColumnIndex] = row[labelCellIdx];

  const remaining = row.filter((_, i) => i !== labelCellIdx);
  // SUA 2026-07-16 (PTI that): 1 dong CHI co toi da 1 o la ma so THAT (nam
  // NGAY SAU nhan - da neu ro trong thiet ke ban dau, xem doan duoi), nhung
  // cach nhan dien CU dua vao HINH DANG (MA_SO_PATTERN, chi khop so tran 2-4
  // chu so) bo sot ma so con co dau cham (vd "311.1"/"329.1" duoi "311"/"329"
  // - CUNG loai da tung sua rieng cho looksLikeValidMaSoCell o tren, nhung
  // chua lan toi day). Khi khong khop duoc, codeIdx=-1 khien CA mã số THAT
  // lan STT bi gop chung vao valueCells, roi bi cat bot 1 o do thua so luong
  // so voi valueSlots - lam mat han 1 cot gia tri that (dau nam) va lech het
  // cac cot con lai. Vi VI TRI (ngay sau nhan) da la tin hieu DUY NHAT can
  // thiet - khong can doan qua hinh dang con so nua - dung THANG vi tri do,
  // dong bo voi bat ky the loai ma so nao (co dau cham hay khong).
  const codeIdx = maSoIdx !== -1 && labelCellIdx !== -1 && labelCellIdx < row.length - 1 ? labelCellIdx : -1;
  const valueCells = remaining.filter((_, i) => i !== codeIdx);

  if (maSoIdx !== -1 && codeIdx !== -1) result[maSoIdx] = remaining[codeIdx];

  const valueSlots = columns.map((_, i) => i).filter((i) => i !== labelColumnIndex && i !== maSoIdx);
  if (valueCells.length > 0) {
    valueSlots.slice(-valueCells.length).forEach((slot, k) => {
      result[slot] = valueCells[k];
    });
  }

  return result;
}

// Cac dong MOC cua BCDKT: ten chi tieu -> ma so chuan. CHI dung de KIEM TRA
// CHEO xem nhan va so lieu cua 1 bang co con khop nhau khong (xem
// repairLabelValueRowShift ngay duoi) - KHONG dung de quyet dinh 1 dong LA gi.
// Quy tac "khong phan loai dong theo so thu tu/ma so" (CLAUDE.md) cam viec
// sau, khong cam viec truoc. Chi lay cac dong CAP TONG co ma so on dinh giua
// cac mau/thong tu; ma so cac dong CHI TIET lech nhau tuy doanh nghiep (da
// doi chieu that: VE3 ghi 320 cho "Phai tra ngan han khac" trong khi TPC ghi
// 319 cho dung chi tieu do) nen KHONG duoc dung lam moc.
const BALANCE_SHEET_CODE_ANCHORS: { test: RegExp; codes: number[] }[] = [
  { test: /^[A-D]?\s*[-.]?\s*TAI SAN NGAN HAN/, codes: [100] },
  { test: /^[A-D]?\s*[-.]?\s*TAI SAN DAI HAN/, codes: [200] },
  { test: /TONG CONG TAI SAN/, codes: [270, 280] },
  { test: /^[A-D]?\s*[-.]?\s*NO PHAI TRA/, codes: [300] },
  { test: /^I\.?\s*NO NGAN HAN/, codes: [310] },
  { test: /^II\.?\s*NO DAI HAN/, codes: [330] },
  { test: /^[A-D]?\s*[-.]?\s*(NGUON )?VON CHU SO HUU/, codes: [400] },
  { test: /TONG CONG NGUON VON/, codes: [430, 440] },
];

function maSoInteger(cell: string | null | undefined): number | null {
  const s = String(cell ?? '').trim();
  return /^\d{3}$/.test(s) ? Number(s) : null;
}

// Dem so dong MOC co ma so KHOP / LECH so voi ma chuan.
function anchorAgreement(rows: string[][], labelIdx: number, maSoIdx: number): { match: number; mismatch: number } {
  let match = 0;
  let mismatch = 0;
  for (const row of rows) {
    const label = normalizeLabelText(row[labelIdx] ?? '');
    if (!label) continue;
    const anchor = BALANCE_SHEET_CODE_ANCHORS.find((a) => a.test.test(label));
    if (!anchor) continue;
    const code = maSoInteger(row[maSoIdx]);
    if (code === null) continue;
    if (anchor.codes.includes(code)) match++;
    else mismatch++;
  }
  return { match, mismatch };
}

// SUA 2026-10-25 (TPC Q3/2026, nguoi dung bao "vay bi doc thanh du phong phai
// tra"): Mistral OCR doi khi nhet dong DANH SO COT cua mau BCDKT (o chi co
// "2") vao lam o dau tien cua dong du lieu dau bang, lam CA LUOI SO bi day
// xuong 1 dong - tu do moi NHAN an so lieu cua dong NGAY DUOI no. Cu the o
// TPC: "Phai tra nguoi ban ngan han" nhan 247,8 ty (thuc ra la TONG no ngan
// han), "Vay no ngan han" nhan 2,67 ty (cua "Phai tra ngan han khac"), "Du
// phong phai tra" nhan 217,7 ty (cua "Vay"). Dau vet de lai o CUOI bang:
// dung 1 dong THUA chi co so, KHONG co nhan ("|  | 331 | - | - |").
//
// Re-OCR KHONG sua duoc (da thu that, run 40168668893: ket qua byte-identical
// - OCR lap lai dung loi cu tren cung file PDF), nen phai sua o day.
//
// Phep sua: ghep nhan dong i voi so lieu dong i+1, bo dong thua cuoi bang.
// CHI ap dung khi ca 3 dieu kien cung dung, de khong dong vao bang binh
// thuong: (1) dong cuoi KHONG co nhan nhung CO so lieu, (2) moi dong deu du
// so o nhu header (de khong giam chuc nang cua realignRowByContent - loi
// LECH O TRONG 1 DONG la viec cua ham do), (3) sau khi ghep lai thi so dong
// MOC khop ma chuan TANG it nhat 2 va KHONG phat sinh moc lech moi. Dieu
// kien (3) la chot an toan that su: voi 1 bang von da dung, phep ghep nay se
// pha vo su khop cua cac dong moc nen bi tu choi ngay.
function repairLabelValueRowShift(rawRows: string[][], columnCount: number, labelIdx: number, maSoIdx: number): string[][] {
  if (labelIdx === -1 || rawRows.length < 4) return rawRows;
  // Khi OCR nuot luon dong header cua bang (da gap that o chinh TPC Q3: header
  // "NGUON VON | MA SO | ..." bi doc thanh 1 DONG DU LIEU, nen bang khong con
  // cot nao TEN la "Ma so" va ca khoi NGUON VON nam chung bang voi khoi TAI
  // SAN), maSoIdx = -1. Dung VI TRI ngay sau nhan lam cot ma so - cung tin
  // hieu ma realignRowByContent da dua vao, xem comment tai do.
  const codeIdx = maSoIdx !== -1 ? maSoIdx : labelIdx + 1;
  if (codeIdx >= columnCount || codeIdx + 1 >= columnCount) return rawRows;

  const isShortLegendDigit = (cell: string | undefined) => /^\d{1,2}$/.test(String(cell ?? '').trim());

  // Dong BAT DAU lech: co nhan that, nhung o ma so lai la 1 chu so ngan (so
  // thu tu cot bi nhet vao) trong khi o KE TIEP moi dung dang ma so.
  let start = -1;
  for (let i = 0; i < rawRows.length - 1; i++) {
    const row = rawRows[i];
    if (row.length !== columnCount || !looksLikeLabel(row[labelIdx])) continue;
    if (maSoInteger(row[codeIdx]) !== null) continue;
    if (!isShortLegendDigit(row[codeIdx]) || maSoInteger(row[codeIdx + 1]) === null) continue;
    start = i;
    break;
  }
  if (start === -1) return rawRows;

  // Dong KET THUC lech: dong THUA chi con so lieu, khong co nhan - day la cho
  // luoi so "tra lai" dong cuoi cung cua khoi. Khong co no thi khong du bang
  // chung la ca khoi bi truot, bo qua.
  let end = -1;
  for (let i = start + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    if (row.length !== columnCount) break;
    if (looksLikeLabel(row[labelIdx])) continue;
    if (row.some((cell, idx) => idx !== labelIdx && String(cell ?? '').trim() !== '')) {
      end = i;
      break;
    }
  }
  if (end === -1 || end - start < 2) return rawRows;

  // Ghep nhan dong i voi so lieu dong i+1 trong DUNG pham vi [start, end],
  // giu nguyen moi dong ngoai pham vi (khoi TAI SAN phia tren va khoi VON CHU
  // SO HUU phia duoi van dung, khong duoc dong vao).
  const shifted = [
    ...rawRows.slice(0, start),
    ...rawRows.slice(start, end).map((row, k) => rawRows[start + k + 1].map((cell, col) => (col === labelIdx ? row[labelIdx] : cell))),
    ...rawRows.slice(end + 1),
  ];

  const before = anchorAgreement(rawRows, labelIdx, codeIdx);
  const after = anchorAgreement(shifted, labelIdx, codeIdx);
  if (after.match - before.match < 2 || after.mismatch > before.mismatch) return rawRows;

  return shifted;
}

// Ten chi tieu DAC TRUNG rieng cua tung bang (theo Thong tu 200/99, khong doi
// du ten BANG co doi ten - xem comment o tren) - dung de nhan dien 1 bang
// markdown DA PARSE thuoc bang nao qua NOI DUNG cac dong cua no thay vi tieu
// de dung truoc no.
const BALANCE_SHEET_CONTENT_MARKERS = [
  'TIEN VA CAC KHOAN TUONG DUONG TIEN',
  'DAU TU TAI CHINH NGAN HAN',
  'PHAI THU NGAN HAN CUA KHACH HANG',
  'TRA TRUOC CHO NGUOI BAN',
  'HANG TON KHO',
  'TAI SAN CO DINH HUU HINH',
  'BAT DONG SAN DAU TU',
  'NGUOI MUA TRA TIEN TRUOC',
  'VON CHU SO HUU',
  'TONG CONG TAI SAN',
  'TONG CONG NGUON VON',
  'VAY VA NO THUE TAI CHINH',
  // BCDKT Ngan hang (Mau B02a/TCTD-HN, Thong tu 49/2014/TT-NHNN) bi Mistral
  // tach thanh 2 bang RIENG giong VAS thuong (nua "A. TAI SAN" + nua "B. NO
  // PHAI TRA VA VON CHU SO HUU" o trang sau) - nhung nua B chi co 1 diem
  // khop VAS ("VON CHU SO HUU") trong khi cung khop luon marker offBalanceSheet
  // "TIEN GUI CUA KHACH HANG" (dong "III. Tien gui cua khach hang" that su cua
  // BCDKT, TRUNG chu voi dong "Tien gui cua khach hang" trong bang ngoai BCTC
  // cua CTCK) -> diem hoa 1-1, ca nua B bi am tham loai bo (da xac nhan qua
  // OCR that HDB Q1/2026, 2026-07-12). Them 2 marker RIENG cua NH (khong xuat
  // hien o CTCK/bao hiem/DN thuong) de nua B luon thang diem ro rang.
  'TIEN GUI VA VAY CAC TCTD KHAC',
  // VCB viet day du "to chuc tin dung", khong viet tat "TCTD" - can ca 2 bien
  // the (da xac nhan qua VCB Q1/2026, 2026-07-12).
  'TIEN GUI VA VAY CAC TO CHUC TIN DUNG KHAC',
  'PHAT HANH GIAY TO CO GIA',
];

const INCOME_STATEMENT_CONTENT_MARKERS = [
  'DOANH THU BAN HANG VA CUNG CAP DICH VU',
  'CAC KHOAN GIAM TRU DOANH THU',
  'DOANH THU THUAN VE BAN HANG',
  'GIA VON HANG BAN',
  // SUA 2026-07-16 (token-AND, duoc NEO bao ve): nhieu DN ghi gon "Loi nhuan
  // gop" (khong "ve ban hang va cung cap dich vu") - noi ve cum ngan "LOI NHUAN
  // GOP" (van doc quyen KQKD, khong o BCDKT/LCTT; khop luon bien the bao hiem
  // "Loi nhuan gop hoat dong kinh doanh bao hiem"). An toan de noi vi day cung
  // la 1 NEO income (ANCHOR_MARKERS_BY_KEY) - neu tinh co khop nham 1 bang khac
  // co neo rieng, neo bang do van thang.
  'LOI NHUAN GOP',
  'DOANH THU HOAT DONG TAI CHINH',
  'CHI PHI BAN HANG',
  'CHI PHI QUAN LY DOANH NGHIEP',
  'LOI NHUAN THUAN TU HOAT DONG KINH DOANH',
  'LOI NHUAN SAU THUE THU NHAP DOANH NGHIEP',
  // KQKD mau bao hiem (Mau B02a-DNPNT, Thong tu 232/2012/TT-BTC) dung tu ngu
  // RIENG, khong trung markers VAS thuong nao o tren - "Phan II - chi tiet
  // theo hoat dong" hay bi Mistral tach thanh 2 bang markdown (ngat giua trang)
  // va NUA DAU (ma 01-11.1: Doanh thu phi bao hiem, Phi nhuong tai BH, Doanh
  // thu thuan HDKDBH, Chi boi thuong) truoc khi them cac marker duoi day KHONG
  // khop bat ky VAS marker nao ca -> classifyTableByContent tra ve null, ca
  // bang bi am tham BO QUA (khong loi, khong canh bao - phat hien qua doi
  // chieu that bao cao Bao hiem NN&PTNT Q1/2026, 2026-07-10). Chi them tu ngu
  // DAC TRUNG rieng cua bao hiem (khong trung voi doanh nghiep/ngan hang/chung
  // khoan thuong) nen an toan, khong lam sai lech phan loai cac bang khac.
  'DOANH THU PHI BAO HIEM',
  'PHI NHUONG TAI BAO HIEM',
  'DOANH THU THUAN HOAT DONG KINH DOANH BAO HIEM',
  'CHI BOI THUONG',
  'LOI NHUAN GOP HOAT DONG KINH DOANH BAO HIEM',
  'TONG CHI PHI HOAT DONG KINH DOANH BAO HIEM',
  // KQKD mau chung khoan (Mau B02-CTCK, Thong tu 210/2014 + 334/2016/TT-BTC)
  // cung dung tu ngu rieng, khong "CHI PHI QUAN LY DOANH NGHIEP" (CTCK ghi
  // "CHI PHI QUAN LY" hoac "...CONG TY CHUNG KHOAN", thieu hau to "DOANH
  // NGHIEP") - da xac nhan qua 2 bao cao that SSI/MBS 2026-07-11.
  'DOANH THU NGHIEP VU MOI GIOI CHUNG KHOAN',
  'CHI PHI NGHIEP VU MOI GIOI CHUNG KHOAN',
  'CONG DOANH THU HOAT DONG',
  'CONG CHI PHI HOAT DONG',
  // SUA 2026-07-17 (backtest 16 bao cao Q2/2026 that, BSL): tach ['TONG LOI
  // NHUAN','TRUOC THUE'] rieng (thay the "TONG LOI NHUAN KE TOAN TRUOC THUE"
  // cung nhac) de hut bien the Ngan hang bo "ke toan" (nguoi dung luu y
  // 2026-07-16). KHONG them bien the "bo Tong" (['LOI NHUAN KE TOAN','TRUOC
  // THUE']) o day nua - DA THU va BO (xac nhan qua BSL that): thuyet minh "Chi
  // phi thue TNDN hien hanh" (RAT PHO BIEN, hau het cong ty deu co) thuong BAT
  // DAU bang CHINH XAC dong "Loi nhuan ke toan truoc thue" (khong "Tong") de
  // doi chieu thue suat - ngay ca o tang diem THUONG (+1, khong phai neo 100),
  // 1 bang thuyet minh NHO (4-5 dong, khong co marker nao khac) van du de
  // "thang" (diem 1 > 0, khong hoa) va bi phan loai NHAM thanh incomeStatement -
  // SAI THAM LANG (khong canh bao). NGHIEM TRONG HON: lib/analysis.ts:501 co
  // finder `byLabel(['LOI NHUAN KE TOAN TRUOC THUE'])` dung CHINH cum nay tra
  // cuu 1 chi tieu phan tich - neu dong thuyet minh lot vao bang, finder co
  // nguy co lay NHAM gia tri doi chieu thue suat (khac han LNTT that) thay vi
  // dong KQKD that, sai am tham 1 chi tieu hien thi cho nguoi dung. Chap nhan
  // MAT do phu (KQKD bo "Tong" VA "ke toan" cung luc, hiem) de tranh rui ro nay -
  // 1 bang KQKD that luon con nhieu marker KHAC (Doanh thu thuan, Gia von hang
  // ban, Loi nhuan gop...) du nhan dung du thieu rieng dong nay.
  ['TONG LOI NHUAN', 'TRUOC THUE'],
  'LOI NHUAN KE TOAN SAU THUE',
  // KQKD mau Ngan hang (Mau B03/TCTD-HN, Thong tu 49/2014/TT-NHNN) dung tu
  // ngu rieng, khong trung markers VAS/bao hiem/CTCK nao o tren - da xac nhan
  // qua 2 bao cao that HDB/VCB Q1/2026 (2026-07-12). Truoc khi them 2 marker
  // nay, bang van duoc gan dung nho 1 diem khop TINH CO ("LOI NHUAN THUAN TU
  // HOAT DONG KINH DOANH" khop 1 phan trong dong "Loi nhuan thuan tu hoat dong
  // kinh doanh TRUOC CHI PHI DU PHONG RUI RO TIN DUNG") - them marker RIENG de
  // khong con phu thuoc may rui 1 diem khop nhu vay. KQKD Ngan hang co CA cot
  // "Quy nay"/"Luy ke tu dau nam" (rong hon, vd VCB) hay bi Mistral tach
  // THANH 2 TRANG RIENG (trang 1: tu "Thu nhap lai thuan" den "Tong loi nhuan
  // truoc thue"; trang 2 "tiep theo": tu "Chi phi thue TNDN" den "Loi nhuan
  // thuan...phan bo cho co dong") - trang 2 KHONG khop bat ky marker nao o
  // tren (chi con "Chi phi thue TNDN"/"Loi nhuan sau thue" ngan gon, khac
  // 'other' luon viet day du "...THU NHAP DOANH NGHIEP") nen bi am tham loai
  // bo, lam LNST/LNST Cty Me luon null - da xac nhan qua VCB Q1/2026
  // (2026-07-12, HDB KHONG co cot Luy ke nen KQKD gon hon, khong bi tach
  // trang). Them marker CHI cho trang 2 nay.
  'CHI PHI THUE TNDN',
  // SUA 2026-07-15 (theo phan hoi nguoi dung, xac nhan qua markdown OCR THAT
  // cua CTG Q1/2026, sau khi OCR gioi han 11 trang de xem lai): CTG ngat
  // trang MUON HON VCB 1 nhip - trang chua "Chi phi thue TNDN" (marker tren)
  // DUNG LAI o "XII. Chi phi thue TNDN", doan "XIII. Loi nhuan sau thue" tro
  // di nam trong 1 bang RIENG (dung ngay sau tieu de that "BÁO CÁO KẾT QUẢ
  // HOẠT ĐỘNG HỢP NHẤT (Tiếp theo)") KHONG con chua "Chi phi thue TNDN" nen
  // khong khop marker nao o tren, bi am tham loai bo. LAN DAU sua (cung ngay)
  // da DOAN SAI ca 2 cum tu dac trung (dung "cổ đông của Ngân hàng mẹ"/"cổ
  // đông thiểu số" - khong co that trong van ban) - markdown OCR THAT cho
  // thay CTG viet "XIII. Lợi nhuận sau thuế TNDN" / "XIV. Lợi ích của cổ
  // đông KHÔNG KIỂM SOÁT" (khong phai "thieu so") / "XV. Lợi nhuận thuần
  // của cổ đông Ngân hàng" (khong co "mẹ"). KHONG dung "LOI NHUAN SAU THUE"
  // tran (trung voi dong BCDKT rat pho bien "Loi nhuan sau thue CHUA PHAN
  // PHOI") - dung "LOI NHUAN SAU THUE TNDN" (hau to TNDN lam no khac han
  // dong BCDKT). "LOI ICH CUA CO DONG KHONG KIEM SOAT" giu nguyen dang OCR
  // (co "CUA") - khac voi marker equity da co san o statement-shared.ts
  // (KNOWN_EQUITY_DIRECT_CHILD_CONTENT, khong co "CUA") nen khong trung.
  'LOI NHUAN SAU THUE TNDN',
  'LOI ICH CUA CO DONG KHONG KIEM SOAT',
  'LOI NHUAN THUAN CUA CO DONG NGAN HANG',
  'LAI CO BAN TREN CO PHIEU',
];

const CASH_FLOW_CONTENT_MARKERS: ContentMarker[] = [
  // SUA 2026-07-16 (MCH that): chuyen 4 marker duoi tu chuoi CO DINH sang
  // MANG tu khoa BAT BUOC (AND, khong doi hoi lien tiep - xem ContentMarker/
  // matchesContentMarker) - MCH chen them "CAC"/"CAC KHOAN" giua cac cum tu
  // ("...TU CÁC hoạt động kinh doanh", "...VÀ CÁC KHOẢN tương đương tiền cuối
  // kỳ"), pha vo chuoi lien tuc cua ca 2 marker "TU HOAT DONG..." VA "TIEN VA
  // TUONG DUONG TIEN CUOI KY", khien CA 2 doan LCTT (hoat dong kinh doanh LAN
  // dau tu/tai chinh) khong khop bat ky marker cashFlow nao, bi phan loai
  // NHAM (doan 1 hoa diem tinh co voi "HANG TON KHO" cua BCDKT qua dong
  // "Bien dong hang ton kho", roi vao balanceSheet) hoac bi loai hoan toan
  // (doan 2, khong hoa diem voi bang nao ca).
  ['LUU CHUYEN TIEN', 'HOAT DONG KINH DOANH'],
  ['LUU CHUYEN TIEN', 'HOAT DONG DAU TU'],
  'LUU CHUYEN TIEN THUAN TRONG KY',
  ['TIEN VA', 'TUONG DUONG TIEN CUOI KY'],
  // SUA 2026-07-15 (theo phan hoi nguoi dung, xac nhan qua markdown OCR THAT
  // CTG Q1/2026): mau Ngan hang (B04a/TCTD-HN) viet DAY DU HON "Tiền và các
  // khoản tương đương tiền TẠI THỜI ĐIỂM cuối kỳ" (chen them "cac khoan"/"tai
  // thoi diem") - khong con la substring lien tuc cua marker tren, nen dong
  // "VII. ...cuoi ky" (thuong roi vao 1 bang RIENG chi 1 dong do ngat trang)
  // khong khop marker nao, van bi loai (du filter <3 dong da duoc sua o
  // duoi, xem parseStatementsFromMarkdown). Them bien the rieng, dac trung
  // du de khong trung BCDKT/KQKD/offBalanceSheet.
  'TAI THOI DIEM CUOI KY',
  'KHAU HAO TAI SAN CO DINH',
  'TIEN CHI TRA LAI VAY',
  'TIEN CHI NOP THUE THU NHAP DOANH NGHIEP',
  // SUA 2026-12-07 (ra soat TT99/2025 + TT43/2026): 2 marker ngay tren la ten
  // theo Thong tu 200/2014. Mau B03-DN (TT99/2025) va B03-DN/HN (TT43/2026)
  // DOI TEN chinh 2 dong nay:
  //   ma 04: "Tien chi tra lai vay"        -> "Chi phi di vay da tra"
  //   ma 05: "Tien chi nop thue TNDN"      -> "Thue thu nhap doanh nghiep da nop"
  // (xem them khoan 8 Dieu 2 TT43/2026: doi "Chi phi lai vay"/"Tien lai vay"
  // thanh "Chi phi di vay" - ap dung cho ca ma 06/14 cua phuong phap gian
  // tiep). Do tren data/ocr-markdown (2.011 file): ten MOI "chi phi di vay da
  // tra" xuat hien o 1.112 bao cao, ten CU chi con 57 - tuc marker cu gan nhu
  // het tac dung lam diem nhan dien bang LCTT. Giu CA 2 (116 bao cao van dung
  // ten cu, va bao cao ky truoc 2026 van phai doc duoc).
  'CHI PHI DI VAY DA TRA',
  'THUE THU NHAP DOANH NGHIEP DA NOP',
  // Ma 12 phuong phap gian tiep: "Tang, giam chi phi tra truoc" (TT200) ->
  // "Tang, giam chi phi cho phan bo" (TT99, khoan 5 Dieu 2 TT43) - 1 dong CHI
  // co trong LCTT, khong trung BCDKT/KQKD nen an toan lam marker rieng.
  'TANG, GIAM CHI PHI CHO PHAN BO',
];

// SUA 2026-07-14 (theo yeu cau nguoi dung, sau khi gap that PTI - xem lich su
// day du 3 phuong an DA THU trong comment ngay canh containsHeadingMarkerNearStart
// o tren, gom ca 1 bien the trung gian dung DUY NHAT dong "Tien va tuong duong
// tien cuoi ky" - lan luot bi loai vi deu dua vao so khop 1 CUM TU/1 DONG DON
// LE, luon co nguy co trung tinh co voi 1 dong khac o noi khac trong tai lieu
// (da xac nhan that: dong "...cuoi ky CUA KHACH HANG" trong bang ngoai BCTC
// cua CTCK, VND/BVS).
//
// PHUONG AN CUOI CUNG (theo de nghi nguoi dung 2026-07-14): thay vi khop 1
// DONG DON LE, doi hoi CA MOT CHU KY 3 DONG LIEN TIEP DUNG THEO TRINH TU BAT
// BUOC theo luat ke toan VN (ma so 50 -> 60 -> [61 tuy chon] -> 70, Mau
// B03-DN va tuong duong cho NH/CTCK/bao hiem - LUON co ca 3 buoc nay, khong
// phu thuoc loai hinh DN): "Luu chuyen tien thuan trong ky" -> "Tien va tuong
// duong tien DAU ky" -> "Tien va tuong duong tien CUOI ky". Da xac nhan qua 2
// bao cao that KHAC LOAI HINH (DRI "other", BID "bank") deu ra DUNG chu ky 3
// dong nay theo dung thu tu; con dong va cham da biet (VND/BVS, "...cuoi ky
// CUA KHACH HANG") KHONG co cap dong "thuan trong ky"/"dau ky" di truoc no -
// no chi giong o DUNG 1 dong don le, khong giong ca chu ky 3 buoc. Doi hoi ca
// 3 dong dung thu tu giam manh rui ro khop nham so voi 1 dong rieng le (van
// KHONG the chung minh dung 100% - suy luan tren van ban OCR, khong phai cau
// truc PDF that - nhung xac suat trung ngau nhien ca 1 CHU KY 3 BUOC bat buoc
// theo luat o 1 noi khac la rat thap). KHONG con dua vao containsHeadingMarkerNearStart
// ("#") nua theo de nghi nguoi dung - ham do van giu nguyen o tren, chua xoa,
// de dung lai/ket hop them neu can.
const CASH_FLOW_NET_ROW_MARKER = 'TIEN THUAN TRONG KY';
const CASH_FLOW_BALANCE_ROW_CORE_MARKER = 'TUONG DUONG TIEN';
// SUA 2026-07-16 (phan hoi nguoi dung, xac nhan qua CTS that): CTS dung
// "dau NAM"/"cuoi NAM" cho 2 dong so du dau/cuoi (trong khi chinh dong "Luu
// chuyen tien thuan TRONG KY" ngay truoc do van dung "KY" nhu binh thuong -
// khong nhat quan ngay trong CUNG 1 bao cao). Them ca "QUY" phong truoc (theo
// de nghi nguoi dung, chua xac nhan qua bao cao that nao dung dung bien the
// nay - de phong bao cao quy dung "dau quy"/"cuoi quy" thay vi "ky"/"nam").
const CASH_FLOW_BEGIN_ROW_SUFFIX_MARKERS = ['DAU KY', 'DAU NAM', 'DAU QUY'];
const CASH_FLOW_END_ROW_SUFFIX_MARKERS = ['CUOI KY', 'CUOI NAM', 'CUOI QUY'];
// So dong toi da cho phep xen giua 2 moc trong chu ky (vd dong tuy chon "Anh
// huong thay doi ty gia hoi doai" xen giua "dau ky" va "cuoi ky" - xac nhan
// qua DRI that). TANG tu 2 len 3 (2026-07-16, xac nhan qua FTS/CTCK that):
// mau CTCK con tach "dau ky"/"cuoi ky" thanh 2 dong con RIENG ("- Tien"/"-
// Cac khoan tuong duong tien") CONG THEM dong ty gia tuy chon - tong 3 dong
// xen giua, vuot nguong 2 truoc day. Khi khong tim thay chu ky (vd truong
// hop nay truoc khi sua), OCR probe se quet HET toan van (khong dung lai
// dung luc) VA pham vi tim bang mo rong het ca Thuyet minh, co the lam mot
// bang trong Thuyet minh (vd bang khau hao tai san co dinh chi tiet theo
// loai) bi tron nham cot voi BCDKT that qua mostCommonColumns - da xac nhan
// qua FTS Q1/2026 that (OCR het 83 trang, header BCDKT bi ghi de thanh cot
// cua 1 bang phu trong Thuyet minh).
const CASH_FLOW_ENDING_ROW_GAP = 3;

function isMarkdownDataRow(rawLine: string): boolean {
  return rawLine.trim().startsWith('|');
}

function matchesCashFlowNetRow(rawLine: string): boolean {
  return isMarkdownDataRow(rawLine) && normalizeLabelText(rawLine).includes(CASH_FLOW_NET_ROW_MARKER);
}

function matchesCashFlowBalanceRow(rawLine: string, suffixMarkers: string[]): boolean {
  if (!isMarkdownDataRow(rawLine)) return false;
  const normalized = normalizeLabelText(rawLine);
  return normalized.includes(CASH_FLOW_BALANCE_ROW_CORE_MARKER) && suffixMarkers.some((m) => normalized.includes(m));
}

// Tim vi tri dong "Tien va tuong duong tien cuoi ky" THAT SU - CHI tinh khi no
// la dong THU 3 (hoac thu 4 neu co dong ty gia xen giua) trong dung 1 chu ky 3
// buoc (xem comment o tren), khong phai chi can khop 1 dong don le. -1 neu
// khong tim thay du ca chu ky trong pham vi.
function findCashFlowEndingSequenceIndex(lines: string[], searchFromIndex: number): number {
  for (let i = searchFromIndex; i < lines.length; i++) {
    if (!matchesCashFlowNetRow(lines[i])) continue;
    let beginIndex = -1;
    for (let j = i + 1; j <= i + 1 + CASH_FLOW_ENDING_ROW_GAP && j < lines.length; j++) {
      if (matchesCashFlowBalanceRow(lines[j], CASH_FLOW_BEGIN_ROW_SUFFIX_MARKERS)) {
        beginIndex = j;
        break;
      }
    }
    if (beginIndex === -1) continue;
    for (let k = beginIndex + 1; k <= beginIndex + 1 + CASH_FLOW_ENDING_ROW_GAP && k < lines.length; k++) {
      if (matchesCashFlowBalanceRow(lines[k], CASH_FLOW_END_ROW_SUFFIX_MARKERS)) {
        return k;
      }
    }
  }
  return -1;
}

// SUA 2026-07-16 (theo phan hoi nguoi dung, xac nhan qua PVP that): mau DN
// thuong dung "Luu chuyen tien TE tu hoat dong tai chinh" cho dong TIEU DE
// muc, VA "Luu chuyen tien THUAN tu hoat dong tai chinh" cho dong TONG -
// CA HAI deu chen them 1 tu ("TE"/"THUAN") giua "TIEN" va "TU", khong con la
// substring lien tuc cua 1 chuoi co dinh. Dung 2 tu khoa RIENG (khong doi
// hoi lien tiep, giong cach da sua cho "TONG"/"TAI SAN" o lib/analysis.ts)
// thay vi 1 chuoi cung nhac - khop duoc ca 2 bien the tren LAN dang ngan
// "Luu chuyen tien tu hoat dong tai chinh" (Ngan hang/CTCK, khong chen tu nao).
function isCashFlowFinancingSectionLine(normalizedLine: string): boolean {
  return normalizedLine.includes('LUU CHUYEN TIEN') && normalizedLine.includes('HOAT DONG TAI CHINH');
}

// SUA 2026-07-16 (theo de nghi nguoi dung, sau khi gap that CTG - dong "cuoi
// ky" that nam CACH dong "dau ky" toi 28 dong do NGAT TRANG giua chung, vuot
// xa moi nguong CASH_FLOW_ENDING_ROW_GAP hop ly nao). Thay vi tiep tuc tang
// nguong gap (van co gioi han, se lai vo hieu voi 1 khoang cach khac trong
// tuong lai), dung 1 tin hieu THU TU (khong gioi han khoang cach) thay cho
// tin hieu KHOANG CACH: "Luu chuyen tien ... hoat dong tai chinh" LUON la
// MUC CUOI CUNG trong 3 muc chinh cua LCTT (kinh doanh/dau tu/tai chinh,
// bat buoc theo luat ke toan, thu tu khong doi) - dong "cuoi ky" THAT SU
// LUON nam SAU dong nay, bat ke co bao nhieu dong chi tiet/ngat trang xen
// giua. CHI dung ham nay lam DU PHONG (goi SAU KHI ham chinh xac hon o tren
// da thu va khong tim thay) - it rui ro hon dua lam chinh vi khong gioi han
// khoang cach (vd co the khop qua 1 doan van xuoi dai nhac lai ca 2 cum tu -
// da giam rui ro nay bang isMarkdownDataRow, chi nhan HANG BANG that).
function findCashFlowEndingByFinancingSectionOrder(lines: string[], searchFromIndex: number): number {
  let lastFinancingIndex = -1;
  for (let i = searchFromIndex; i < lines.length; i++) {
    if (!isMarkdownDataRow(lines[i])) continue;
    const normalized = normalizeLabelText(lines[i]);
    if (isCashFlowFinancingSectionLine(normalized)) lastFinancingIndex = i;
    if (lastFinancingIndex !== -1 && matchesCashFlowBalanceRow(lines[i], CASH_FLOW_END_ROW_SUFFIX_MARKERS)) {
      return i;
    }
  }
  return -1;
}

// SUA 2026-07-17 (theo yeu cau nguoi dung, sau khi BSL that lo ra ca lop 1 LAN
// lop 2 o tren deu KHONG tim duoc diem ket thuc LCTT): trang LCTT "hoat dong
// tai chinh" cua BSL bi Mistral OCR ra 1 KHOI JSON CAPTION (khong phai bang
// markdown "| ... |" chuan) - khong co dong "Tien dau ky"/"Tien cuoi ky" nao o
// DANG BANG THAT trong ca tai lieu de 2 lop tren bam vao, Thuyet minh lot het
// vao pham vi quet.
//
// LOP DU PHONG THU 3: KHOI PHUC lai co che HEADING+TU KHOA da tung dung LAM
// CHINH truoc day (2026-07-14, xem lich su "phuong an (c)" ngay tren comment
// nay - da GIU LAI duoi dang comment, chua xoa - va NOTES_SECTION_MARKERS)
// nhung bi thay boi co che CASH_FLOW_ENDING_SEQUENCE (lop 1/2 o tren) lam
// CHINH theo de nghi nguoi dung luc do - comment cu ghi ro co che nay "Hoat
// dong dung" (khong loi, chi bi thay vi nguoi dung muon 1 tin hieu thong nhat
// hon lam CHINH). Dung lai y nguyen tinh than do lam DU PHONG cuoi cung.
//
// Muc tieu de: TEN CHINH THUC cua chinh mau bieu Thuyet minh - "Bản thuyết
// minh báo cáo tài chính" (Mau B09-DN, Thong tu 200/2014/TT-BTC) - la ten GOI
// PHAP LY co dinh cua ca mau bieu, khong phai 1 cach dien dat tuy chon. Ban
// dau thu dung tieu de MUC 3 cu the ("Chuan muc va Che do ke toan ap dung")
// nhung KIEM TRA LAI qua chinh du lieu BSL that moi phat hien BSL dung so muc/
// ten muc KHAC (muc 3 cua BSL la "Tóm tắt những chính sách kế toán chủ yếu",
// khong co muc rieng ten "Chuẩn mực và Chế độ kế toán ap dung" - cum do chi
// xuat hien duoi dang VAN XUOI long trong muc 2(a) "Tuyên bố về tuân thủ") -
// SO MUC/TEN MUC CON LAI (1,2,3,4...) bien doi qua nhieu giua cac cong ty de
// dung an toan. NGUOC LAI, TEN CHINH cua ca mau bieu ("Bản thuyết minh báo
// cáo tài chính"/"Thuyết minh báo cáo tài chính") xac nhan xuat hien O CA 2
// bao cao that (BSL: "**Thuyết minh báo cáo tài chính quý 2...**" dang chu
// dam KHONG "#"; FTS: "## BẢN THUYẾT MINH BÁO CÁO TÀI CHÍNH RIÊNG" dang "##")
// - dung looksLikeHeadingLine (dong ngan, khong phai hang bang - KHONG doi
// hoi "#" nhu ban goc 2026-07-14, vi BSL khong dung "#" cho dong nay) thay vi
// yeu cau "#" nghiem ngat, de tuong thich CA 2 kieu OCR danh dau tieu de.
//
// AN TOAN VOI COLLISION DA BIET (trang bia liet ke ten 4 bang dang danh sach,
// xem comment parseStatementsFromMarkdown ve firstContentLine): ham nay CHI
// duoc goi voi `searchFromIndex` = diem DA XAC NHAN qua noi dung bang THAT (
// firstContentLine, sau trang bia) - dong lap lai ten "Thuyet minh" o trang
// bia (TRUOC firstContentLine) nam NGOAI pham vi tim kiem cua ham nay, khong
// con rui ro khop nham nhu lan dau thu (2026-07-14).
const NOTES_SECTION_TITLE_MARKERS = [['THUYET MINH', 'BAO CAO TAI CHINH']];

// SUA 2026-07-22 (xac nhan qua NCT that): cau dan chieu lap lai o CUOI MOI
// TRANG ("Các Thuyết minh đính kèm là bộ phận hợp thành của Báo cáo tài
// chính"/bien the "...la bo phan khong the tach roi cua...") CUNG chua ca 2
// token 'THUYET MINH' va 'BAO CAO TAI CHINH' nhu tieu de that, va la 1 CAU
// NGAN (<80 ky tu, khong bat dau bang "|") nen lot qua looksLikeHeadingLine -
// bi hieu NHAM la tieu de that cua muc Thuyet minh, khien findNotesSectionStartIndex
// (phuong an du phong CUOI CUNG khi ca 2 phuong an chinh xac hon deu that bai -
// dung o cac bao cao bi OCR cut ngang truoc khi toi LCTT/Thuyet minh that, vd
// NCT) cat pham vi bang NGAY SAU dong dau tien co ca 2 tu khoa, xoa mat BCDKT/
// KQKD dang doc dang do. Loai truong hop nay bang tu khoa DAC TRUNG RIENG cua
// cau dan chieu (khong bao gio xuat hien trong 1 dong TIEU DE that, vd "Thuyết
// minh báo cáo tài chính quý 2..."): "DINH KEM" (dinh kem) va "BO PHAN" (bo
// phan hop thanh/khong the tach roi).
//
// THEM 2026-07-23 (xac nhan qua ORS that, CTCK mau B01-CTCK): bien the KHAC
// cua CUNG 1 loai cau dan chieu cuoi trang - "Báo cáo này phải được đọc cùng
// với bản thuyết minh Báo cáo tài chính" (khong dung "đính kèm"/"bộ phận" nhu
// mau DN nen 2 tu khoa tren khong bat duoc) - CUNG chua ca 'THUYET MINH' va
// 'BAO CAO TAI CHINH', CUNG la cau ngan lap lai sau MOI trang BCDKT/KQKD,
// CUNG gay dung 1 hau qua (cat mat KQKD/LCTT con lai). Them tu khoa dac trung
// rieng "PHAI DUOC DOC CUNG" (khong bao gio xuat hien trong 1 dong TIEU DE
// that).
const NOTES_SECTION_DISCLAIMER_EXCLUDE_MARKERS = ['DINH KEM', 'BO PHAN', 'PHAI DUOC DOC CUNG'];

// THEM 2026-08-10 (xac nhan qua SHE that): 1 bien the GARBLED khac cua CUNG 1
// cau dan chieu cuoi trang - OCR doc sai "...phai duoc DOC CUNG ban thuyet
// minh..." thanh "...phai duoc CONG BANG BANG thuyet minh..." - khong khop
// bat ky marker chu nao o tren (dua het vao dung cum tu). Them tung bien the
// garbled rieng le se khong bao gio het (di nguoc feedback_prefer_structural_over_wording_fixes).
// Tin hieu CAU TRUC on dinh hon: MOI bien the cau dan chieu da gap (Q2/2026
// corpus: "...phai duoc doc cung...", "...duoc doc kem voi...", bien the
// garbled cua SHE) DEU bat dau bang "Bao cao nay" - khong co TIEU DE THAT nao
// cua muc Thuyet minh lai bat dau bang cum tu nay (tieu de that luon la "(Ban)
// Thuyet minh bao cao tai chinh...", khong bao gio la "Bao cao nay..."). Dung
// prefix nay CHAN CA LOP bien the, khong chi 1 cai da biet.
const NOTES_SECTION_DISCLAIMER_EXCLUDE_PREFIX = 'BAO CAO NAY';

function isNotesSectionTitleHeadingLine(normalizedLine: string): boolean {
  // Bo dau nhan manh markdown ("*"/"_") va khoang trang O DAU truoc khi kiem
  // tra prefix - cau dan chieu thuong duoc OCR in nghieng ca cau (vd
  // "*Báo cáo này phải được...*"), neu khong bo se khong con khop
  // startsWith("BAO CAO NAY") vi con "*" chen truoc (xac nhan qua chinh SHE:
  // 1 lan lap KHONG in nghieng, 1 lan lap SAU do LAI in nghieng "*Báo cáo này
  // phải được được cùng...*" - can xu ly ca 2 dang).
  const withoutEmphasis = normalizedLine.replace(/^[*_\s]+/, '');
  if (withoutEmphasis.startsWith(NOTES_SECTION_DISCLAIMER_EXCLUDE_PREFIX)) return false;
  if (NOTES_SECTION_DISCLAIMER_EXCLUDE_MARKERS.some((m) => normalizedLine.includes(m))) return false;
  return NOTES_SECTION_TITLE_MARKERS.some((tokens) => tokens.every((t) => normalizedLine.includes(t)));
}

// MOI 2026-10-30 (TMT Q3/2026 that - nguoi dung bao "doc thieu hau het so
// lieu"): Mistral OCR GAN SAI tieu de "# THUYẾT MINH BÁO CÁO TÀI CHÍNH HỢP
// NHẤT (TIẾP)" cho cac TRANG TIEP cua BCDKT - ngay duoi tieu de do la bang
// "| TÀI SẢN | Mã số | Thuyết minh | Số cuối năm | Số đầu năm |", tuc van la
// BCDKT chu khong phai Thuyet minh. BCDKT cua TMT nam tren 3 trang va bi 2
// tieu de sai nay cat thanh 3 bang; findCashFlowEndingIndex (khong tim duoc
// chu ky ket thuc LCTT vi LCTT chua tung duoc OCR) roi xuong lop fallback nay
// va cat PHAM VI QUET ngay tai tieu de sai dau tien - mat 2/3 BCDKT (32 dong
// thay vi 128).
//
// Dau hieu CAU TRUC de loai tieu de sai (khong bam theo tu ngu): bang DAU
// TIEN ngay sau tieu de co cot "Mã số" DI KEM cot "TÀI SẢN"/"NGUỒN VỐN"/"CHỈ
// TIÊU" - dac trung cua 3 bang chinh, Thuyet minh that khong in cot Ma so.
// Giua marker va bang dau tien luon co vai dong van ban (ten cong ty, dia
// chi, ky bao cao, tieu de that cua bang, "Don vi tinh: VND") - quet qua
// chung, nhung CO GIOI HAN de khong di lan sang 1 muc hoan toan khac.
const MAX_LINES_TO_FIRST_TABLE = 40;

function firstTableHeaderAfter(lines: string[], fromIndex: number): string[] | null {
  const until = Math.min(lines.length, fromIndex + MAX_LINES_TO_FIRST_TABLE);
  for (let i = fromIndex; i < until; i++) {
    const cells = splitMarkdownRow(lines[i]);
    if (cells && !isSeparatorRow(cells)) return cells;
  }
  return null;
}

function headerLooksLikeMainStatement(headerCells: string[]): boolean {
  const normalized = headerCells.map((c) => normalizeLabelText(c));
  const coMaSo = normalized.some((c) => c.includes('MA SO'));
  const coNhanBangChinh = normalized.some(
    (c) => c.includes('TAI SAN') || c.includes('NGUON VON') || c.includes('CHI TIEU')
  );
  return coMaSo && coNhanBangChinh;
}

function findNotesSectionStartIndex(lines: string[], searchFromIndex: number): number {
  for (let i = searchFromIndex; i < lines.length; i++) {
    if (!looksLikeHeadingLine(lines[i])) continue;
    if (!isNotesSectionTitleHeadingLine(normalizeLabelText(lines[i]))) continue;
    // Tieu de "Thuyet minh" ma ngay sau la 1 bang CHINH thi la tieu de bi OCR
    // gan sai cho trang tiep cua bang do - bo qua, tim tieu de that o sau.
    const header = firstTableHeaderAfter(lines, i + 1);
    if (header && headerLooksLikeMainStatement(header)) continue;
    return i;
  }
  return -1;
}

// Diem vao DUY NHAT cho ca containsNotesSectionMarker va parseStatementsFromMarkdown
// - thu phuong an chinh xac hon (khoang cach gioi han) TRUOC, fallback sang
// phuong an thu tu (khong gioi han khoang cach) khi phuong an dau khong tim
// thay gi, CUOI CUNG fallback sang tieu de mandated cua Thuyet minh (lop 3,
// BSL that) khi CA 2 lop tren deu that bai (vd 1 trang LCTT bi OCR hong hoan
// toan, khong con dong bang nao de bam vao).
function findCashFlowEndingIndex(lines: string[], searchFromIndex: number): number {
  const strict = findCashFlowEndingSequenceIndex(lines, searchFromIndex);
  if (strict !== -1) return strict;
  const byOrder = findCashFlowEndingByFinancingSectionOrder(lines, searchFromIndex);
  if (byOrder !== -1) return byOrder;
  const notesStart = findNotesSectionStartIndex(lines, searchFromIndex);
  if (notesStart !== -1) return notesStart - 1;
  return -1;
}

// Rieng CTCK (Mau B01-CTCK): "Cac chi tieu ngoai bao cao tinh hinh tai chinh"
// - tai san/tien/no CTCK QUAN LY HO nha dau tu (KHONG thuoc BCDKT chinh cua
// CTCK). Nam NGAY SAU BCDKT trong tai lieu goc - da xac nhan qua 2 bao cao
// that SSI (hop nhat, Q1/2026) va MBS (kiem toan, nam 2025) 2026-07-11, ca 2
// deu dung dung cac tu khoa duoi day du cau chu khac nhau kha nhieu cho tung
// dong rieng le (vd SSI "cua CTCK", MBS "cua cong ty chung khoan"; SSI "Trung
// tam Luu ky Chung khoan", MBS "VSDC" - ten moi cua chinh to chuc do). KHONG
// dung "CHUNG QUYEN" lam marker (co xuat hien lai trong KQKD - vd "danh gia
// lai phai tra chung quyen" - se gay diem hoa voi incomeStatement, xem
// classifyTableByContent).
// "NO KHO DOI DA XU LY" (co san o tren) tinh co cung xuat hien trong bang
// "Cac chi tieu ngoai bao cao tinh hinh tai chinh" cua Ngan hang (muc 7, Mau
// B02a/TCTD-HN) - da xac nhan qua 3 bao cao that HDB/VCB/MBB Q1/2026
// (2026-07-12), nen bang nay da duoc gan dung KEY ngay ca truoc khi them
// marker rieng. Them "BAO LANH VAY VON" (dong 1, dac trung rieng cua NH,
// khong trung CTCK) de khong con phu thuoc 1 marker dung chung ngau nhien.
const OFF_BALANCE_SHEET_CONTENT_MARKERS = [
  'TAI SAN QUAN LY THEO CAM KET',
  'NO KHO DOI DA XU LY',
  'CO PHIEU DANG LUU HANH',
  'TIEN GUI CUA KHACH HANG',
  'VE TIEN GUI GIAO DICH CHUNG KHOAN',
  'BAO LANH VAY VON',
];

// SUA 2026-07-16 (phan hoi nguoi dung, xac nhan qua MIG that): 1 marker la
// CHUOI CO DINH se gay ton thuong voi cac cong ty chen them tu giua (vd
// "Lưu chuyển tiền THUẦN TỪ/ (SỬ DỤNG VÀO) hoạt động tài chính" - ca "THUAN"
// LAN "/ (SU DUNG VAO)" chen giua "TU" va "HOAT DONG", khong con la 1 chuoi
// lien tuc voi bat ky bien the co dinh nao). Cho phep 1 marker la MANG cac
// tu khoa BAT BUOC (AND, khong doi hoi lien tiep) thay vi 1 chuoi don - dung
// chung 1 tinh than voi cach da sua cho "TONG"/"TAI SAN" (lib/analysis.ts)
// va isCashFlowFinancingSectionLine o tren.
type ContentMarker = string | string[];
function matchesContentMarker(labelText: string, marker: ContentMarker): boolean {
  if (typeof marker === 'string') return labelText.includes(marker);
  return marker.every((m) => labelText.includes(m));
}

const CONTENT_MARKERS_BY_KEY: { key: keyof FinancialStatements; markers: ContentMarker[] }[] = [
  { key: 'balanceSheet', markers: BALANCE_SHEET_CONTENT_MARKERS },
  { key: 'incomeStatement', markers: INCOME_STATEMENT_CONTENT_MARKERS },
  { key: 'cashFlow', markers: [...CASH_FLOW_CONTENT_MARKERS, ['LUU CHUYEN TIEN', 'HOAT DONG TAI CHINH']] },
  { key: 'offBalanceSheet', markers: OFF_BALANCE_SHEET_CONTENT_MARKERS },
];

// SUA 2026-07-16 (theo de nghi nguoi dung): marker "NEO" = tu khoa chi xuat
// hien o DUNG 1 trong 4 bang (khong map mo giua cac bang). classifyTableByContent
// cham diem TUONG DOI, nen 1 marker MAP MO (vd "Tien va cac khoan tuong duong
// tien" co o CA BCDKT lan dong ket thuc LCTT) co the cong diem GIA cho sai bang
// va lat nham phan loai. Y tuong nguoi dung: neu bang chua 1 NEO cua LCTT (vd
// "Luu chuyen tien tu hoat dong tai chinh") thi dong "tien va tuong duong tien"
// trong bang do CHAC CHAN thuoc LCTT, khong the la BCDKT - NEO thang marker map
// mo. Cho neo trong so LON (ANCHOR_WEIGHT) de 1 neo luon ap dao moi so marker
// map mo -> co the noi long marker map mo sang token-AND (tang recall) ma KHONG
// so lat nham bang.
//
// NGUYEN TAC CHON NEO: CHI gom marker CHAC CHAN doc quyen 1 bang. Neu bo sot 1
// marker le ra doc quyen -> chi mat 1 phan tin hieu an toan, bang do roi ve cham
// diem tho nhu cu (van dung). Neo SAI (thuc te co o bang khac) moi nguy hiem ->
// chon BAO THU. KHONG gom cac marker da biet MAP MO: "TIEN VA... TUONG DUONG
// TIEN" (BCDKT + LCTT), "HANG TON KHO" (BCDKT + LCTT bien dong), "VON CHU SO HUU"
// (BCDKT + bao cao bien dong VCSH), "LOI ICH... CO DONG KHONG KIEM SOAT" (KQKD +
// VCSH BCDKT), "NO KHO DOI DA XU LY"/"TIEN GUI CUA KHACH HANG" (offBS + BCDKT NH).
// NEO lay tu MAU BIEU CHUAN Thong tu (KHONG suy tu sample - sample it + nhieu):
//   other: TT200/2014 + TT99/2025 (B01/B02/B03-DN)
//   bank:  TT49/2014/TT-NHNN + TT200 (B02/B03/B04-TCTD)
//   CTCK:  TT210/2014 + TT334/2016 (B01/B02/B03-CTCK)
//   bao hiem: TT232/2012/TT-BTC (B01/B02/B03-DNPNT)
// Da doi chieu tung ung vien qua mirror-check tren corpus that
// (scripts/_debug-anchor-validate.ts) va LOAI cac dong "soi guong" THAT theo
// chuan (xuat hien o ca 1 bang anh em). LUU Y: mirror-check tren sample co
// NHIEU (bao cao OCR loi lam thuyet minh lot sang bang khac, hoac cache cu phan
// loai nham) - KHONG auto-loai theo sample; chuan Thong tu la nguon chan ly,
// mirror-check chi de canh bao ra soat. Vi du da CAN NHAC va GIU (chuan noi doc
// quyen, mirror la nhieu): "LOI NHUAN GOP" (RYG lot thuyet minh vao BCDKT),
// "LUU CHUYEN TIEN..." (cache cu xep nham dong LCTT vao BCDKT). Vi du da LOAI
// (mirror THAT theo chuan): "VON GOP CUA CHU SO HUU" (LCTT "Tien thu... nhan
// von gop cua CSH"), "TAI SAN DAI HAN" (LCTT dau tu "mua sam... tai san dai han
// khac"), "DU PHONG NGHIEP VU" (KQKD bao hiem "chi phi du phong nghiep vu"),
// "PHI NHUONG TAI BAO HIEM" (BCDKT "Du phong phi nhuong tai bao hiem" - bug MIG),
// "PHAT HANH GIAY TO CO GIA" (LCTT NH), cac neo offBS CTCK (soi guong BCDKT vi
// bang "ngoai BCTHTC" hay bi gop chung voi BCDKT).
// TOKEN-AND cho tung neo: CHI giu tu khoa PHAN BIET COT LOI (mang = AND, khong
// doi hoi lien tiep) de HUT bien the wording (chen "ngan han"/"ve ban hang..."/
// "cong ty chung khoan" giua) - KHONG khop ca cum cung tung chu (nguon goc lỗi
// gion). 2 RANG BUOC an toan (da doi chieu mirror-check corpus that,
// scripts/_debug-anchor-validate.ts):
//  1) Token phai du DAC TRUNG de KHONG soi guong bang anh em (vd bo "phai thu
//     cua khach hang" vi CTCK "ngoai BCTHTC" cung co "phai thu...cua khach hang").
//  2) TRANH token PHAN TAN: classifyTableByContent khop token tren NHAN CA
//     BANG gop lai -> 2 token roi rac (o 2 dong khac nhau) van khop. Vd
//     ['LOI NHUAN SAU THUE','THU NHAP DOANH NGHIEP'] khop NHAM BCDKT (co "LNST
//     chua phan phoi" + "thue TNDN hoan lai" o 2 dong) -> dung CUM LIEN
//     'LOI NHUAN SAU THUE THU NHAP DOANH NGHIEP'. Cac cum con lai da kiem: 2
//     token luon di CUNG 1 dong chi tieu, khong phan tan.
const ANCHOR_MARKERS_BY_KEY: Partial<Record<keyof FinancialStatements, ContentMarker[]>> = {
  balanceSheet: [
    // NGUYEN TAC (nguoi dung 2026-07-16): neo BCDKT phai la khoan MUC SO DU
    // (stock) KHONG THE xuat hien duoi dang DONG TIEN/CHI PHI (flow) o LCTT/KQKD.
    // -> chi dung TONG, TAI SAN CO DINH, VON/QUY/LNST. TRANH cac khoan von luu
    // dong (phai thu/phai tra/nguoi mua tra truoc/vay) vi LCTT GIAN TIEP dieu
    // chinh "tang giam" chung, va ban CHI TIET cua 1 so cong ty liet ke dich
    // danh (vd "tra no goc VAY VA NO THUE TAI CHINH", "tang giam PHAI TRA NGUOI
    // BAN") -> soi guong, neo GIA. Da BO: Nguoi mua tra tien truoc, Phai tra
    // nguoi ban, Vay va no thue tai chinh, va 2 neo CTCK (Phai tra HDGD chung
    // khoan / Tien nop Quy ho tro thanh toan - "Tien nop..." ban chat la dong
    // tien chi o LCTT). CTCK/NH van duoc neo qua cac dong TONG.
    ['TONG CONG TAI SAN'],          // ma 270
    ['TONG CONG NGUON VON'],        // ma 440
    ['TAI SAN NGAN HAN'],           // ma 100 (header muc, LCTT khong co)
    ['TAI SAN CO DINH HUU HINH'],   // ma 221
    ['TAI SAN CO DINH VO HINH'],    // ma 227
    // SUA 2026-07-17 (phat hien qua backtest 16 bao cao Q2/2026 that, BSL):
    // BO ca 3 neo "tung quy/von rieng le" (Quy khen thuong+phuc loi, LNST chua
    // phan phoi, Thang du von co phan) - KHAC voi cac neo TONG/TAI SAN CO DINH
    // o tren (khong the co thuyet minh "bien dong" rieng), MOI quy/von don le
    // trong BCDKT THUONG co 1 thuyet minh BIEN DONG RIENG (mau bang "Bao cao
    // tinh hinh bien dong VCSH" dang CHUYEN VI - cot la TUNG quy/von, dong la
    // moc thoi gian/su kien: "Trich quy khen thuong phuc loi", "Co tuc"...) -
    // EQUITY_CHANGES_COLUMN_MARKERS (kiem tra qua isEquityChangesStatementTable)
    // CHI bat duoc dang bang CHUAN (dong=quy, cot=thoi gian), KHONG bat duoc
    // dang CHUYEN VI nay, nen bang thuyet minh nay truoc day bi loai an toan
    // (diem = 0, khong khop marker nao) - neo token-AND ['QUY KHEN THUONG',
    // 'PHUC LOI'] moi them lai KHOP dung dong "Trich quy khen thuong phuc loi"
    // (mo ta bien dong, KHONG phai dong BCDKT that) trong bang thuyet minh nay,
    // keo CA BANG THUYET MINH (con nam trong pham vi quet do notesLine chua cat
    // het - gioi han rieng, khong sua o day) vao BCDKT that - SAI THAM LANG
    // (khong mismatch nao duoc bao, vi khong dung cong thuc nao ca) - nguy hiem
    // hon ca 1 mismatch co canh bao. Nguyen tac tu day: CHI neo BCDKT bang cac
    // dong KHONG THE co thuyet minh bien dong dang nay (Tong/Tai san co dinh) -
    // BAT KY quy/von DON LE nao (du la ten khac) deu co nguy co tuong tu, khong
    // chi rieng 3 cai da phat hien.
    // Ngan hang (TT49) - dung TONG rieng cua NH (mau khong co "Tong cong ...")
    ['TONG TAI SAN'],
    ['TONG NO PHAI TRA', 'VON CHU SO HUU'],
    // Bao hiem (TT232) - "Tai san tai bao hiem" doc quyen BCDKT (KHAC "phi
    // nhuong tai bao hiem" ben KQKD; la so du tai san, khong phai dong tien).
    ['TAI SAN TAI BAO HIEM'],
  ],
  incomeStatement: [
    // Pho quat / DN thuong (TT200) - dung tu khoa GON, doc quyen KQKD
    ['DOANH THU THUAN'],            // ma 10 ("...ve ban hang..."/"...HDKD bao hiem")
    // SUA 2026-07-17 (theo phan hoi nguoi dung): TRUOC DAY tung siet ['GIA
    // VON']->['GIA VON HANG BAN'] va BO han ['CHI PHI QUAN LY'] khoi neo, vi 1
    // bao cao (BSL) co thuyet minh chi tiet "Gia von KHAC"/"Chi phi quan ly
    // KHAC" khop nham. DA REVERT theo yeu cau nguoi dung: siet/bo mot marker
    // TONG QUAT (dung cho MOI cong ty) chi vi 1 bao cao cu the la sai huong -
    // rui ro BO SOT bien the that cua cac cong ty KHAC (vd "Gia von" khong co
    // "hang ban", hay CTCK ghi "Chi phi quan ly cong ty chung khoan") lon hon
    // nhieu so voi loi ich tranh 1 mismatch hiem. Nguyen nhan that cua BSL la
    // O TANG DIEM CAT (notesLine khong cat het vi trang LCTT "hoat dong tai
    // chinh" cua BSL bi Mistral OCR ra 1 khoi JSON caption thay vi bang
    // markdown chuan, khong the tim thay chu ky ket thuc) - KHONG phai loi
    // marker. Day la 1 loi OCR hiem, kho khai quat hoa (giong tinh than
    // feedback_prefer_structural_over_wording_fixes) - chap nhan BSL co the
    // con hien mismatch/canh bao do phan du (thuyet minh lot qua) thay vi
    // noi long marker cho MOI bao cao khac de vá rieng 1 truong hop.
    ['GIA VON'],                    // ma 11
    ['LOI NHUAN GOP'],              // ma 20 (hut ca "...HDKD bao hiem")
    ['GIAM TRU DOANH THU'],         // ma 02
    ['CHI PHI BAN HANG'],           // ma 25
    ['CHI PHI QUAN LY'],            // ma 26 (hut "...doanh nghiep"/"...cong ty CK")
    // KHONG dung ['LOI NHUAN THUAN','HOAT DONG KINH DOANH'] (ma 30) lam neo:
    // LCTT GIAN TIEP Ngan hang (TT49, Mau B04a/TCTD-HN) co dong CHINH THUC "Loi
    // nhuan thuan tu hoat dong kinh doanh TRUOC NHUNG THAY DOI ve tai san va
    // cong no hoat dong" NGAY TRONG muc "I. Luu chuyen tien tu hoat dong kinh
    // doanh" - chua CA 2 token nay trong CUNG 1 bang LCTT that (khong phai suy
    // doan, la dong chinh thuc theo mau bieu). Neo se soi guong that voi LCTT
    // Ngan hang -> BO, du KHONG hien trong corpus (chi 4 bao cao bank, co the
    // OCR chua bat het chi tiet LCTT NH).
    //
    // SUA 2026-07-17 (BSL that): BO CA 2 bien the "Loi nhuan [ke toan/Tong]
    // truoc thue" khoi TANG NEO (100 diem) - thuyet minh "Chi phi thue TNDN
    // hien hanh" (RAT PHO BIEN, hau het cong ty deu co) thuong BAT DAU bang
    // dung dong "Loi nhuan ke toan truoc thue" de doi chieu thue suat, khop
    // nham va lat CA bang thuyet minh do thanh incomeStatement neu no lot qua
    // notesLine (gioi han rieng cua tung tai lieu, chua sua o day) - SAI THAM
    // LANG (khong mismatch/canh bao nao ca, nguy hiem hon 1 mismatch co bao).
    // Da CHUYEN CA 2 xuong tang marker THUONG (+1 diem, xem
    // INCOME_STATEMENT_CONTENT_MARKERS o tren) - van hut duoc bien the thieu
    // "Tong"/"ke toan" (yeu cau nguoi dung 2026-07-16) nhung o muc diem thap
    // hon nhieu, khong du de 1 minh quyet dinh phan loai 1 bang khong co marker
    // that nao khac.
    'LOI NHUAN SAU THUE THU NHAP DOANH NGHIEP', // ma 60 (CUM LIEN - tranh token phan tan)
    ['CHI PHI THUE', 'TNDN', 'HIEN HANH'], // ma 51
    ['CHI PHI THUE', 'TNDN', 'HOAN LAI'],  // ma 52
    ['LAI CO BAN TREN CO PHIEU'],   // ma 70
    // Bao hiem (TT232 B02-DNPNT)
    ['DOANH THU PHI BAO HIEM'],
    ['CHI BOI THUONG'],             // KHAC "du phong boi thuong" (BCDKT)
    // Chung khoan (TT210 B02-CTCK)
    ['NGHIEP VU MOI GIOI CHUNG KHOAN'], // ca doanh thu lan chi phi moi gioi
    ['CONG DOANH THU HOAT DONG'],
    ['CONG CHI PHI HOAT DONG'],
    // Ngan hang (TT49 B03-TCTD)
    ['THU NHAP LAI THUAN'],
    ['LAI THUAN', 'HOAT DONG DICH VU'],
    // KHONG dung ['DU PHONG RUI RO TIN DUNG'] lam neo: LCTT GIAN TIEP Ngan hang
    // (TT49) co dong dieu chinh phi tien mat CHINH THUC "Chi phi du phong rui ro
    // tin dung" NGAY TRONG muc "I. Luu chuyen tien tu hoat dong kinh doanh" (cong
    // lai khoan chi phi khong bang tien tu Loi nhuan truoc thue) - chua dung
    // token nay trong LCTT that. Cung ly do voi neo tren, BO du corpus chua bat
    // duoc.
    //
    // SUA 2026-07-25 (xac nhan qua CDO that, mau song ngu B02-DN kem Thong tu
    // 99/2025): 1 trang KQKD duoc Mistral OCR ra HOAN TOAN bang tieng Anh
    // ("CONSOLIDATED INCOME STATEMENT", "Net revenue from sales...", "Net
    // profit after tax"...) trong khi BCDKT/LCTT cung tai lieu van ra dung
    // tieng Viet - moi marker o tren deu tieng Viet nen diem = 0 tren bang nay,
    // classifyTableByContent tra ve null, KQKD mat trang HOAN TOAN (0 dong).
    // Them 1 neo tieng Anh CHUAN cua chinh mau dich TT99/2025 (khong doi giua
    // cong ty, cung 1 ban dich chinh thuc) - "Net profit after tax" phan biet
    // ro voi LCTT gian tiep (luon bat dau bang "Net profit BEFORE tax", khong
    // bao gio "after tax").
    ['NET PROFIT AFTER TAX'], // ma 60
  ],
  cashFlow: [
    // 3 muc chinh - "LUU CHUYEN TIEN" chi co o LCTT (moi loai hinh)
    ['LUU CHUYEN TIEN', 'HOAT DONG KINH DOANH'],
    ['LUU CHUYEN TIEN', 'HOAT DONG DAU TU'],
    ['LUU CHUYEN TIEN', 'HOAT DONG TAI CHINH'],
    ['LUU CHUYEN TIEN THUAN TRONG KY'],
    ['TIEN CHI TRA', 'LAI VAY'],
    ['TIEN CHI NOP THUE', 'THU NHAP DOANH NGHIEP'],
    // 2 neo tren la ten TT200. Thong tu 99/2025 doi ten CHINH 2 dong nay trong
    // Mau B03-DN: ma 04 "Tien chi tra lai vay" -> "Chi phi di vay da tra" (ma
    // 14 cua LCTT gian tiep: "Tien lai vay da tra" -> cung ten do), va ma 05
    // "Tien chi nop thue TNDN" -> "Thue thu nhap doanh nghiep da nop". Giu CA
    // 2 bo ten vi doanh nghiep tron lan (FRT ghi ten cu o KQKD nhung ten moi o
    // LCTT trong cung 1 bo bao cao).
    //
    // Neo co trong so ANCHOR_WEIGHT=100 nen 1 neo sai la ca bang thuyet minh
    // bi phan loai thanh LCTT. Da do an toan trang
    // (scripts/_debug-tt99-lctt-anchor-2026-12-07.ts, quet THO tung khoi bang
    // markdown tren 2.011 file): "CHI PHI DI VAY DA TRA" xuat hien 1.107 lan,
    // "THUE THU NHAP DOANH NGHIEP DA NOP" 1.676 lan, va CA HAI deu xuat hien
    // 0 lan ngoai bang co "LUU CHUYEN TIEN" - khong co bang nao khac bi keo.
    ['CHI PHI DI VAY DA TRA'],
    ['THUE THU NHAP DOANH NGHIEP DA NOP'],
    ['TIEN THU', 'BAN HANG', 'CUNG CAP DICH VU'], // LCTT truc tiep (KHAC "doanh thu ban hang" KQKD)
    'TIEN THU TU PHAT HANH CO PHIEU', // CUM LIEN (token phan tan o BCDKT NH)
    // KHONG dung "khau hao TSCD" (1 so KQKD chi tiet co "chi phi khau hao") va
    // "...tuong duong tien cuoi ky" (soi guong BCDKT) - LCTT da du neo.
  ],
  offBalanceSheet: [
    // CHI giu neo Ngan hang (ngoai bang) - chi tieu "ngoai BCTHTC" CTCK hay bi
    // gop chung voi BCDKT -> soi guong. offBS van phan loai qua marker thuong.
    ['BAO LANH VAY VON'],
  ],
};

// 1 neo ap dao MOI so marker map mo (moi bang co <100 marker) - dam bao "co
// neo cua bang X" luon thang "chi co marker map mo cua bang Y".
const ANCHOR_WEIGHT = 100;

// "Bao cao tinh hinh bien dong von chu so huu" (mau B03-DN va tuong duong cho
// NH/CTCK/bao hiem) - mau bieu BAT BUOC dung dung 3 cum tu cot nay theo luat
// ke toan (KHONG doi ten giua cac loai hinh doanh nghiep, khac han cach dat
// ten linh hoat cua BCDKT/KQKD/LCTT). Phat hien qua CỘT (table.columns), KHONG
// phai qua nhan dong nhu classifyTableByContent - day la tin hieu CAU TRUC on
// dinh hon nhieu so voi dua vao 1 nhan dong don le nhu "VON CHU SO HUU" (xem
// bug FTS 2026-07-15 duoi).
const EQUITY_CHANGES_COLUMN_MARKERS = ['SO DU DAU NAM', 'SO DU DAU KY', 'TANG GIAM TRONG KY', 'SO DU CUOI KY', 'SO DU CUOI NAM'];

// SUA 2026-07-15 (theo phan hoi nguoi dung, xac nhan qua FTS Q1/2026 that):
// "Bao cao bien dong von chu so huu" nam GIUA BCDKT that va KQKD/LCTT (khac
// vi tri da ghi nhan truoc do o comment containsNotesSectionMarker - vi tri co
// the khac nhau tuy cong ty) - bang nay co 1 dong TONG tieu de "Von chu so
// huu" NEN khop marker 'VON CHU SO HUU' cua BALANCE_SHEET_CONTENT_MARKERS,
// VA khong khop du markers nao cua 3 key con lai de bi loai qua "hoa diem" ->
// classifyTableByContent gan NHAM ca bang nay vao 'balanceSheet', bang GOP LAN
// voi BCDKT that (mostCommonColumns) khien columns cuoi cung la CUA BANG SAI
// (vd "So du dau nam"/"So tang/giam trong ky"/"So du cuoi ky" thay vi "Ma
// so"/"Thuyet minh"/"So cuoi ky"/"So dau nam" cua BCDKT that) - toan bo BCDKT
// xuat ra Excel bi hong (cot rac, KQKD an theo cung bi anh huong vi cung
// nguyen nhan can pham vi). Chan bang nay TRUOC KHI cham diem theo nhan dong -
// dung CAU TRUC COT (bat bien theo luat) thay vi co gang liet ke them tru
// (dung tinh than "uu tien tin hieu cau truc" da chot truoc do).
// SUA 2026-07-22 (xac nhan qua AGR that, mau CTCK Thong tu 210): BCDKT THAT
// (standalone, khong phai bang bien dong VCSH) dung dung ten cot "SỐ DƯ CUỐI
// KỲ"/"SỐ DƯ ĐẦU NĂM" thay vi "Số cuối kỳ"/"Số đầu năm" thuong gap - trung
// vo tinh 2/5 EQUITY_CHANGES_COLUMN_MARKERS, bi loai NHAM khoi ca 3 bang
// chinh (balanceSheet VA offBalanceSheet cua AGR deu bi mat trang vi cung 1
// nguyen nhan). Them tin hieu NOI DUNG de phan biet AN TOAN: bang bien dong
// VCSH (dang "dong la tung quy/von, cot la thoi gian/su kien") KHONG BAO GIO
// co dong "TAI SAN NGAN HAN"/"TONG CONG TAI SAN" (2 neo TAI SAN mot chieu,
// chi BCDKT that moi co, khong lien quan gi den von/quy) - neu co it nhat 1
// trong 2 neo nay o COT NHAN, chac chan la BCDKT that du trung cot, KHONG
// duoc loai.
function isEquityChangesStatementTable(table: ParsedTable): boolean {
  const columnText = table.columns.map((c) => normalizeLabelText(String(c ?? ''))).join(' | ');
  const matches = EQUITY_CHANGES_COLUMN_MARKERS.reduce((count, marker) => count + (columnText.includes(marker) ? 1 : 0), 0);
  if (matches < 2) return false;
  const labelIndex = table.labelIndex;
  const labelText = table.rows.map((row) => normalizeLabelText(String(row[labelIndex] ?? ''))).join(' | ');
  // "TAI SAN QUAN LY THEO CAM KET" - dong tieu de rieng cua bang "Cac chi
  // tieu ngoai BCTHTC" (CTCK, Thong tu 210) - AGR con bi mat trang bang nay
  // vi CUNG trung marker cot voi bang BCDKT that o tren, dung lai chinh
  // marker da co san (OFF_BALANCE_SHEET_CONTENT_MARKERS) thay vi lap lai.
  if (
    labelText.includes('TAI SAN NGAN HAN') ||
    labelText.includes('TONG CONG TAI SAN') ||
    labelText.includes('TAI SAN QUAN LY THEO CAM KET')
  ) {
    return false;
  }
  return true;
}

// SUA 2026-07-17 (phan hoi nguoi dung, xac nhan qua ABW/ATS/CTS/GEE/NTC/UDJ/VPD
// Q2/2026 that): classifyTableByContent cham diem tren TOAN BO text cac dong
// GOP LAI, khong kiem tra bang co THAT SU la 1 bang chi tieu ke toan hay
// khong - 2 loai bang trang bia hay vo tinh "trung tu khoa" ma bi gan NHAM
// vao 1 trong 3 bang chinh (dong dau bang that bi thay bang rac):
//
// 1. Bang "Muc luc" (liet ke TEN 4 bang + so trang, vd "Bao cao tinh hinh tai
//    chinh | 01-04") - chinh no LIET KE ten cac bang nen tu khoa cua ca 4 key
//    (balanceSheet/incomeStatement/cashFlow/notes) deu xuat hien, ngau nhien
//    "thang" 1 key nao do khi cac key khac hoa diem thap hon. Nhan dien: bang
//    co >=2 dong/cot la TEN NGUYEN VAN 1 trong cac bao cao/muc chinh (mau
//    bieu bat buoc dung dung cum tu nay lam TIEU DE muc luc, khong doi theo
//    cong ty) - khac han 1 chi tieu ke toan that (khong bao gio ten 1 dong la
//    "Bao cao tinh hinh tai chinh" nguyen van).
// 2. Bang "so sanh nhanh"/"highlights" o trang bia (vd "Tong doanh thu | Ky
//    nay | Ky truoc | Chenh lech | Ty le tang/giam") - dung dung tu vung
//    "Doanh thu" trung INCOME_STATEMENT_CONTENT_MARKERS nhung la 1 bang tom
//    tat rieng (3-10 dong), KHONG PHAI bang KQKD day du. Nhan dien qua cum tu
//    dac trung CHI co o loai bang tom tat nay (BCDKT/KQKD/LCTT day du theo
//    mau bieu chuan khong bao gio dung "Ty le tang/giam"/"Chenh lech...so voi
//    ky truoc" lam ten cot/dong).
const COVER_PAGE_SECTION_NAME_MARKERS = [
  'BAO CAO TINH HINH TAI CHINH',
  // SUA 2026-12-07: TT99/2025 (va khoan 3 Dieu 2 TT43/2026) doi ten bao cao
  // "Bang can doi ke toan" -> "Bao cao tinh hinh tai chinh", NHUNG do tren
  // 2.011 file markdown that: 116 bao cao van dung DUY NHAT ten cu va 551 bao
  // cao dung CA 2 ten trong cung 1 file (vd Masan ghi ca "Bang can doi ke
  // toan rieng" lan "Bao cao tinh hinh tai chinh rieng"). Thieu ten cu o day,
  // bang "Muc luc" cua nhung bao cao do chi dem duoc 1 ten muc (<2) nen KHONG
  // bi nhan la trang bia, de roi bi gan NHAM vao 1 trong 3 bang chinh.
  'BANG CAN DOI KE TOAN',
  'BAO CAO KET QUA HOAT DONG',
  'BAO CAO LUU CHUYEN TIEN TE',
  'THUYET MINH BAO CAO TAI CHINH',
  'BAO CAO CUA BAN TONG GIAM DOC',
  'BAO CAO CUA BAN GIAM DOC',
  'BAO CAO KIEM TOAN',
];

function isCoverPageOrSummaryTable(table: ParsedTable): boolean {
  const combinedText = [...table.columns, ...table.rows.flat()]
    .map((cell) => normalizeLabelText(String(cell ?? '')))
    .join(' | ');

  const sectionNameMatches = COVER_PAGE_SECTION_NAME_MARKERS.reduce(
    (count, marker) => count + (combinedText.includes(marker) ? 1 : 0),
    0
  );
  if (sectionNameMatches >= 2) return true;

  // SUA 2026-07-22 (xac nhan qua BTP that): "TANG GIAM"/"CHENH LECH" LA TU
  // VUNG BINH THUONG trong 1 bang LCTT (phuong phap gian tiep) THAT SU - vd
  // "Tăng, giảm các khoản phải thu"/"Tăng giảm hàng tồn kho" (dong dieu chinh
  // von luu dong, hau nhu bat buoc co) VA "Lãi, lỗ CHÊNH LỆCH tỷ giá hối đoái
  // do đánh giá lại..." (dong dieu chinh ty gia, rat pho bien voi cong ty co
  // giao dich ngoai te) - CA HAI deu la NOI DUNG DONG (row), khong phai TEN
  // COT nhu vi du "highlight table" that su ("Tổng doanh thu | Kỳ này | Kỳ
  // trước | Chênh lệch | Tỷ lệ tăng/giảm" - o do 2 cum tu nay la TEN COT).
  // Truoc day cham diem tren combinedText (gom CA rows), khien 1 bang LCTT
  // that (co ca 2 dong tren) bi hieu NHAM la bang tom tat, xoa mat toan bo
  // LCTT. Doi sang CHI xet table.columns (dung dung tin hieu CAU TRUC ma vi
  // du gom trong comment tren mo ta - TEN COT, khong phai noi dung dong).
  const columnText = table.columns.map((cell) => normalizeLabelText(String(cell ?? ''))).join(' | ');
  const hasTangGiam = columnText.includes('TANG GIAM') || columnText.includes('TANG/GIAM');
  const hasPercentChangeWording = columnText.includes('TY LE') && hasTangGiam;
  const hasDifferenceWording =
    columnText.includes('CHENH LECH') && (hasTangGiam || columnText.includes('SO VOI KY TRUOC') || columnText.includes('CUNG KY'));
  // SUA 2026-07-18 (FTS that): bang "giai trinh bien dong loi nhuan" (bat
  // buoc theo Thong tu 96/2020/TT-BTC, cong bo kem BCTC) dung dung ten dong
  // "Loi nhuan truoc thue"/"Loi nhuan sau thue" GIONG HET KQKD that nhung la
  // 1 bang tom tat rieng (don vi "Trieu dong" ghi NGAY TRONG ten cot, kem 1
  // cot "Bien dong (%)" o cuoi) - KQKD/BCDKT chuan khong bao gio dung "Bien
  // dong" lam ten cot (chi cong bo 1 dong "Don vi tinh" duy nhat ben ngoai
  // bang, khong co cot % rieng).
  const hasBienDongPercentWording = combinedText.includes('BIEN DONG') && combinedText.includes('%');
  // SUA 2026-07-23 (xac nhan qua CBI that): cong van "giai trinh bien dong ket
  // qua SXKD" (mau rieng, DVT "Trieu dong", KHONG phai KQKD chuan) dung dong
  // "Chỉ tiêu" trung ten voi KQKD that (Doanh thu ban hang/Gia von/Loi nhuan
  // gop...) nhung THIEU rieng dong "Doanh thu thuan" (gop chung voi dong 1 vi
  // khong co khoan giam tru) va don vi la TRIEU dong thay vi VND day du -> khi
  // bi gop nham vao incomeStatement (dropRedundantDuplicateTables khong nhan
  // ra day la ban trung lap vi it dong hon + so lieu khac scale), Doanh thu
  // thuan bi mat hoan toan VA cac dong con lai bi lech scale ~10^6 lan so voi
  // dong tu bang KQKD that, gay hang loat canh bao khong khop. Tin hieu CAU
  // TRUC rieng cua mau nay (khong dua vao tu vung de tranh trung voi LCTT that
  // nhu 2 tin hieu tren): dong "chu giai cot" ngay duoi tieu de bang ghi CONG
  // THUC hieu chinh dang "N=N-N" (vd "5=1-2") cho cot chenh lech - KQKD/BCDKT
  // chuan khong bao gio dat 1 O RIENG chi la 1 cong thuc so hoc nhu vay. PHAI
  // khop TRON VEN CA O (^...$), khong phai substring: dong nhan chi tieu that
  // (vd "Loi nhuan gop ve ban hang va cung cap dich vu (20 = 10-11)") cung
  // CHUA cung dang cong thuc trong ngoac nhu 1 phan cua ten dai hon - neu chi
  // do substring se khop nham CA bang KQKD that, xoa mat toan bo du lieu (da
  // bat qua khi tu kiem chung bang rebuild-from-saved-markdown.ts).
  const hasFormulaColumnLegend = [...table.columns, ...table.rows.flat()].some((cell) =>
    /^\d+\s*=\s*\d+\s*[-+]\s*\d+$/.test(String(cell ?? '').trim())
  );
  // SUA 2026-10-20 (bug that SZB Q2 VA Q3/2026): cong van "giai trinh bien
  // dong LNST" cua SZB dat ten cot la "STT | Nội dung | Quý 3/2026 | Quý
  // 3/2025 | Tỷ lệ Chênh lệch" - KHONG khop bat ky tin hieu TU NGU nao o
  // tren ("TY LE" co nhung khong di kem "TANG GIAM"; "CHENH LECH" co nhung
  // khong di kem "SO VOI KY TRUOC"/"CUNG KY"), nen ca bang lot qua va bi
  // classifyTableByContent gan vao incomeStatement. Hau qua dung nhu nguoi
  // dung mo ta: 3 dong cua no (5 cot) bi alignRowToColumns can PHAI vao
  // khung 7 cot cua KQKD that, day gia tri Quy nay sang DUNG O CUA Quy cung
  // ky nam truoc -> LNST quy nay = 0 va LNST cung ky = so quy nay.
  //
  // Day la lan thu 4 phai them 1 bien the TU NGU cho cung 1 loai bang (FTS
  // 2026-07-18, BTP/highlight 2026-07-22, CBI 2026-07-23) - dung han cach do
  // (xem feedback_prefer_structural_over_wording_fixes) va chot bang tin hieu
  // CAU TRUC bat bien: bang so sanh BAT BUOC phai co 1 cot ty le %, con mau
  // bieu phap ly B01/B02/B03-DN thi KHONG BAO GIO co cot % (ty le la so TU
  // TINH o tang phan tich cua he thong nay). Nhan dien qua CHINH GIA TRI
  // trong cot (khong phai ten cot - SZB dat ten cot la "Tỷ lệ Chênh lệch",
  // con FTS la "Biến động (%)": ten thi moi noi mot kieu, nhung O GIA TRI
  // thi deu la "Tăng 100,56%"/"-12%"... deu co dau "%").
  return (
    hasPercentChangeWording ||
    hasDifferenceWording ||
    hasBienDongPercentWording ||
    hasFormulaColumnLegend ||
    hasPercentValueColumn(table)
  );
}

// Bang co it nhat 1 COT (khong ke cot nhan) ma PHAN LON o co du lieu la 1 gia
// tri phan tram ("42,62%", "Tăng 100,56%", "-12%"). Xem comment ket o
// isCoverPageOrSummaryTable - tin hieu cau truc thay cho viec doi tu ngu ten
// cot. Doi hoi "phan lon" (khong phai "co 1 o") de 1 o rac/chu thich le
// khong du de loai nham ca 1 bang BCDKT/KQKD/LCTT that.
function hasPercentValueColumn(table: ParsedTable): boolean {
  const columnCount = Math.max(table.columns.length, ...table.rows.map((r) => r.length), 0);
  for (let col = 0; col < columnCount; col++) {
    if (col === table.labelIndex) continue;
    let filled = 0;
    let percent = 0;
    for (const row of table.rows) {
      const raw = String(row[col] ?? '').trim();
      if (raw === '' || raw === '-') continue;
      filled++;
      if (raw.includes('%')) percent++;
    }
    if (filled >= 2 && percent > filled / 2) return true;
  }
  return false;
}

// Dem so tu khoa dac trung cua tung bang xuat hien trong NHAN cac dong cua 1
// bang markdown da parse - gan bang do vao key co diem cao nhat, CHI khi diem
// do RO RANG vuot troi (khong hoa voi key khac) va > 0. Khong ep gan bua khi
// khong ro rang (tra ve null - bang bi bo qua, an toan hon la gan sai vao 1
// bang khong lien quan, vd bang phu "Co cau von dieu le" o trang bia).
// Bang "theo Nganh hang"/"theo bo phan" (segment/product breakdown, THUONG
// la thuyet minh/quan tri BO SUNG cua doanh nghiep, KHONG PHAI 1 trong 4 bang
// BCTC bat buoc) co dang CHUYEN VI so voi bang chinh: TEN CHI TIEU (vd
// "Doanh thu thuan"/"Gia von"/"Chi phi ban hang") nam o CHINH TEN COT thay vi
// o cot nhan/dong nhu bang that. Xac nhan qua MCF that (2026-07-22): bang
// "BÁO CÁO KẾT QUẢ KINH DOANH THEO NGÀNH HÀNG" (cot = chi tieu KQKD, dong =
// tung nganh hang/san pham) co 1 dong sub-header phu (nhom cot "Giá vốn" gom
// 3 cot con "Giá vốn hàng bán"/"CP Sx ko hạch toán vào Z"/"Cộng") KHONG duoc
// gop dung vao header (khong khop pattern rieng cua looksLikePeriodSubHeaderRow,
// chi thiet ke cho "Nam nay/Nam truoc") nen roi thanh 1 DONG DU LIEU voi nhan
// "Gia von hang ban" - tinh co khop dung marker 'GIA VON HANG BAN' cua
// incomeStatement, khien CA bang breakdown nay bi gan NHAM vao incomeStatement
// that (mostCommonColumns sau do chon NHAM cau truc cot cua bang breakdown lam
// "pho bien nhat", day toan bo 20 dong KQKD that ve gia tri null/lech cot).
// Nhan dien qua CHINH tin hieu gay loi (khong phai sua truc tiep dong sub-
// header - rui ro cao hon, anh huong CA he thong gop header dung chung cho
// moi bang): table.columns (KHONG PHAI rows) da chua >=2 tu khoa dac trung
// cua 1 loai bang - dieu nay KHONG BAO GIO xay ra o bang that (Chi tieu/Ma
// so/Thuyet minh/cac cot ky, khong bao gio dat TEN CHI TIEU lam TEN COT).
function isTransposedContentTable(table: ParsedTable): boolean {
  const columnText = table.columns.map((c) => normalizeLabelText(String(c ?? ''))).join(' | ');
  // Phai gop CA ANCHOR_MARKERS_BY_KEY (khong chi CONTENT_MARKERS_BY_KEY) -
  // xac nhan qua MCF that: cac ten cot cua bang breakdown ("Doanh thu
  // thuần"/"Giá vốn"/"Chi phí quản lý") khop dung cac NEO NGAN GON (['DOANH
  // THU THUAN']/['GIA VON']/['CHI PHI QUAN LY']), KHONG khop cac marker THUONG
  // day du hon (vd 'DOANH THU THUAN VE BAN HANG'/'CHI PHI QUAN LY DOANH
  // NGHIEP') - thieu neo se bo lot chinh truong hop gay loi.
  return (['balanceSheet', 'incomeStatement', 'cashFlow', 'offBalanceSheet'] as const).some((key) => {
    const markers = [...(ANCHOR_MARKERS_BY_KEY[key] ?? []), ...(CONTENT_MARKERS_BY_KEY.find((c) => c.key === key)?.markers ?? [])];
    return markers.reduce((count, marker) => count + (matchesContentMarker(columnText, marker) ? 1 : 0), 0) >= 2;
  });
}

function classifyTableByContent(table: ParsedTable): keyof FinancialStatements | null {
  if (isEquityChangesStatementTable(table)) return null;
  if (isCoverPageOrSummaryTable(table)) return null;
  if (isTransposedContentTable(table)) return null;
  // Dung labelIndex DA TINH SAN cua bang (parseAllTablesInRange, co xet noi
  // dong mau) - KHONG tinh lai chi qua ten cot o day: da gap that MBS Q2/2026
  // (2026-07-11), bang "Nợ phải trả"/"Vốn chủ sở hữu" co CA 2 cot dau deu
  // trong (khong ten) - tinh lai chi qua ten se fallback ve cot 0 (that ra la
  // cot STT "C."/"I."/"1.", KHONG phai nhan that), cham diem toan chuoi ngan
  // vo nghia, khong khop marker nao ca -> ca bang bi am tham loai bo hoan
  // toan (khong loi, khong canh bao).
  const labelIndex = table.labelIndex;
  const labelText = table.rows.map((row) => normalizeLabelText(String(row[labelIndex] ?? ''))).join(' | ');

  const countMatches = (markers: ContentMarker[] | undefined): number =>
    (markers ?? []).reduce((count, marker) => count + (matchesContentMarker(labelText, marker) ? 1 : 0), 0);

  // Diem = (so NEO khop) * ANCHOR_WEIGHT + (so marker khop). Neo (tu khoa doc
  // quyen 1 bang) ap dao marker map mo, nen 1 bang chua neo cua LCTT khong the
  // bi lat thanh BCDKT chi vi tinh co chua "tien va tuong duong tien" (xem
  // ANCHOR_MARKERS_BY_KEY). Marker map mo van gop 1 diem le - CHI dung phan
  // xu khi KHONG bang nao co neo (giu nguyen hanh vi tho cu cho truong hop do).
  const scores = CONTENT_MARKERS_BY_KEY.map(({ key, markers }) => ({
    key,
    score: countMatches(ANCHOR_MARKERS_BY_KEY[key]) * ANCHOR_WEIGHT + countMatches(markers),
  })).sort((a, b) => b.score - a.score);

  const [best, second] = scores;
  if (best.score === 0 || best.score === second.score) return null;
  return best.key;
}

// KQKD bao hiem (Mau B02/B02a-DNPNT, Thong tu 232/2012/TT-BTC) tach lam 2
// "Phan" RIENG, moi Phan co 1 tieu de ngan dat NGAY TRUOC bang cua no - "Phan
// I ... tong hop" (bang gon) va "Phan II ... chi tiet theo hoat dong" (bang
// day du hon, CHUA het so lieu cua Phan I nhung tach nho hon nua - vd "Doanh
// thu phi bao hiem"/"Chi boi thuong" CHI co o Phan II, khong co dong rieng o
// Phan I). Dung de uu tien lay Phan II khi xuat Excel 3 bang (yeu cau user
// 2026-07-11) - xem cho dung tai parseStatementsFromMarkdown. "PHAN I" khop
// NHAM ca vao "PHAN II" (la tien to cua no) nen phai loai truong hop do rieng.
type IncomeStatementPart = 'summary' | 'detail';
const INCOME_STATEMENT_PART_MARKERS: { part: IncomeStatementPart; test: (normalizedLine: string) => boolean }[] = [
  { part: 'detail', test: (l) => l.includes('PHAN II') && (l.includes('CHI TIET') || l.includes('THEO HOAT DONG')) },
  { part: 'summary', test: (l) => l.includes('PHAN I') && l.includes('TONG HOP') && !l.includes('PHAN II') },
];

// SUA 2026-07-15 (theo phan hoi nguoi dung, sau vu CTG doan LNST/dong "cuoi
// ky" LCTT bi mat vi ngat trang): thay vi tiep tuc doan tung cum tu BEN
// TRONG bang con (se luon co rui ro sai voi cong ty/mau bieu khac - "Loi ich
// cua co dong khong kiem soat" la thuat ngu CHUAN pho bien, khong phai chu
// hiem can dò), dung chinh TIEU DE THAT (dong "#", mau bieu BAT BUOC lap lai
// nguyen ten bang KEM "(Tiếp theo)" moi khi ngat trang - quy dinh chung,
// khong doi theo cong ty) lam tin hieu phan loai cho bang con ngay sau no -
// tin cay hon han vi khong phu thuoc bang con do viet chu gi ben trong.
// SUA 2026-07-18 (CTS that): truoc day CHI set pendingContinuationKey khi gap
// tieu de khop "(Tiếp theo)", KHONG BAO GIO clear no khi gap tieu de KHAC -
// neu 1 tieu de "(Tiếp theo)" (vd "BÁO CÁO KẾT QUẢ HOẠT ĐỘNG RIÊNG (tiếp
// theo)") lai dung ngay TRUOC 1 trang KHONG co bang that theo sau (vd trang
// chu ky nguoi lap/ke toan truong/nguoi dai dien - CTS lap lai tieu de KQKD
// "(tiếp theo)" o dau trang chu ky, khong con bang nao ca), pendingContinuationKey
// van CON SET khi vong lap toi duoc tieu de bao cao KHAC hoan toan (vd "BÁO
// CÁO LƯU CHUYỂN TIỀN TỆ...") va gan NHAM ca bang LCTT do vao incomeStatement.
// Tach rieng "tieu de GOC" (khong doi hoi "tiếp theo") de dung LAM TIN HIEU
// CLEAR: gap dung tieu de goc CUA 1 trong 3 mau bieu ma KHONG kem "tiếp theo"
// nghia la dang o 1 bang MOI/dau tien cua mau do (khong phai tiep noi bang
// truoc) - bat ke la CUNG mau hay mau KHAC, tin hieu "tiep noi" cu (neu co)
// da het hieu luc, phai clear. Neu tieu de KHONG khop mau bieu nao (vd ma so
// "B01a-CTCK", ten nguoi ky) thi GIU NGUYEN pendingContinuationKey - day la
// ly do KHONG the don gian "clear moi khi gap heading line", se pha vo truong
// hop hop le (tieu de that ngay sau lai co 1-2 dong ma-so/ten cong ty truoc
// khi toi bang that).
const STATEMENT_TITLE_BASE_MARKERS: { key: keyof FinancialStatements; test: (normalizedLine: string) => boolean }[] = [
  { key: 'balanceSheet', test: (l) => l.includes('BANG CAN DOI KE TOAN') || l.includes('BAO CAO TINH HINH TAI CHINH') },
  { key: 'incomeStatement', test: (l) => l.includes('KET QUA HOAT DONG') },
  { key: 'cashFlow', test: (l) => l.includes('LUU CHUYEN TIEN TE') },
];
// CTS that: tieu de LCTT thuc te dai hon 80 ky tu (MAX_HEADING_LINE_LENGTH)
// vi co gan them cau "cho ky ke toan ket thuc ngay..." - khong lot qua duoc
// looksLikeHeadingLine nen tin hieu CLEAR o tren khong bao gio kich hoat cho
// dung dong nay. Dung nguong RIENG, rong hon, CHI cho tin hieu title-base (an
// toan hon tang MAX_HEADING_LINE_LENGTH toan cuc - ham do con dung cho muc
// dich khac o noi khac trong file, xem dong su dung).
const MAX_STATEMENT_TITLE_LINE_LENGTH = 160;

interface ParsedTable extends StatementTable {
  incomeStatementPart?: IncomeStatementPart;
  // Bang con nay dung NGAY SAU 1 tieu de that dang "(Tiếp theo)" khop 1
  // trong 3 mau bieu tren - uu tien hon classifyTableByContent (xem
  // parseStatementsFromMarkdown) vi day la tin hieu CAU TRUC on dinh, khong
  // phu thuoc wording cua tung dong ben trong bang con.
  continuationKey?: keyof FinancialStatements;
  // Cot nhan/Ma so CUA RIENG bang con nay (co the khac vi tri/ten giua cac
  // bang con cua CUNG 1 bang chinh - xem comment o alignRowToColumns).
  labelIndex: number;
  maSoIndex: number;
  // SUA 2026-07-16 (phan hoi nguoi dung, xac nhan qua MIG that): pham vi
  // DONG THO ([startLineIndex, endLineIndex)) bang nay chiem trong markdown
  // goc - dung de gan CUNG cashFlow cho bang chua dung DONG da duoc
  // findCashFlowEndingIndex xac dinh CHAC CHAN la dong ket thuc LCTT (xem
  // parseStatementsFromMarkdown) - uu tien hon ca continuationKey lan diem
  // noi dung, vi day la SUY LUAN TRUC TIEP tu chinh tin hieu da dung de tinh
  // diem cat, khong phai do lai tu dau bang 1 bo marker khac (co the hoa diem).
  startLineIndex: number;
  endLineIndex: number;
}

// Dong "danh so cot" cua mau bieu BCTC chuan (B01-DN/B02-DN/B03-DN deu co):
// ngay duoi dong tieu de la 1 dong chi gom "(1) | (2) | (3) | ..." de doi
// chieu voi cot "Ma so" trong cong thuc. KHONG PHAI du lieu - truoc day no
// chay thang vao rawRows, parseNumericCell doc "(1)" theo quy uoc ke toan
// "dau ngoac = so am" va de lai 1 dong rac [-1, -2, -3...] nam LAN giua du
// lieu that (xac nhan qua SZB Q3/2026: ca 3 bang deu co 1 dong nhu vay).
// Rat kho gay sai so lon nhung la rac that, lam nhieu cac buoc kiem tra
// cheo/tong nhom phia sau va hien ra ca trong Excel xuat.
//
// Dieu kien RAT HEP de khong bao gio cham vao dong du lieu that: moi o khong
// rong deu dung dang "(n)" voi n toi da 2 chu so, co it nhat 3 o nhu vay, va
// cac n tang DUNG 1 don vi mot. Mot dong gia tri that khong the thoa ca 3.
function isColumnNumberLegendRow(cells: string[]): boolean {
  const filled = cells.map((c) => c.trim()).filter((c) => c !== '');
  if (filled.length < 3) return false;
  if (!filled.every((c) => /^\(\d{1,2}\)$/.test(c))) return false;
  const numbers = filled.map((c) => Number(c.slice(1, -1)));
  return numbers.every((n, idx) => idx === 0 || n === numbers[idx - 1] + 1);
}

// Tim TAT CA bang markdown ("header" + dong phan cach "---" + cac dong du
// lieu) trong 1 pham vi dong cho truoc.
function parseAllTablesInRange(lines: string[]): ParsedTable[] {
  const tables: ParsedTable[] = [];
  let currentIncomeStatementPart: IncomeStatementPart | undefined;
  // Chi ap dung cho bang NGAY SAU tieu de "(Tiếp theo)" - reset ve undefined
  // ngay sau khi gan cho 1 bang (khac currentIncomeStatementPart, ton tai
  // xuyen suot nhieu bang: tieu de "(Tiếp theo)" chi mo ta CHINH bang di
  // ngay sau no, khong phai moi bang con lai cua tai lieu).
  let pendingContinuationKey: (keyof FinancialStatements) | undefined;
  let i = 0;
  while (i < lines.length) {
    const headerCells = splitMarkdownRow(lines[i]);
    if (!headerCells) {
      if (looksLikeHeadingLine(lines[i])) {
        const normalized = normalizeLabelText(lines[i]);
        const marker = INCOME_STATEMENT_PART_MARKERS.find((m) => m.test(normalized));
        if (marker) currentIncomeStatementPart = marker.part;
      }
      // Xem comment o STATEMENT_TITLE_BASE_MARKERS: tieu de goc CO "tiep
      // theo" -> SET (hanh vi cu); tieu de goc KHONG co "tiep theo" -> CLEAR
      // (tin hieu tiep noi cu, neu co, da het hieu luc); khong khop tieu de
      // goc nao -> GIU NGUYEN (ma-so/ten cong ty/chu ky khong lam thay doi
      // trang thai dang cho). Dung nguong dai rieng (MAX_STATEMENT_TITLE_LINE_LENGTH),
      // KHONG dung looksLikeHeadingLine/MAX_HEADING_LINE_LENGTH o tren - xem
      // comment o do.
      const trimmedLine = lines[i].trim();
      if (trimmedLine.length > 0 && trimmedLine.length <= MAX_STATEMENT_TITLE_LINE_LENGTH && !trimmedLine.startsWith('|')) {
        const normalized = normalizeLabelText(lines[i]);
        const titleBase = STATEMENT_TITLE_BASE_MARKERS.find((m) => m.test(normalized));
        if (titleBase) pendingContinuationKey = normalized.includes('TIEP THEO') ? titleBase.key : undefined;
      }
      i++;
      continue;
    }
    const nextCells = i + 1 < lines.length ? splitMarkdownRow(lines[i + 1]) : null;
    if (!nextCells || !isSeparatorRow(nextCells)) {
      i++;
      continue;
    }
    // SUA 2026-07-16 (FTS that): 1 dong DU LIEU THAT (vd "2. Chênh lệch đánh
    // giá... | 412 | ...") tinh co bi 1 dong phan cach "---" gia (Mistral OCR
    // tu chen sau khi 1 con dau/watermark bi doc thanh rac lam gian doan bang
    // dang doc, xem vong lap ben duoi) theo ngay sau no - khop dung dieu kien
    // "header + separator" o tren, bi hieu NHAM la tieu de 1 bang MOI, lam
    // toan bo cac cot cua no (bao gom ca CHINH dong du lieu nay) bi dung lam
    // TEN COT thay vi noi dung, hong het ca bang. Mot dong tieu de THAT (ten
    // cot) khong bao gio chua 1 o la ma so TRAN (vd "412" - dung 2-4 chu so,
    // khop MA_SO_PATTERN) - day CHI co the la du lieu.
    //
    // SUA TIEP 2026-07-16 (MCH that): truoc day khi phat hien truong hop nay
    // chi bo qua (i++), gay MAT TRANG ca bang (vd doan "hoat dong tai chinh"
    // + chuoi ket thuc LCTT 50->60->70 cua MCH - markdown goc THIEU HAN dong
    // tieu de that, nhay thang vao du lieu, dau phan cach "---" nam SAU dong
    // du lieu dau tien thay vi sau tieu de - cau truc bang van CO THAT, chi
    // thieu ten cot). Thay vi bo qua, KHOI PHUC: dung CHINH dong bi tu choi
    // nay lam DONG DU LIEU DAU TIEN (khong phai tieu de), header dung placeholder
    // rong (cung do dai) - cac ham doc noi dung (findLabelColumnIndex,
    // classifyTableByContent...) van hoat dong dung vi CHI dua vao NOI DUNG
    // dong, khong dua vao ten cot that.
    const headerLooksLikeData = headerCells.some((c) => MA_SO_PATTERN.test(c.trim()));

    // KQKD Quy thuong co header 2 DONG: dong 1 la nhom ky ("Quy nay"/"Luy ke
    // tu dau nam...", header markdown THAT SU), dong 2 la "Nam nay VND"/"Nam
    // truoc VND" duoi tung nhom - nhung Mistral xuat 2 dong nay THANH 2 dong
    // markdown RIENG (dong 2 bi coi la DONG DU LIEU DAU TIEN, khong phai
    // header) thay vi gop lai. Neu khong gop, headerCells CHI co "Quy
    // nay"/"Luy ke..." ma KHONG BIET cot nao la nam nay/nam truoc trong tung
    // nhom - trong khi THU TU 2 nhom Nam nay/Nam truoc trong MOI cot GIA TRI
    // (Quy nay/Luy ke) co the KHAC NHAU giua cac cong ty (da xac nhan user
    // 2026-07-11: co cty in Quy nay->Cung ky->Luy ke nay->Luy ke truoc, co
    // cty lai in Quy nay->Luy ke nay->Cung ky->Luy ke truoc) - buoc PHAI biet
    // ca 2 tin hieu (nhom ky TU header dong 1, nam nay/truoc TU header dong
    // 2) gop lai moi xac dinh dung cot bat ke thu tu, xem
    // incomeStatementPeriodColumns (lib/analysis.ts). Nhan dien dong 2:
    // KHONG co nhan (o dau trong) VA MOI o con lai (neu co) deu CHI chua
    // "Nam nay"/"Nam truoc" (khong phai so lieu/nhan chi tieu that). Bo qua
    // toan bo buoc gop nay khi headerLooksLikeData (khong co tieu de that de gop).
    let effectiveHeaderCells = headerLooksLikeData ? headerCells.map(() => '') : headerCells;
    const peekCells = i + 2 < lines.length ? splitMarkdownRow(lines[i + 2]) : null;
    let headerRowCount = 2;
    if (!headerLooksLikeData && peekCells && (looksLikePeriodSubHeaderRow(peekCells) || looksLikePeriodDescriptionRow(peekCells))) {
      // "Quy nay"/"Luy ke..." o dong 1 THUONG chi ghi 1 lan o O DAU TIEN cua
      // nhom (o thu 2 tro di cua CUNG nhom de trong - markdown the hien 1 o
      // gop truc quan bang nhieu o rong lien tiep) - dien tiep (forward-fill)
      // TU o co chu GAN NHAT sang cac o trong ngay sau, CHI trong pham vi
      // dong nay (truoc khi gop voi dong 2), de "Quy nay"/"Luy ke..." lan
      // toi CA 2 cot con (Nam nay/Nam truoc) cua nhom do thay vi chi 1 cot.
      //
      // SUA 2026-10-26 (POS that): CHI dien vao o trong NAO co o cung cot o
      // dong 2 KHONG rong - tuc chi cac cot THAT SU thuoc 1 nhom ky. Truoc day
      // dien vo dieu kien: voi header "CHI TIEU | (trong) | (trong) | Quy III
      // | ..." cua POS, "CHI TIEU" bi dan sang DUNG 2 cot ma so/thuyet minh,
      // bien chung thanh cot co ten -> het bi coi la cot metadata va duoc tinh
      // nham vao valueColumnIndexes (cong ca ma so vao cac phep kiem tra tong).
      // Cung quy tac ma nhanh looksLikeSplitHeaderRow duoi day da phai tranh.
      // 2 dong header KHONG phai luc nao cung cung so o: POS Q2/2026 co dong 1
      // dai 5 o ("CHI TIEU |  |  | Quy II | Don vi tinh: VND") con dong 2 chi 4
      // o - Mistral bo han cac o trong dan dau thay vi giu cho. Gop theo chi so
      // tho se dich CA 4 ten ky sang trai 1 cot, gan ten ky NAM TRUOC cho dung
      // cot so lieu nam NAY (dao nguoc hien tai/ky truoc o
      // incomeStatementPeriodColumns). Canh PHAI dong ngan hon - cac cot gia
      // tri luon nam cuoi bang, dung quy uoc trailing-align da dung o
      // realignRowByContent/alignRowToColumns.
      // Nhom ky phu NHIEU cot con (ACG that) - xu ly rieng truoc, vi o day 2
      // dong header khong cung he cot nen gop theo chi so la sai han.
      const spannedHeaderCells = expandPeriodGroupHeader(headerCells, peekCells);
      const headerWidth = Math.max(headerCells.length, peekCells.length);
      const padLeading = (cells: string[]) => [...new Array(headerWidth - cells.length).fill(''), ...cells];
      const paddedHeaderCells = padLeading(headerCells);
      const paddedPeekCells = padLeading(peekCells);
      let lastGroupLabel = '';
      const filledHeaderCells = paddedHeaderCells.map((c, idx) => {
        if (c.trim() !== '') {
          lastGroupLabel = c;
          return c;
        }
        // O dong 2 da TU neu tron ven pham vi ky ("Tu 01/07/2026 den
        // 30/09/2026") thi nhan nhom o dong 1 khong them thong tin gi, con dan
        // sang thi dan SAI: nhom "Quy III" cua POS chi phu 2 cot dau, nhung o
        // trong keo dai het ca 2 cot luy ke, forward-fill se gan "Quy III" cho
        // CA cot luy ke. Chi dien khi dong 2 ghi ky chua tron (vd "Nam 2026"
        // cua LSG - can "Quy III"/"Luy ke..." moi biet la quy hay luy ke).
        if (cellHasFullDateRange(paddedPeekCells[idx] ?? '')) return '';
        return (paddedPeekCells[idx] ?? '').trim() !== '' ? lastGroupLabel : '';
      });
      effectiveHeaderCells =
        spannedHeaderCells ??
        filledHeaderCells.map((c, idx) =>
          // "Don vi tinh: VND" la chu thich cua CA bang, khong phai ten cot - no
          // hay dung o o cuoi cung cua dong 1 va se dinh vao ten cot gia tri
          // cuoi neu gop nguyen (POS that).
          [normalizeLabelText(c).includes('DON VI TINH') ? '' : c, paddedPeekCells[idx] ?? '']
            .filter((s) => s.trim() !== '')
            .join(' ')
            .trim()
        );
      headerRowCount = 3;
    } else if (!headerLooksLikeData && peekCells && looksLikeSplitHeaderRow(headerCells, peekCells)) {
      // Gop y het nhanh tren nhung KHONG forward-fill dong 1: o day o trong
      // cua dong 1 thuong nam NGAY TRUOC cot ma so (vd "Chi tieu | (trong) |
      // Thuyet minh | So du | (trong)" cua DNC), forward-fill se dan ten
      // "Chi tieu" vao dung cot ma so va lam findLabelColumnIndex chon nham
      // cot ma so lam cot nhan.
      effectiveHeaderCells = headerCells.map((c, idx) =>
        [c, peekCells[idx] ?? ''].filter((s) => s.trim() !== '').join(' ').trim()
      );
      headerRowCount = 3;
    }

    const rawRows: string[][] = headerLooksLikeData ? [headerCells] : [];
    let j = i + headerRowCount;
    let skipRun = 0;
    while (j < lines.length) {
      // Mistral noi cac trang bang "\n\n" - 1 dong trong ngan giua 2 trang
      // KHONG co nghia la bang da het (da gap that voi TIX: 1 dong trong duy
      // nhat o ranh gioi trang khien bang bi cat som, roi dong ngay sau do -
      // vo tinh co dau "---" theo sau - bi hieu nham thanh header cua 1 bang
      // MOI, lam mat han dong do khoi du lieu that). Cho phep "di xuyen" qua
      // toi da 2 dong trong/rac lien tiep truoc khi ket luan bang da het.
      //
      // Rac o day KHONG CHI la dong trong - da gap that voi IDV (2026-07-08,
      // OCR probe that qua Mistral): dong footer so trang don doc (vd "Trang
      // 4") chen GIUA 2 trang, KHONG di kem dong trong nao ca, tung lam gian
      // doan ngay lap tuc (truoc day chi "!rowCells" la break thang, khong co
      // khoan dung nao) - roi dong DU LIEU that ngay sau do (vd "19. Loi
      // nhuan sau thue...") vo tinh duoc theo sau boi 1 dong phan cach "---"
      // (Mistral tu chen phan cach nay o MOI trang moi, coi dong dau tien cua
      // trang la "tieu de"), bi hieu nham thanh HEADER cua 1 bang hoan toan
      // moi - lam mat trang ca dong do lan cac dong theo sau (khong con tu
      // khoa dac trung nao de classifyTableByContent nhan dung bang). Gop
      // chung dong trong VA dong rac (khong parse duoc thanh hang bang) vao 1
      // bo dem, cho phep toi da 2 dong loai nay truoc khi ket luan bang het that.
      //
      // NANG NGUONG 3 -> 12 (2026-07-16, FTS that): con dau/watermark cong ty
      // (anh de len giua bang) co the bi Mistral OCR thanh CA CHUC dong ky tu
      // vun vat lien tiep (vd "01-"/"ỒNG"/"Ồ PH"/"NG"/"FP"/"Ồ T" - 10 dong rac
      // giua 2 dong du lieu that "1.5. Cổ phiếu quỹ" ma 411.5 va "2. Chênh
      // lệch đánh giá..." ma 412) - vuot xa nguong 3 dong cu, khien bang bi
      // cat NGANG giua chung, mat han phan con lai (Loi nhuan chua phan phoi,
      // Tong cong nguon von...). Van GIU CO GIOI HAN (khong bo han) - tranh
      // nuot nham 1 doan van ban/thuyet minh THAT SU dai giua 2 bang khac
      // nhau thanh 1 bang duy nhat; ket hop voi guard "tu choi dong DU LIEU
      // gia lam header" o vong ngoai (xem MA_SO_PATTERN o tren) de dong dau
      // tien sau doan rac van duoc nhan dung la tiep tuc CHINH bang nay, khong
      // bi tach thanh bang moi.
      if (lines[j].trim() === '') {
        skipRun++;
        if (skipRun > 12) break;
        j++;
        continue;
      }
      // Tieu de muc THAT (vd "# **CÁC CHỈ TIÊU NGOÀI BÁO CÁO...**", luon bat
      // dau bang "#" trong markdown Mistral tra ve - da xac nhan qua moi tieu
      // de muc that trong tai lieu) la ranh gioi CHAC CHAN, khac han rac
      // watermark (khong bao gio bat dau bang "#") - dung NGAY, khong tinh
      // vao nguong 12 dong o tren, tranh nuot nham CA 1 bang khac (vd bang
      // ngoai BCTC ngay sau BCDKT) vao chinh bang dang doc do nguong da nang.
      if (lines[j].trim().startsWith('#')) break;
      const rowCells = splitMarkdownRow(lines[j]);
      if (!rowCells) {
        skipRun++;
        if (skipRun > 12) break;
        j++;
        continue;
      }
      skipRun = 0;
      if (isSeparatorRow(rowCells)) {
        j++; // dong phan cach GIA chen giua bang (ngat trang) - bo qua, khong phai du lieu that
        continue;
      }
      if (isColumnNumberLegendRow(rowCells)) {
        j++; // dong danh so cot "(1) (2) (3)..." - xem isColumnNumberLegendRow
        continue;
      }
      // Header LAP LAI o dau trang moi: khi bang keo dai qua nhieu trang,
      // dong tieu de phu ("Tu 01/07/2026 den 30/09/2026 | ...") duoc in lai o
      // moi trang va bi Mistral giu nguyen giua long bang. Day KHONG phai du
      // lieu (xem looksLikePeriodDescriptionRow: khong o nao la so) - truoc
      // day no chui vao rawRows roi bi realignRowByContent doi thanh 1 dong co
      // "nhan" la chuoi ngay thang, nam chen giua cac chi tieu that (POS Q3).
      if (looksLikePeriodDescriptionRow(rowCells)) {
        j++;
        continue;
      }
      // MOI 2026-10-30 (ACG Q3/2026 that): phan TIEP cua bang o trang sau co
      // the co SO COT KHAC phan dau - KQKD cua ACG in cot "Thuyết minh" o
      // trang 6 (dong du lieu 7 o) nhung bo trong han cot do o trang 5 (6 o),
      // va Mistral luoc cot trong di. Truoc day ca phan 2 bi nuot vao bang cua
      // phan 1 roi canh theo he cot 6 cot: ma so bi day vao dung cot gia tri
      // dau ("ky nay" cua LNST doc ra 60 - chinh la MA SO), cot 9 thang nam
      // truoc roi han ra ngoai. Cat bang tai dong header lap lai de phan 2
      // thanh 1 bang RIENG voi he cot cua no, roi 2 bang duoc gop lai dung o
      // buoc sau (mostCommonColumns + alignRowToColumns theo labelIndex/
      // maSoIndex rieng cua tung bang).
      //
      // CHI cat khi header lap lai RONG HON bang dang doc (ACG: 7 o so voi 6)
      // - dau hieu trang sau co THEM cot ma trang truoc bo trong. Header lap
      // lai CUNG so cot (pho bien, da xu ly o looksLikePeriodDescriptionRow
      // tren) hoac HEP HON (header ngat trang chi lap lai phan cot gia tri -
      // da co co che bu cot rong o DAU, xem VCB Q1/2026 ben duoi) giu nguyen
      // hanh vi cu, khong tach bang: tach ra la 1 bang moi vai dong, co the
      // khong con du dac trung de classifyTableByContent nhan dung bang nao,
      // roi mat han (da thay that voi SHS Q3/2026 khi dieu kien con la "khac
      // so o": KQKD tu 72 dong con 54).
      if (rowCells.length > effectiveHeaderCells.length && looksLikeRepeatedHeaderRow(rowCells)) break;
      rawRows.push(rowCells);
      j++;
    }
    // Header bi NGAT TRANG giua bang co the CHI lap lai cac cot GIA TRI o
    // cuoi (bo sot han cot STT/nhan o dau) - da gap that VCB Q1/2026
    // (2026-07-12): bang "Cac chi tieu ngoai BCTC" cua Ngan hang nam LIEN
    // TIEP sau BCDKT, dong header lap lai giua trang chi con "| Thuyet minh |
    // 31/3/2026 | 31/12/2025 |" (3 cot) trong khi MOI dong du lieu van du 5 o
    // (STT/Nhan/Thuyet minh/2 cot gia tri) - realignRowByContent (thiet ke cho
    // lech 1 cot don le) khong du cho lech DEN 2 cot he thong nhu the nay, dem
    // GOP NHAM 1 trong 2 cot gia tri that vao vi tri Thuyet minh, day cot gia
    // tri con lai (dau ky) ra NGOAI PHAM VI header, bi ROI MAT hoan toan - sai
    // ca 2 cot gia tri (khong phai null, la SO SAI trong nhu dung). Neu da so
    // dong du lieu (qua nua) DEU dai hon header 1 luong CO DINH, suy ra header
    // that su phai rong hon - bu them cot RONG o DAU (STT/nhan luon o dau, gia
    // tri luon o cuoi - xem quy uoc trailing-align o alignRowToColumns duoi).
    if (rawRows.length > 0) {
      const rowLengthCounts = new Map<number, number>();
      for (const row of rawRows) rowLengthCounts.set(row.length, (rowLengthCounts.get(row.length) ?? 0) + 1);
      let dominantLength = effectiveHeaderCells.length;
      let dominantCount = 0;
      for (const [len, count] of rowLengthCounts) {
        if (count > dominantCount) {
          dominantCount = count;
          dominantLength = len;
        }
      }
      if (dominantLength > effectiveHeaderCells.length && dominantCount > rawRows.length / 2) {
        const missing = dominantLength - effectiveHeaderCells.length;
        effectiveHeaderCells = [...new Array(missing).fill(''), ...effectiveHeaderCells];
      }
    }
    // Tinh labelIdx SAU KHI da doc het dong tho cua bang (khong con truoc do
    // nua) - can du lieu mau de content-scoring hoat dong khi header khong dat
    // ten cot nhan ro rang (xem findLabelColumnIndex, statement-shared.ts).
    const labelIdx = findLabelColumnIndex(effectiveHeaderCells, rawRows);
    const namedMaSoIdx = effectiveHeaderCells.findIndex((c) => normalizeLabelText(c).includes('MA SO'));
    // "Ma so" trung vi tri voi nhan (labelIdx) nghia la header nay THIEU 1 cot
    // (nhan chua tung duoc dat ten rieng, header gan nham ten "Ma so" vao dung
    // vi tri du lieu that la nhan) - da gap that MBS Q2/2026 (2026-07-11): 1
    // trang KQKD OCR ra header 7 cot thay vi 8 nhu cac trang con lai cung
    // bang, thieu dung 1 cot "trong" giua STT va "Ma so". KHONG the tin ten
    // cot "Ma so" luc nay (thuc te dang tro vao dung vi tri nhan, se de
    // realignRowByContent() ghi de "Ma so" LEN TREN nhan, xoa mat nhan that -
    // da xac nhan qua debug that). Suy ra vi tri "Ma so" THAT SU = ngay SAU
    // nhan (quy uoc quan sat duoc o MOI bang da doi chieu: ma so luon nam sat
    // canh nhan, khong bao gio cach xa).
    // SUA 2026-10-26 (POS Q3/2026 that): header KQKD cua POS KHONG dat ten
    // cot nao la "Ma so" (OCR tra ve 2 o rong giua "CHI TIEU" va cac cot gia
    // tri), nen namedMaSoIdx = -1 va realignRowByContent khong biet cot nao la
    // ma so. Khi trang 2 cua bang (thieu han cot Thuyet minh, 6 o thay vi 7)
    // duoc canh lai, ma so bi don vao cot THUYET MINH, con cot Ma so bo trong
    // - trong cung 1 bang, ma so nam o 2 cot khac nhau tuy dong.
    // Suy ra theo NOI DUNG (khong phai theo vi tri suong): cot ngay sau nhan,
    // va chi khi DA SO cac dong day du o deu ghi o do 1 ma so ngan.
    const maSoIdx =
      namedMaSoIdx === labelIdx
        ? labelIdx + 1
        : namedMaSoIdx === -1
          ? inferMaSoColumnIndex(rawRows, effectiveHeaderCells.length, labelIdx)
          : namedMaSoIdx;
    // Cot "Ma so" cung KHONG duoc parseNumericCell (giu nguyen la chuoi, giong
    // cot nhan) - da gap that (2026-07-11): ma so con (vd "212.1"/"01.1", co
    // dau cham) bi parseNumericCell noi lien thanh 1 SO SAI (vd "2121"/"11" -
    // xoa mat dau cham), vua hien SAI trong Excel xuat ra vua lam mat tin hieu
    // "co dau cham = muc con, da gop vao dong cha" can cho
    // findUnreliableIncomeStatementCells (statement-shared.ts) phan biet dong
    // CHI TIET CAP 1 (can cong) voi muc con long ben trong 1 chi tieu khac
    // (khong duoc cong lai, tranh dem 2 lan).
    // Sua loi LECH NHAN/SO LIEU CA BANG truoc khi sua lech o trong tung dong
    // - 2 loi khac han nhau, xem comment o repairLabelValueRowShift.
    const repairedRows = repairLabelValueRowShift(rawRows, effectiveHeaderCells.length, labelIdx, maSoIdx);
    const rows = repairedRows.map((rowCells) => {
      const realigned = realignRowByContent(rowCells, effectiveHeaderCells, labelIdx, maSoIdx);
      return realigned.map((cell, idx) => (idx === labelIdx || idx === maSoIdx || cell === null ? cell : parseNumericCell(cell)));
    });
    tables.push({
      columns: effectiveHeaderCells,
      rows,
      incomeStatementPart: currentIncomeStatementPart,
      continuationKey: pendingContinuationKey,
      labelIndex: labelIdx,
      maSoIndex: maSoIdx,
      startLineIndex: i,
      endLineIndex: j,
    });
    pendingContinuationKey = undefined; // chi ap dung cho DUNG bang vua tao, khong lan sang bang tiep theo
    i = j;
  }
  return tables;
}

// SUA 2026-07-18 (theo yeu cau nguoi dung, xac nhan qua BSL that): Mistral OCR
// DOI KHI tra 1 bang KHONG PHAI markdown "| ... |" chuan, ma la 1 KHOI JSON
// mo ta anh (dang "[{"box_2d": [...], "label": "table", "caption": "<table>
// ...</table>"}]") - xac nhan qua OCR LAI RIENG 1 trang (BSL, trang 7, LCTT
// "hoat dong tai chinh") CHO KET QUA GIONG HET, chung to day KHONG PHAI do
// ngu canh cac trang xung quanh ma la Mistral nhat quan xu ly bang nay theo
// kieu do (co the do cau truc bang goc trong PDF bat thuong - 4 cot header
// nhung 2 cot trung ten "30/6/2025"). DU LIEU (bang HTML nhung trong "caption")
// van con nguyen, chi khac dinh dang - chuyen doi THANH bang markdown "| ... |"
// TUONG DUONG TRUOC KHI vao pipeline parse chinh, tai dung 100% logic parse/
// phan loai/neo da kiem chung thay vi tao 1 duong xu ly song song rieng.
//
// LUU Y QUAN TRONG: khoi JSON nay co the bi Mistral CAT CUT GIUA CHUNG (xac
// nhan qua BSL - dung ngay giua 1 the <b>, thieu han dong cuoi cung "Tien cuoi
// ky"). Regex CHI trich CAC DONG <tr>...</tr> HOAN CHINH (doi hoi ca the dong
// "</tr>") - dong bi cat cut se KHONG khop, tu dong bi bo qua AN TOAN (mat 1
// phan du lieu that bi Mistral cat, khong phai loi tach dong sai).
//
// BAT BUOC dau nhay dong "\"" NGAY SAU capture group (2026-07-23, bug that
// NGHIEM TRONG NSH Q2/2026): truoc day pattern KHONG doi hoi dau dong dong
// chuoi JSON, chi dua vao capture group tu dung LAI khi gap dau nhay bat ky
// (thuong la dau nhay MO cua 1 khoi JSON-caption KHAC ngay sau do, hoac dau
// nhay THAT cua chinh no). Neu tai lieu CHI CO DUY NHAT 1 khoi JSON-caption
// (khong co khoi thu 2 nao de "vo tinh" cung cap dau nhay chan) VA Mistral
// KHONG BAO GIO dong chuoi "caption" bang dau nhay that (OCR hong/cat cut
// kieu khac BSL - khong phai cat giua <tr>, ma la KHONG BAO GIO dong chuoi),
// capture group (?:[^"\\]|\\.)*  se AN TOAN "chay het" TOAN BO PHAN CON LAI
// cua ca tai lieu (KQKD/LCTT/Thuyet minh...) den tan cuoi file, roi .replace()
// XOA SACH toan bo doan do (thay bang vai dong bang nho trich duoc), lam MAT
// TRANG hoan toan KQKD+LCTT that su (xac nhan that NSH: 49677 => 5092 ky tu
// sau convert, IS/CF ve 0 dong dù markdown OCR goc co day du du lieu). Yeu
// cau BAT BUOC dau nhay dong that (them "\"" cuoi pattern) dam bao: neu
// KHONG tim thay dau nhay dong nao truoc EOF, ca regex KHONG KHOP GI CA (giu
// nguyen 100% van ban goc, dung nguyen tac "khong trich duoc thi giu nguyen"
// da co san o duoi) thay vi am tham "khop qua" den EOF.
const JSON_CAPTION_TABLE_START = /\[\{"box_2d":\s*\[[^\]]*\],\s*"label":\s*"table",\s*"caption":\s*"((?:[^"\\]|\\.)*)"/g;

function unescapeJsonCaptionString(s: string): string {
  return s.replace(/\\"/g, '"').replace(/\\\//g, '/').replace(/\\n/g, '\n').replace(/\\\\/g, '\\');
}

function stripHtmlToPlainCell(cellHtml: string): string {
  return cellHtml
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?b>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlTableToRows(html: string): string[][] {
  const rows: string[][] = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let trMatch: RegExpExecArray | null;
  while ((trMatch = trRe.exec(html)) !== null) {
    const cells: string[] = [];
    const cellRe = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(trMatch[1])) !== null) cells.push(stripHtmlToPlainCell(cellMatch[1]));
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

// SUA 2026-07-18 (theo phan hoi nguoi dung, xac nhan qua BSL that): khi tao
// khoi JSON-caption, Mistral DOI KHI TU NHAN DOI 1 cot header (vd "Quý 2 kết
// thúc ngày 30/6/2025 VND" xuat hien LIEN TIEP 2 LAN) trong khi PHAN CON LAI
// cua tai lieu (cac muc LCTT khac cung bang - "hoat dong kinh doanh"/"dau tu")
// CHI co 2 cot gia tri that (Quy 2 nam nay, Quy 2 nam truoc) - nguoi dung xac
// nhan qua doi chieu PDF goc truc tiep. DA CHUNG MINH BANG SO HOC (khop dung
// tong "Luu chuyen tien thuan tu hoat dong tai chinh" da biet, ca 2 cot 2026
// VA 2025) rang trong MOI cap header GIONG HET nhau LIEN TIEP, cot GIU LAI
// DUNG la cot SAU CUNG trong cap (cot truoc do la "ao", lap lai nham) - ap
// dung cho TAT CA cac dong (header va du lieu), dua tren TIN HIEU CAU TRUC
// (header trung chu lien tiep), khong phai suy doan rieng cho tung dong.
function dropDuplicateAdjacentHeaderColumns(rows: string[][]): string[][] {
  if (rows.length === 0) return rows;
  const header = rows[0];
  const keepIndexes: number[] = [];
  for (let i = 0; i < header.length; i++) {
    const isDuplicateOfNext = i + 1 < header.length && header[i].trim() !== '' && header[i].trim() === header[i + 1].trim();
    if (isDuplicateOfNext) continue; // bo cot nay - giu cot SAU (i+1) o buoc lap ke tiep
    keepIndexes.push(i);
  }
  if (keepIndexes.length === header.length) return rows;
  return rows.map((row) => keepIndexes.map((idx) => row[idx] ?? ''));
}

// Chuyen 1 khoi JSON-caption-bang THANH bang markdown "| ... |" tuong duong
// (dong dau tu <thead> lam header, chen dong phan cach, cac dong con lai lam
// du lieu - dung quy uoc "dong dau la header" xac nhan qua cau truc BSL that:
// <thead><tr><th>...</th></tr></thead><tr><td>...). Neu khong trich duoc dong
// nao (khong khop regex/khong co du lieu) - GIU NGUYEN van ban goc, khong lam
// mat du lieu.
// ===== Ghep lai 1 bang bi OCR tach doc thanh "khoi nhan" + "khoi so" =====
// Bug that DPG Q3/2026 (nguoi dung bao "DPG dang loi", 2026-11-09): trong ban
// PDF goc, KHOI NHAN (STT + ten chi tieu + ban dich tieng Anh) va KHOI SO (Ma
// so + Thuyet minh + 4 cot gia tri) cua bang KQKD nam cach nhau 1 khoang
// trang rong, nen Mistral xuat ra HAI bang markdown RIENG: bang 1 chi co nhan
// (khong 1 con so nao), bang 2 ngay sau chi co so (khong 1 nhan nao). Hau qua:
// bang so khong khop marker noi dung nao (khong co nhan de cham diem) nen
// dong tieu de cua no bi nuot lam 1 DONG DU LIEU cua bang nhan, keo ca khoi
// so vao chung 1 bang 48 dong lon xon - MOI chi tieu KQKD cua DPG doc ra 0 va
// KHONG co canh bao nao, vi bang incomeStatement van "co dong".
//
// Hai khoi do la MOT bang: ghep NGANG lai theo dung thu tu dong (dong thu i
// cua khoi nhan ung voi dong thu i cua khoi so - day la cach trinh bay cua
// chinh ban in, KHONG suy doan tu STT/ma so, xem
// feedback_no_numbering_classification). Lam o muc DONG MARKDOWN (truoc
// parseAllTablesInRange) chu khong ghep 2 ParsedTable da parse: khoi so khi
// parse rieng da bi can lech (parser gia dinh co cot nhan trong khi no khong
// co, day ma so vao cot gia tri va lam roi mat 2 cot cuoi) - ghep tu ban THO
// cho ra 1 bang binh thuong, roi moi di qua dung duong doc du lieu chung.
//
// CHOT CHAN (phai dung HET, de khong bao gio ghep 2 bang that su khac nhau):
//  - 2 khoi bang DUNG LIEN TIEP, khoi so nam SAU khoi nhan va cach khong qua
//    MAX_SPLIT_BLOCK_LINE_GAP dong (cung 1 vi tri tren trang, khong phai 2
//    muc khac nhau cua tai lieu).
//  - Khoi nhan: KHONG o nao la so tien, VA co 1 cot nhan that (qua nua cac
//    dong co van ban).
//  - Khoi so: CO so tien, VA KHONG cot nao la cot chu.
//  - SO DONG KHOP TUYET DOI (sau khi tru dong tieu de cua khoi so). Lech 1
//    dong la BO ghep hoan toan: ghep lech se gan nhan SAI cho moi con so, ra
//    ket qua "nhin hop ly ma sai het" - loai nham lan te nhat co the (xem
//    feedback_corpus_regression_needs_baseline).
// Da quet toan bo kho markdown (scripts/_debug-split-label-value-scan-2026-11-09.ts):
// 11 cap bang co dang "nhan roi so", chi DPG Q3/2026 that su mat du lieu vi
// no (cac cap khac khong khop so dong nen khong bi ghep).
const MAX_SPLIT_BLOCK_LINE_GAP = 25;
const MIN_SPLIT_BLOCK_ROWS = 5;
const LABEL_TEXT_PATTERN = /[a-zA-ZÀ-ỹ]{3,}/;
// So tien trong van ban THO: >= 2 nhom phan cach hang nghin (tuc >= 7 chu
// so). Du rong de khong nham voi STT/ma so/so thuyet minh (toi da 4 chu so),
// va van dung cho bao cao trinh bay theo trieu dong (ngan hang/CTCK) vi cac
// o do thuong van >= 7 chu so.
const RAW_MONEY_CELL_PATTERN = /\d{1,3}([.,]\d{3}){2,}/;

interface RawTableBlock {
  startLine: number;
  endLine: number;
  rows: string[][];
}

function rawTableBlocks(lines: string[]): RawTableBlock[] {
  const blocks: RawTableBlock[] = [];
  let current: RawTableBlock | null = null;
  for (let i = 0; i < lines.length; i++) {
    const cells = splitMarkdownRow(lines[i]);
    if (!cells) {
      current = null;
      continue;
    }
    if (!current) {
      current = { startLine: i, endLine: i, rows: [] };
      blocks.push(current);
    }
    current.endLine = i;
    if (!isSeparatorRow(cells)) current.rows.push(cells);
  }
  return blocks;
}

function rawColumnLooksLikeLabel(rows: string[][], index: number): boolean {
  let filled = 0;
  let labelLike = 0;
  for (const row of rows) {
    const cell = (row[index] ?? '').trim();
    if (cell === '') continue;
    filled++;
    if (LABEL_TEXT_PATTERN.test(cell)) labelLike++;
  }
  return filled > 0 && labelLike * 2 > filled;
}

function rawLabelColumnIndex(rows: string[][]): number {
  const width = Math.max(...rows.map((r) => r.length));
  for (let i = 0; i < width; i++) if (rawColumnLooksLikeLabel(rows, i)) return i; // cot nhan TIENG VIET luon dung truoc ban dich
  return -1;
}

const rawBlockHasMoney = (rows: string[][]) => rows.some((row) => row.some((c) => RAW_MONEY_CELL_PATTERN.test(c)));

function mergeLabelAndValueBlock(labelBlock: RawTableBlock, valueBlock: RawTableBlock): string[] | null {
  if (valueBlock.startLine <= labelBlock.endLine) return null;
  if (valueBlock.startLine - labelBlock.endLine > MAX_SPLIT_BLOCK_LINE_GAP) return null;
  if (labelBlock.rows.length < MIN_SPLIT_BLOCK_ROWS || valueBlock.rows.length < MIN_SPLIT_BLOCK_ROWS) return null;
  if (rawBlockHasMoney(labelBlock.rows)) return null;
  if (!rawBlockHasMoney(valueBlock.rows)) return null;

  const labelIndex = rawLabelColumnIndex(labelBlock.rows);
  if (labelIndex === -1) return null;
  if (rawLabelColumnIndex(valueBlock.rows) !== -1) return null;

  // Dong dau cua khoi so la TIEU DE khi no khong chua so tien nao (vd "| Ma
  // so | Thuyet minh | Nam nay | Nam truoc |").
  const valueHeader = valueBlock.rows[0].some((c) => RAW_MONEY_CELL_PATTERN.test(c)) ? null : valueBlock.rows[0];
  const valueRows = valueHeader ? valueBlock.rows.slice(1) : valueBlock.rows;
  if (valueRows.length !== labelBlock.rows.length) return null;

  const labels = labelBlock.rows.map((row) => (row[labelIndex] ?? '').trim());
  if (labels.filter((l) => LABEL_TEXT_PATTERN.test(l)).length * 2 <= labels.length) return null;

  const width = Math.max(...valueRows.map((r) => r.length), valueHeader?.length ?? 0);
  const pad = (cells: string[]) => Array.from({ length: width }, (_, i) => cells[i] ?? '');
  // Ten cot nhan tu dat (ban in de ten nay o 1 dong van ban RIENG ben ngoai
  // bang) - dung dung tu "CHI TIEU" de findLabelColumnIndex khop ngay cot 0.
  const header = ['CHỈ TIÊU', ...pad(valueHeader ?? [])];
  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...valueRows.map((row, index) => `| ${[labels[index], ...pad(row)].join(' | ')} |`),
  ];
}

function mergeSplitLabelValueBlocks(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const blocks = rawTableBlocks(lines);
  const replacement = new Map<number, string[]>();
  const dropped = new Set<number>();

  for (let i = 0; i + 1 < blocks.length; i++) {
    const merged = mergeLabelAndValueBlock(blocks[i], blocks[i + 1]);
    if (!merged) continue;
    replacement.set(blocks[i].startLine, merged);
    for (let line = blocks[i].startLine + 1; line <= blocks[i].endLine; line++) dropped.add(line);
    for (let line = blocks[i + 1].startLine; line <= blocks[i + 1].endLine; line++) dropped.add(line);
    i++; // khoi so da dung xong, khong xet lam "khoi nhan" cho cap sau
  }
  if (replacement.size === 0) return markdown;

  const out: string[] = [];
  for (let line = 0; line < lines.length; line++) {
    const merged = replacement.get(line);
    if (merged) {
      out.push(...merged);
      continue;
    }
    if (dropped.has(line)) continue;
    out.push(lines[line]);
  }
  return out.join('\n');
}

function convertJsonCaptionTablesToMarkdown(markdown: string): string {
  return markdown.replace(JSON_CAPTION_TABLE_START, (fullMatch, rawCaption: string) => {
    const html = unescapeJsonCaptionString(rawCaption);
    const rowsRaw = htmlTableToRows(html);
    if (rowsRaw.length === 0) return fullMatch;
    const rows = dropDuplicateAdjacentHeaderColumns(rowsRaw);
    const colCount = Math.max(...rows.map((r) => r.length));
    const pad = (row: string[]) => {
      const padded = [...row];
      while (padded.length < colCount) padded.push('');
      return padded;
    };
    const mdRows = rows.map((r) => `| ${pad(r).join(' | ')} |`);
    const separator = `| ${new Array(colCount).fill('---').join(' | ')} |`;
    // SUA 2026-07-18 (BSL that): THEM 1 dong tieu de "#" TRUNG LAP (khong khop
    // bat ky content marker cu the nao - INCOME_STATEMENT_PART_MARKERS/
    // CONTINUATION_HEADING_MARKERS) NGAY TRUOC bang moi chuyen doi. Neu khong,
    // parseAllTablesInRange (vong lap chinh) co the coi doan van xuoi ngay
    // TRUOC no (ten cong ty/ten mau bieu/can cu phap ly, ~8-10 dong) la "rac
    // duoc phep xuyen qua" (nguong 12 dong, thiet ke cho watermark OCR - xem
    // comment o do) va NOI NHAM bang moi nay vao LIEN TUC voi bang LCTT truoc
    // do (thay vi tach thanh 2 bang con rieng biet de mostCommonColumns/
    // alignRowToColumns xu ly dung nhu thiet ke) - gay dong tieu de phu (sub-
    // header 2-dong cua bang TRUOC) bi lap lai nham thanh 1 dong du lieu rac
    // giua chung. Dong "#" la ranh gioi CUNG DUY NHAT khong tinh vao nguong 12
    // dong (xem dieu kien rieng ngay dau vong lap trong).
    return `\n# (Bảng phục hồi từ OCR)\n\n${mdRows[0]}\n${separator}\n${mdRows.slice(1).join('\n')}\n`;
  });
}

// Bang can doi ke toan VAS thuong bi Mistral tach thanh 2 bang markdown RIENG
// trong cung 1 muc (1 bang "TAI SAN" mã 100-270, roi 1 bang "NGUON VON" mã
// 300-440 o trang sau, vi 2 nua co tieu de cot dau khac nhau) - da gap that
// voi TIX: neu chi lay 1 bang "dai nhat" se mat het nua con lai (mat ca mã
// 270, 300, 400, 440). Gop TAT CA bang tim duoc trong pham vi muc lai, bo qua
// cac bang qua ngan (<3 dong, thuong la bang phu nhu "Co cau von dieu le" o
// trang bia, khong phai bang chinh).
// Dung boi lib/export/financial-statements.ts (OCR THEO LO qua Mistral cho
// bao cao scan dai, xem lib/pdf-text.ts needsOcrProbe) de biet KHI NAO dung
// gui them lo trang tiep theo - da thay tieu de "Thuyet minh" tuc la 3 bang
// chinh da nam TRON trong markdown gom duoc, khong can OCR them trang nao
// nua. Dung chung 1 logic voi diem chan cashFlow trong parseStatementsFromMarkdown
// duoi (khong dinh nghia lai fuzzy-match rieng - Mistral OCR do chinh xac cao,
// khop chuoi thang la du).
// Tim dong NOI DUNG THAT dau tien (hang bang markdown that, khop 1 content
// marker, KHONG nam trong 1 bang tom tat "%" - xem comment chi tiet tai noi
// goi trong parseStatementsFromMarkdown) - dung CHUNG boi ca
// containsNotesSectionMarker (quyet dinh KHI NAO dung OCR probe, financial-
// statements.ts) LAN parseStatementsFromMarkdown (quyet dinh diem cat that).
// SUA 2026-07-23 (bug that VUA Q2/2026): TRUOC DAY containsNotesSectionMarker
// tu goi findCashFlowEndingIndex(lines, 0) - tim TU DAU van ban, KHONG co lop
// bao ve nay - nen 1 trang "MUC LUC/NOI DUNG" liet ke ten cac bang (mau moi
// Thong tu 99/2025, xem comment o parseStatementsFromMarkdown) co dong "BẢN
// THUYẾT MINH BÁO CÁO TÀI CHÍNH" DUNG MOT MINH (khong phai hang bang) van bi
// layer 3 (findNotesSectionStartIndex, chi doi hoi "trong nhu tieu de") nhan
// nham la tieu de that, khien OCR PROBE DUNG NGAY sau 10 trang dau (tin la da
// toi Thuyet minh) - trong khi BCDKT/KQKD/LCTT that con nam XA HON, chua ho
// duoc OCR toi. Dung 2 ham gioi han CUNG 1 dieu kien nay dam bao nhat quan -
// tranh tinh trang 1 ham co bao ve, ham kia thi khong.
function findFirstContentLine(lines: string[], normalizedLines: string[]): number {
  const tablesForFirstContentLine = parseAllTablesInRange(lines);
  const isRowInsideComparisonSummaryTable = (lineIndex: number): boolean => {
    const table = tablesForFirstContentLine.find((t) => lineIndex >= t.startLineIndex && lineIndex < t.endLineIndex);
    // SUA 2026-10-20: truoc day CHI xet TEN COT co dau "%" - bo lot dung
    // truong hop SZB (ten cot la "Tỷ lệ Chênh lệch", dau "%" chi nam trong
    // GIA TRI). Dung chung hasPercentValueColumn voi isCoverPageOrSummaryTable
    // de 2 noi khong bao gio lech nhau (lo hong "sua 1 noi, quen noi kia").
    return table !== undefined && (table.columns.some((c) => c.includes('%')) || hasPercentValueColumn(table));
  };
  const allContentMarkers = CONTENT_MARKERS_BY_KEY.flatMap(({ markers }) => markers);
  return lines.findIndex(
    (line, i) =>
      splitMarkdownRow(line) !== null &&
      allContentMarkers.some((m) => matchesContentMarker(normalizedLines[i], m)) &&
      !isRowInsideComparisonSummaryTable(i)
  );
}

// SUA 2026-10-20 (bug that SD6 Q2 VA Q3/2026 - ca 3 bang deu 0 dong): khi
// KHONG tim duoc dong noi dung that nao (firstContentLine === -1), 2 ham nay
// truoc day lui ve tim tu dong 0 - tuc la BO HAN lop bao ve ma chinh comment
// o tren dung de dung len. Voi SD6, ho so Vietstock xep THUYET MINH LEN
// TRUOC 3 bang chinh, nen trong 10 trang OCR dau tien chi co cong van CBTT +
// tieu de "# THUYẾT MINH BÁO CÁO TÀI CHÍNH": khong 1 bang chinh nao da xuat
// hien, nhung tieu de do VAN duoc nhan la "da het 3 bang" -> (a) vong lap OCR
// probe DUNG LUON o 10 trang, khong bao gio OCR toi cho co BCDKT/KQKD/LCTT
// that; (b) parseStatementsFromMarkdown cat sach moi thu sau dong do.
//
// Ve mat logic: "diem ket thuc cua 3 bang chinh" KHONG THE nam truoc khi 3
// bang chinh bat dau. firstContentLine === -1 nghia la CHUA co bang chinh nao
// -> coi nhu CHUA thay Thuyet minh (probe cu mo rong tiep, toi da van la
// MAX_PROBE_PAGES = 20 trang nen chi phi co tran cung), thay vi lui ve 0 va
// ket luan nham. Truong hop tai lieu that su rong thi chi ton them toi da 10
// trang OCR roi dung o tran - doi lay viec khong con cat oan ca bao cao.
function findNotesCutoffIndex(lines: string[], firstContentLine: number): number {
  if (firstContentLine === -1) return -1;
  return findCashFlowEndingIndex(lines, firstContentLine);
}

export function containsNotesSectionMarker(markdown: string): boolean {
  const lines = convertJsonCaptionTablesToMarkdown(markdown).split(/\r?\n/);
  const normalizedLines = lines.map((l) => normalizeLabelText(l));
  const firstContentLine = findFirstContentLine(lines, normalizedLines);
  return findNotesCutoffIndex(lines, firstContentLine) !== -1;
}

// Phat hien (KHONG sua) truong hop pha vo gia dinh THIET KE cua co che cat
// pham vi ngay tren/parseStatementsFromMarkdown duoi: ca he thong gia dinh
// LCTT LUON la bang CUOI CUNG trong 3 bang chinh truoc Thuyet minh (dung
// diem ket thuc LCTT lam diem cat "notesLine" - moi thu SAU diem do bi coi
// la Thuyet minh va bi bo qua). Da xac nhan that WSS Q2/2026 (2026-07-22,
// CTCK mau "Rieng"): tai lieu goc co THU TU KHAC - LCTT (+ 1 bang LCTT phu
// "hoat dong moi gioi/uy thac") nam TRUOC KQKD, khien diem cat roi dung
// GIUA tai lieu va KQKD (nam SAU diem cat) bi mat trang hoan toan du van con
// nguyen trong markdown OCR. Day la thay doi GIA DINH KIEN TRUC (tim dong
// thoi CA 3 diem ket thuc BCDKT/KQKD/LCTT roi lay diem XA NHAT, thay vi 1
// diem cat duy nhat theo thu tu co dinh), rui ro regression cao cho ca kho
// bao cao dang dung dung thu tu chuan - CHU DINH KHONG sua o day, chi phat
// hien de bao canh bao RO RANG cho nguoi dung tu kiem tra tay (xem
// buildResultFromMarkdown, lib/export/financial-statements.ts) thay vi de
// KQKD/BCDKT am tham bien mat khong dau vet nhu truoc.
// 3 phuong an do THAT BAI truoc khi chot phuong an duoi (kiem chung qua toan
// bo corpus 234 bao cao cache, scripts/_debug-order-violation-corpus-check.ts):
//  1) Khop tu khoa THEO TUNG DONG (moi marker, ke ca marker map mo): ~21% bao
//     cao BINH THUONG bi bao nham (vd VCK - da xac nhan la bao cao BINH
//     THUONG) vi bang chi tiet Thuyet minh (giai trinh doanh thu/tai san
//     theo loai...) thuong xuyen dung lai dung tu vung BCDKT/KQKD.
//  2) classifyTableByContent (cham diem CA BANG qua neo + marker map mo,
//     dung de gan bang chinh trong parseStatementsFromMarkdown duoi) tren
//     TUNG BANG sau diem cat cashFlowEndingIndex: van con ~16% bao nham - vua
//     ke thua rui ro marker map mo o (1), VUA phu thuoc cashFlowEndingIndex
//     (co the SAI vi 1 nguyen nhan hoan toan khac - da xac nhan qua ORS/IMP:
//     dong TOC/dong trong bi nham la diem ket thuc LCTT that, khong lien
//     quan gi den thu tu tai lieu - la 1 LOP LOI RIENG, khong nen tron voi
//     canh bao nay).
//  3) Dung ANCHOR_MARKERS_BY_KEY (chi neo, khong marker map mo) nhung VAN so
//     sanh voi cashFlowEndingIndex nhu (2): van dinh loi phu thuoc diem cat
//     sai o tren (ORS/IMP), VA van con vai truong hop neo BCDKT/KQKD xuat
//     hien trong 1 bang CHINH SACH KE TOAN/thuyet minh chinh sach (vd CSV:
//     bang lich khau hao TSCD nhac lai "Tai san co dinh vo hinh" trong PHAN
//     MO TA chinh sach, khong phai so lieu that; GGG: doan van mo ta nguyen
//     tac ghi nhan doanh thu hop dong xay dung nhac "Doanh thu thuan").
// Phuong an CUOI: BO HAN buoc tim diem cat (khong con phu thuoc
// findCashFlowEndingIndex/cashFlowEndingIndex nua) - so sanh THANG vi tri
// XUAT HIEN DAU TIEN cua 1 neo LCTT (ANCHOR_MARKERS_BY_KEY.cashFlow) so voi
// vi tri XUAT HIEN DAU TIEN cua 1 neo KQKD, CHI tren cac dong la HANG BANG
// THAT (splitMarkdownRow khac null - loai doan van mo ta chinh sach nhu GGG,
// thuong la van xuoi khong nam trong bang) VA nam trong 1 bang du du lieu
// (>=3 dong). Neu neo LCTT xuat hien SOM HON neo KQKD dau tien trong ca tai
// lieu - dung LA vi pham thu tu (LCTT truoc KQKD), khop CHINH XAC dinh nghia
// bug WSS, khong con lien quan gi den viec diem cat co tinh dung hay khong.
// (Cham RIENG voi incomeStatement, KHONG gop ca balanceSheet - xem comment o
// detectCashFlowBeforeOtherStatementsOrderViolation duoi: BCDKT LUON nam
// TRUOC LCTT trong ca 2 thu tu, gop vao se che mat vi pham that.)
function findFirstAnchorTableLineIndex(lines: string[], normalizedLines: string[], tables: ParsedTable[], keys: ('balanceSheet' | 'incomeStatement' | 'cashFlow')[]): number {
  const anchors = keys.flatMap((key) => ANCHOR_MARKERS_BY_KEY[key] ?? []);
  let best = -1;
  for (const t of tables) {
    if (t.rows.length < 3) continue;
    if (isEquityChangesStatementTable(t) || isCoverPageOrSummaryTable(t)) continue;
    for (let i = t.startLineIndex; i < t.endLineIndex; i++) {
      if (splitMarkdownRow(lines[i]) === null) continue;
      if (anchors.some((marker) => matchesContentMarker(normalizedLines[i], marker))) {
        if (best === -1 || i < best) best = i;
        break;
      }
    }
  }
  return best;
}

export function detectCashFlowBeforeOtherStatementsOrderViolation(markdown: string): boolean {
  const lines = convertJsonCaptionTablesToMarkdown(markdown).split(/\r?\n/);
  const normalizedLines = lines.map((l) => normalizeLabelText(l));
  const tables = parseAllTablesInRange(lines);
  const cashFlowFirst = findFirstAnchorTableLineIndex(lines, normalizedLines, tables, ['cashFlow']);
  if (cashFlowFirst === -1) return false;
  // CHI so voi incomeStatement (KHONG gop ca balanceSheet): BCDKT LUON nam
  // TRUOC LCTT trong ca thu tu CHUAN LAN thu tu bat thuong cua WSS (BCDKT ->
  // LCTT -> KQKD, thay vi BCDKT -> KQKD -> LCTT) - gop ca balanceSheet vao se
  // luon lay duoc vi tri BCDKT (som hon LCTT o CA 2 thu tu) lam
  // "mainStatementFirst", che mat chinh vi pham that (KQKD nam SAU LCTT).
  const incomeStatementFirst = findFirstAnchorTableLineIndex(lines, normalizedLines, tables, ['incomeStatement']);
  if (incomeStatementFirst === -1) return false;
  return cashFlowFirst < incomeStatementFirst;
}

// Vi pham thu tu KIEU KHAC, phat hien RIENG (2026-10-26, bug that SBM
// Q3/2026): BCDKT nam SAU LCTT. Comment o ham tren khang dinh "BCDKT LUON nam
// TRUOC LCTT trong ca 2 thu tu" - SBM chung minh dieu do KHONG dung: ho so
// SBM xep KQKD -> LCTT -> BCDKT ("Bao cao tinh hinh tai chinh" o CUOI, truoc
// Thuyet minh). Diem cat "het LCTT" vi the cat mat NGUYEN bang BCDKT: parse
// rieng doan do ra 133 dong, con parse ca tai lieu ra 0 dong.
//
// Van la 2 phep kiem RIENG BIET (khong gop lam mot): gop BCDKT vao ham tren
// se che mat vi pham cua WSS (xem comment tai do), con ham nay chi tra true
// khi TIM THAY CA 2 neo va neo BCDKT nam SAU - tai lieu binh thuong (BCDKT
// truoc LCTT) va tai lieu KHONG CO neo BCDKT (OCR hong, khong biet no o dau)
// deu khong kich hoat, nen khong mo rong pham vi parse 1 cach mu quang.
export function detectBalanceSheetAfterCashFlowOrderViolation(markdown: string): boolean {
  const lines = convertJsonCaptionTablesToMarkdown(markdown).split(/\r?\n/);
  const normalizedLines = lines.map((l) => normalizeLabelText(l));
  const tables = parseAllTablesInRange(lines);
  const cashFlowFirst = findFirstAnchorTableLineIndex(lines, normalizedLines, tables, ['cashFlow']);
  if (cashFlowFirst === -1) return false;
  const balanceSheetFirst = findFirstAnchorTableLineIndex(lines, normalizedLines, tables, ['balanceSheet']);
  if (balanceSheetFirst === -1) return false;
  return cashFlowFirst < balanceSheetFirst;
}

// DON VI TIEN cua bang (bug that MSR Q3/2026, nguoi dung bao 2026-11-18): phan
// lon bao cao in du so dong, nhung 1 so in LAM TRON den hang nghin/trieu va ghi
// don vi ngay tren tieu de cot ("30/9/2026 Nghin VND", "30.6.2026 Trieu dong").
// Truoc day parser lay so THO nen cung 1 he thong ton tai 3 thang do khac nhau:
// MSR hien 14,6 ty thay vi 14.556 ty (lech 1.000 lan), ca nhom ngan hang
// (ACB/BID/TCB/VCB...) in bang TRIEU dong nen lech 1.000.000 lan va khong the
// so sanh voi doanh nghiep thuong. Quy het ve DONG ngay tai day (quyet dinh cua
// nguoi dung 2026-11-18) de tab Ket qua, tang phan tich va Excel dung CUNG 1
// don vi.
interface CurrencyDeclaration {
  scale: number;
  unit: string;
}

const CURRENCY_SCALE_MARKERS: ({ pattern: RegExp } & CurrencyDeclaration)[] = [
  { pattern: /TRIEU (VND|DONG)|MILLION VND|MLN VND/, scale: 1_000_000, unit: 'triệu đồng' },
  { pattern: /NGHIN (VND|DONG)|THOUSAND VND|VND ?'?000|'000 ?VND/, scale: 1_000, unit: 'nghìn đồng' },
];

// Khai bao "don vi la DONG" - dung khi bao cao CO dong khai bao don vi nhung
// don vi do khong phai nghin/trieu. Phai phan biet voi "khong khai bao gi"
// (null): bang bi ngat trang chi co khai bao o manh DAU, cac manh sau phai duoc
// KE THUA don vi tu manh dau, con manh da tu khai bao dong thi KHONG duoc ke
// thua (xem comment o cho goi).
const DONG_DECLARATION: CurrencyDeclaration = { scale: 1, unit: 'đồng' };

function detectCurrencyScaleInText(text: string): CurrencyDeclaration | null {
  const normalized = normalizeLabelText(text);
  for (const marker of CURRENCY_SCALE_MARKERS) if (marker.pattern.test(normalized)) return marker;
  return null;
}

// So dong van xuoi (khong tinh dong trong) toi da duoc phep nam giua dong khai
// bao don vi va dau bang. Mau bieu luon in "Don vi tinh: ..." SAT ngay tren
// bang (cung lam 1 khoi tieu de voi ten bang va ngay chot so).
const MAX_CAPTION_LINES_ABOVE_TABLE = 6;

// CHI 1 dong KHAI BAO don vi that moi duoc tinh, KHONG phai moi dong tinh co
// chua chu "trieu dong". Bug that DL1 Q2+Q3/2026 (phat hien qua regression
// 2026-11-18): van ban giai trinh cua DL1 co cau "- Chi phi tai chinh quy 2 nam
// 2026 giam 80 TRIEU DONG so voi cung ky nam 2025" - do la so tien trong 1 cau
// van, khong phai don vi cua bang, nhung da bi nhan ca bang len 10^6 (LNST
// 36.038.698.477 -> 3,6 x 10^16). Mau bieu luon in khai bao nay dang 1 nhan
// NGAN dung dau dong ("Dvt: trieu dong", "Don vi tinh/Unit: Trieu dong/Mln
// VND"), nen doi hoi dong phai BAT DAU bang nhan do va phai ngan.
// Cho phep cac dau trang tri OCR hay giu lai quanh nhan: in nghieng/in dam
// ("*Don vi tinh: trieu dong*" - CTG Q3/2026) va dau ngoac ("(Don vi tinh/
// Unit: trieu VND/ million VND)" - VHM Q2/2026).
const UNIT_CAPTION_PREFIX = /^[(\[*_\s]*(DON VI|DVT|UNIT|CURRENCY)\b/;
const MAX_UNIT_CAPTION_LENGTH = 80;

function isUnitCaptionLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.length <= MAX_UNIT_CAPTION_LENGTH && UNIT_CAPTION_PREFIX.test(normalizeLabelText(trimmed));
}

// QUAN TRONG - khong duoc lay don vi theo CA FILE. CLAUDE.md da canh bao va
// corpus that xac nhan: ANT/SHP/VGC deu co dong "DVT: Trieu dong", nhung do la
// don vi cua BANG GIAI TRINH bien dong loi nhuan (mau bat buoc theo Thong tu
// 96/2020) dinh kem o dau tai lieu, con BCDKT/KQKD that cua chinh ho van in du
// so dong (VGC: tong tai san 27.669.863.374.968). Lay theo file se nhan cac bao
// cao nay len 10^6 - sai nang hon han bug dang phai sua. Vi vay don vi phai gan
// vao DUNG bang da duoc chon lam BCDKT/KQKD/LCTT: uu tien o tieu de cot cua
// chinh bang do, neu khong co thi chi doc nguoc len phan tieu de NGAY TREN bang
// va DUNG LAI ngay khi gap mot hang bang khac (bang khac = don vi khac, khong
// duoc lan sang).
// Mau bieu ngan hang (B02a/B03a-TCTD) thuong in don vi thanh 1 HANG RIENG ngay
// duoi tieu de cot thay vi gop vao ten cot: "|  |  | trieu dong | trieu dong |"
// (MBB), "|  |  | Ky nay Trieu dong | Ky truoc Trieu dong |" (NAB), hoac 1 o
// "Don vi tinh: trieu dong" (KLB). Hang nay KHONG duoc gop vao columns nen ca 2
// duong nhan dien kia deu truot - bug that MBB/NAB/KLB Q2/2026 (phat hien qua
// regression 2026-11-18): NAB/KLB con te hon vi BCDKT nhan duoc don vi (gop
// duoc vao ten cot) ma KQKD thi khong, thanh ra 2 bang cua CUNG 1 bao cao lech
// nhau 10^6.
//
// Tin hieu CAU TRUC de phan biet voi 1 hang du lieu that: hang khai bao don vi
// KHONG co o nao la so, va o khop don vi phai NGAN (la 1 nhan, khong phai cau
// van). Chi xet vai hang dau bang.
const MAX_LEADING_ROWS_FOR_UNIT = 3;
const MAX_UNIT_CELL_LENGTH = 40;

function detectCurrencyScaleInLeadingRows(table: ParsedTable): CurrencyDeclaration | null {
  for (const row of table.rows.slice(0, MAX_LEADING_ROWS_FOR_UNIT)) {
    if (row.some((cell) => typeof cell === 'number')) continue;
    for (const cell of row) {
      if (typeof cell !== 'string' || cell.trim().length > MAX_UNIT_CELL_LENGTH) continue;
      const hit = detectCurrencyScaleInText(cell);
      if (hit) return hit;
    }
  }
  return null;
}

function detectTableCurrencyScale(table: ParsedTable, lines: string[]): CurrencyDeclaration | null {
  const fromColumns = detectCurrencyScaleInText(table.columns.join(' | '));
  if (fromColumns) return fromColumns;
  const fromLeadingRows = detectCurrencyScaleInLeadingRows(table);
  if (fromLeadingRows) return fromLeadingRows;
  let scanned = 0;
  for (let i = table.startLineIndex - 1; i >= 0 && scanned < MAX_CAPTION_LINES_ABOVE_TABLE; i--) {
    const line = lines[i];
    if (!line.trim()) continue; // dong trong: khong tinh, chua thoat khoi khoi tieu de
    if (splitMarkdownRow(line) !== null) break; // da cham vao 1 bang khac
    scanned++;
    if (!isUnitCaptionLine(line)) continue;
    // Da gap dong khai bao don vi cua CHINH bang nay - dung lai o day du no
    // khai bao dong ("Dvt: VND"), KHONG doc tiep len tren nua: khai bao gan
    // bang nhat la khai bao co hieu luc.
    return detectCurrencyScaleInText(line) ?? DONG_DECLARATION;
  }
  return null;
}

// Don vi CO HIEU LUC cho tung bang con cua 1 bang chinh.
//
// Bang bi NGAT TRANG tach thanh nhieu bang markdown rieng va CHI manh dau mang
// dong "Don vi tinh: ..." - bug that CTG Q3/2026 (phat hien qua regression
// 2026-11-18): manh chua dong LNST khong co khai bao nen khong duoc quy doi,
// trong khi manh dau da quy doi -> 1 bang chinh co 2 thang do khac nhau, con te
// hon khong sua gi. Manh KHONG khai bao gi phai KE THUA don vi tu cac manh co
// khai bao.
//
// Nhung chi ke thua khi cac khai bao THAT SU co deu GIONG NHAU. Bang chinh co
// 2 khai bao khac nhau la dau hieu da gom 2 ban in khac don vi cua CUNG 1 bao
// cao - bug that VAB Q2/2026: KQKD hop nhat in HAI LAN, lan dau "Dvt: VND", lan
// sau "Dvt: trieu dong". Luc do moi manh dung dung khai bao cua chinh no, manh
// khong khai bao thi giu nguyen so tho (an toan hon doan).
// `fallback` la don vi suy ra tu CAC BANG BCTC KHAC cua chinh bao cao nay (xem
// reportWideCurrencyFallback) - dung khi bang nay khong khai bao gi o dau ca.
function effectiveCurrencyDeclarations(
  tables: ParsedTable[],
  lines: string[],
  fallback: CurrencyDeclaration
): CurrencyDeclaration[] {
  const declared = tables.map((table) => detectTableCurrencyScale(table, lines));
  const distinctScales = new Set(declared.filter((d): d is CurrencyDeclaration => d !== null).map((d) => d.scale));
  const inherited = distinctScales.size === 1 ? declared.find((d) => d !== null)! : fallback;
  return declared.map((d) => d ?? inherited);
}

// Don vi suy ra o muc CA BAO CAO, dung cho bang khong he co khai bao o dau.
// Bug that KLB Q2/2026 (phat hien qua regression 2026-11-18): KLB in "Don vi
// tinh: trieu dong" o dau bo bao cao va tren BCDKT, nhung KQKD cua no thi khong
// in lai o dau ca - BCDKT duoc quy doi con KQKD thi khong, 2 bang cua cung 1
// bao cao lech nhau 10^6.
//
// Khac HOAN TOAN voi "lay don vi theo file" ma CLAUDE.md cam: nguon o day CHI
// la khai bao tim thay tren CHINH cac bang da duoc chon lam BCDKT/KQKD/LCTT,
// KHONG BAO GIO la van ban roi trong file. Nho vay bay ANT/SHP/VGC van bi loai
// dung nhu cu - dong "DVT: Trieu dong" cua ho thuoc bang giai trinh, khong bang
// BCTC nao cua ho khai bao gi, nen fallback cua ho van la dong.
function reportWideCurrencyFallback(
  grouped: Record<keyof FinancialStatements, ParsedTable[]>,
  lines: string[]
): CurrencyDeclaration {
  const declared = Object.values(grouped)
    .flat()
    .map((table) => detectTableCurrencyScale(table, lines))
    .filter((d): d is CurrencyDeclaration => d !== null && d.scale > 1);
  if (declared.length === 0) return DONG_DECLARATION;
  return declared.every((d) => d.scale === declared[0].scale) ? declared[0] : DONG_DECLARATION;
}

// Chi tieu TREN MOI CO PHIEU luon in bang DONG ke ca khi ca bang in bang
// trieu/nghin (lai co ban tren co phieu cua TCB in 4 chu so, khong phai
// 4.000.000) - nhan len se ra so vo nghia. Phan loai theo TEN chi tieu + ban
// chat ke toan, dung quy tac da chot cua project (xem
// feedback_no_numbering_classification).
function isPerShareRowLabel(label: string | number | null): boolean {
  if (typeof label !== 'string') return false;
  return /TREN CO PHIEU|\bEPS\b/.test(normalizeLabelText(label));
}

function scaleTableToDong(table: StatementTable, scale: number): StatementTable {
  const labelIndex = findLabelColumnIndex(table.columns, table.rows);
  const valueIndexes = new Set(valueColumnIndexes(table));
  return {
    ...table,
    rows: table.rows.map((row) =>
      isPerShareRowLabel(row[labelIndex])
        ? row
        : row.map((cell, idx) => (valueIndexes.has(idx) && typeof cell === 'number' ? cell * scale : cell))
    ),
  };
}

export function parseStatementsFromMarkdown(rawMarkdown: string): FinancialStatements {
  const markdown = mergeSplitLabelValueBlocks(convertJsonCaptionTablesToMarkdown(rawMarkdown));
  const lines = markdown.split(/\r?\n/);
  const normalizedLines = lines.map((l) => normalizeLabelText(l));

  // Cat truoc "Thuyet minh" neu co - cac bang phu BEN TRONG Thuyet minh (vd
  // thuyet minh chi tiet "Phai thu ngan han cua khach hang" liet ke tung doi
  // tac) van co the trung tu khoa noi dung o duoi, se bi nham la BCDKT/KQKD
  // that neu khong cat truoc. Neu dau vao CHI la pham vi truoc Thuyet minh
  // (buoc "Tai BCTC" thong thuong), khong tim thay dong nao ca - giu nguyen ca
  // markdown.
  //
  // QUAN TRONG: trang bia theo mau MOI (Thong tu 99/2025) liet ke ten ca 4
  // bang (ke ca "Thuyet minh bao cao tai chinh") o dang danh sach thuong (vd
  // "4 - Thuyết minh báo cáo tài chính (Mẫu số: B09a – DN)"), y het van de da
  // gap voi cac tieu de bang khac (xem comment o tren) - neu khop dong nay se
  // cat mat CA phan noi dung that con o phia sau, bao ca 3 bang ve rong. Chi
  // chap nhan diem cat nam SAU dong dau tien co tu khoa noi dung THAT SU
  // (nam trong 1 bang, khong phai dang liet ke ten bang) - dam bao da qua
  // khoi trang bia/muc luc.
  // CHI tinh la "dong noi dung that" khi dong do la 1 HANG BANG markdown that
  // su (splitMarkdownRow khac null: bat dau/ket thuc bang "|") - KHONG chi can
  // khop chuoi tren BAT KY dong nao. Da gap that (SHS Q1/2026, 2026-07-12):
  // cong van cong bo thong tin (van xuoi, dung TRUOC ca trang bia/muc luc BCTC)
  // co cau "Loi nhuan sau thue thu nhap doanh nghiep tai Bao cao ket qua kinh
  // doanh Quy 1 nam 2026 giam 12%..." - TINH CO chua dung nguyen van marker
  // "LOI NHUAN SAU THUE THU NHAP DOANH NGHIEP", khien firstContentLine khop
  // qua SOM (dong van xuoi, khong phai dong bang that). Dieu do lam "mo khoa"
  // qua som cho notesLine chap nhan dong muc luc "Bao cao tinh hinh bien dong
  // von chu so huu" (chi la TEN liet ke trong "NOI DUNG", khong phai noi dung
  // Thuyet minh that) lam diem cat, xoa mat CA 3 bang that phia sau (0 dong ca
  // BCDKT/KQKD/LCTT). Yeu cau dong phai la hang bang that moi tinh, giong nguyen
  // tac da ap dung cho looksLikeHeadingLine/MAX_HEADING_LINE_LENGTH o tren (loai
  // cau van xuoi dai tinh co trung tu khoa).
  // SUA 2026-07-23 (bug that ORS/IMP da biet tu truoc, xac nhan lai qua ORS
  // Q2/2026): cong van "Giai trinh nguyen nhan bien dong ket qua kinh doanh"
  // (mau van ban BAT BUOC theo Thong tu 96/2020/TT-BTC khi LNST doi >=10%)
  // thuong tu dinh kem 1 bang tom tat NHO (STT/Khoan muc/Ky nay/Ky truoc/
  // CHENH LECH/TY LE %) NGAY DAU tai lieu, TRUOC ca BCDKT/KQKD that - bang nay
  // dung DUNG thuat ngu ke toan that (vd "Chi phi thue TNDN") nen VAN khop
  // content marker binh thuong, khong the loai bang cach doan tu ngu khac (di
  // nguoc feedback_prefer_structural_over_wording_fixes). Tin hieu CAU TRUC
  // phan biet duoc: bang BCDKT/KQKD/LCTT THAT (mau B01-DN/B02-DN...) KHONG
  // BAO GIO co cot "% thay doi"/"chenh lech" - do la so lieu TU TINH RIENG o
  // tang phan tich cua he thong nay, khong bao gio xuat hien tren CHINH mau
  // bieu phap ly. Loai truoc CAC BANG co cot chua ky tu "%" (tin hieu on dinh
  // hon nhieu so voi tu khoa - moi bang so sanh deu BAT BUOC phai co cot % de
  // the hien muc dich cua no) khoi danh sach ung vien firstContentLine.
  const firstContentLine = findFirstContentLine(lines, normalizedLines);
  // Xem findNotesCutoffIndex (SUA 2026-10-20, bug that SD6): khong con lui ve
  // dong 0 khi chua tim duoc dong noi dung that nao.
  const cashFlowEndingIndex = findNotesCutoffIndex(lines, firstContentLine);
  let notesLine = cashFlowEndingIndex !== -1 ? cashFlowEndingIndex + 1 : -1;
  if (process.env.DEBUG_PARSE) console.error('[debug]', { firstContentLine, cashFlowEndingIndex, notesLine, totalLines: lines.length, firstContentLineText: lines[firstContentLine], cutoffLineText: lines[notesLine] });

  // SUA 2026-07-23 (yeu cau nguoi dung, sau khi WSS/ORS xac nhan van con mat
  // KQKD du da PHAT HIEN duoc "thu tu bang khong chuan" tu 2026-07-22 - luc
  // do CHU DINH CHI canh bao, KHONG tu sua vi so rui ro regression tren dien
  // rong): trong tai lieu VI PHAM thu tu (LCTT xuat hien TRUOC KQKD, xem
  // detectCashFlowBeforeOtherStatementsOrderViolation), diem ket thuc LCTT
  // (cashFlowEndingIndex, gia dinh LCTT LUON la bang CUOI CUNG) khong con
  // dang tin - no chi la diem ket thuc cua 1 bang o GIUA tai lieu, cat mat
  // toan bo KQKD (va cac bang khac) nam SAU no. Vi vi pham nay da duoc PHAT
  // HIEN RIENG, TIN CAY qua tin hieu CAU TRUC doc lap (so sanh vi tri neo
  // BCDKT/KQKD/LCTT, khong phai doan tu ngu - xem ham do), an toan de dung
  // LAM DIEU KIEN kich hoat 1 chien luoc mo rong diem cat CHI cho truong hop
  // nay: tim tiep tieu de THAT cua Thuyet minh (findNotesSectionStartIndex,
  // "Ban thuyet minh bao cao tai chinh") TU SAU diem cat hien tai - neu tim
  // thay VA no nam XA HON, day moi la diem cat that su (dam bao KQKD dao
  // nguoc thu tu van nam TRONG pham vi duoc parse). Khong doi hanh vi cho
  // 99% tai lieu THUONG (khong vi pham thu tu) - chi mo rong o dung 1 nhanh
  // hep, da duoc xac nhan RIENG BIET truoc do.
  // SBM Q3/2026 (2026-10-26) kich hoat CUNG chien luoc mo rong nay qua phep
  // kiem thu 2 - xem detectBalanceSheetAfterCashFlowOrderViolation.
  if (detectCashFlowBeforeOtherStatementsOrderViolation(rawMarkdown) || detectBalanceSheetAfterCashFlowOrderViolation(rawMarkdown)) {
    const searchFrom = notesLine !== -1 ? notesLine : firstContentLine === -1 ? 0 : firstContentLine;
    const extendedNotesStart = findNotesSectionStartIndex(lines, searchFrom);
    if (extendedNotesStart !== -1 && (notesLine === -1 || extendedNotesStart > notesLine)) {
      notesLine = extendedNotesStart;
    }
  }
  const relevantLines = notesLine !== -1 ? lines.slice(0, notesLine) : lines;

  // Tim TAT CA bang markdown trong pham vi, roi gan MOI bang vao 1 trong 3
  // bang chinh theo NOI DUNG cua no (xem classifyTableByContent o tren) - KHONG
  // con dua vao tieu de dung truoc bang. Bang can doi ke toan VAS thuong bi
  // Mistral tach thanh 2 bang markdown RIENG (1 bang "TAI SAN" mã 100-270, 1
  // bang "NGUON VON" mã 300-440 o trang sau, vi 2 nua co tieu de cot dau khac
  // nhau) - moi nua van tu co du tu khoa dac trung rieng (vd nua NGUON VON co
  // "VON CHU SO HUU"/"TONG CONG NGUON VON") nen van duoc gan dung key du parse
  // rieng ra 2 bang, roi gop lai o duoi. Bo qua cac bang qua ngan (<3 dong,
  // thuong la bang phu nhu "Co cau von dieu le" o trang bia) - TRU KHI bang do
  // van khop RO RANG 1 key noi dung (xem SUA 2026-07-15 duoi).
  //
  // SUA 2026-07-15 (theo phan hoi nguoi dung, xac nhan qua markdown OCR THAT
  // CTG Q1/2026): dong "VII. Tiền và các khoản tương đương tiền tại thời
  // điểm cuối kỳ" (dong ket thuc LCTT that su) nam MOT MINH trong 1 bang
  // markdown CHI CO 1 DONG DU LIEU (Mistral tach rieng do ngat trang, dung
  // ngay sau tieu de that "BÁO CÁO LƯU CHUYỂN TIỀN TỆ HỢP NHẤT (Tiếp theo)")
  // - bi loai boi dieu kien "<3 dong" TRUOC CA KHI kip cham diem noi dung.
  // THU dung classifyTableByContent lam dieu kien giu lai (dua vao tu khoa
  // BEN TRONG bang), nhung dong nay tinh co khop CA marker LCTT ("cuoi ky")
  // LAN marker BCDKT ("Tien va cac khoan tuong duong tien" - ten 1 khoan muc
  // tai san chuan) -> hoa diem -> van tra null -> van bi loai. Doi han sang
  // dung continuationKey (tu tieu de that "(Tiếp theo)" ngay truoc bang, xem
  // CONTINUATION_HEADING_MARKERS) lam dieu kien giu/gan key CHINH - tin cay
  // hon nhieu vi KHONG phu thuoc bang con viet chu gi ben trong (mau bieu
  // BAT BUOC lap lai dung ten + "(Tiếp theo)" khi ngat trang, khong doi theo
  // tung cong ty/each ky viet tat khac nhau).
  // SUA 2026-07-16 (phan hoi nguoi dung, xac nhan qua MIG that): neu bang
  // con nay CHUA CHINH dong da duoc findCashFlowEndingIndex xac dinh CHAC
  // CHAN la diem ket thuc LCTT (dung de tinh notesLine o tren), no LA
  // cashFlow - khong can (va khong nen) cham diem lai tu dau bang
  // classifyTableByContent, vi tin hieu do co the hoa diem voi BCDKT (chinh
  // dong "cuoi ky" luon chua ca cum "tien va cac khoan tuong duong tien",
  // trung marker BCDKT) roi bi loai oan. Day la SUY LUAN TRUC TIEP tu chinh
  // tin hieu da dung o tren, dang tin cay hon ca continuationKey (khong phu
  // thuoc co tieu de "(Tiếp theo)" hay khong - MIG lap lai tieu de KHONG kem
  // "(Tiếp theo)" nen continuationKey khong giup duoc truong hop nay).
  const definiteCashFlowTable = (t: ParsedTable): boolean =>
    cashFlowEndingIndex !== -1 && cashFlowEndingIndex >= t.startLineIndex && cashFlowEndingIndex < t.endLineIndex;

  const tables = parseAllTablesInRange(relevantLines).filter(
    (t) => t.rows.length >= 3 || t.continuationKey !== undefined || definiteCashFlowTable(t) || classifyTableByContent(t) !== null
  );

  // DEBUG_PARSE=1 in ra danh sach bang da nhan dien + key duoc gan cho tung
  // bang (them 2026-11-09 khi truy loi DPG): buoc "gan bang vao 3 bang chinh"
  // la noi nhieu loi mat du lieu nhat (bang bi loai am tham vi cham 0 diem,
  // 2 bang bi gop/khong gop...) ma truoc day khong co cach nao nhin thay tu
  // ngoai ngoai viec doan.
  if (process.env.DEBUG_PARSE) {
    for (const t of tables) {
      console.error(
        '[debug-table]',
        JSON.stringify({
          dong: `${t.startLineIndex}-${t.endLineIndex}`,
          soDong: t.rows.length,
          labelIndex: t.labelIndex,
          maSoIndex: t.maSoIndex,
          key: t.continuationKey ?? (definiteCashFlowTable(t) ? 'cashFlow' : classifyTableByContent(t)),
          cot: t.columns,
        })
      );
    }
  }

  const grouped: Record<keyof FinancialStatements, ParsedTable[]> = {
    balanceSheet: [],
    incomeStatement: [],
    cashFlow: [],
    offBalanceSheet: [],
  };
  for (const table of tables) {
    const key = table.continuationKey ?? (definiteCashFlowTable(table) ? 'cashFlow' : classifyTableByContent(table));
    if (key) grouped[key].push(table);
  }

  const result: FinancialStatements = {
    balanceSheet: { columns: [], rows: [] },
    incomeStatement: { columns: [], rows: [] },
    cashFlow: { columns: [], rows: [] },
    offBalanceSheet: { columns: [], rows: [] },
  };
  const currencyFallback = reportWideCurrencyFallback(grouped, relevantLines);
  for (const key of ['balanceSheet', 'incomeStatement', 'cashFlow', 'offBalanceSheet'] as const) {
    // KQKD bao hiem: uu tien Phan II (chi tiet theo hoat dong) - loai het bang
    // Phan I (tong hop) khoi ket qua khi Phan II thuc su co mat (yeu cau user
    // 2026-07-11, xem comment INCOME_STATEMENT_PART_MARKERS o tren). Bao cao
    // KHONG co Phan II (khong phai mau bao hiem, hoac OCR khong bat duoc Phan
    // II) thi giu nguyen hanh vi cu - khong loai gi ca.
    const hasDetailPart = key === 'incomeStatement' && grouped[key].some((t) => t.incomeStatementPart === 'detail');
    const matchedTables = dropRedundantDuplicateTables(
      hasDetailPart ? grouped[key].filter((t) => t.incomeStatementPart !== 'summary') : grouped[key]
    );
    if (matchedTables.length > 0) {
      const { columns, labelIndex, maSoIndex } = mostCommonColumns(matchedTables);
      // Quy ve DONG neu bao cao in bang nghin/trieu - xem comment day du o
      // detectTableCurrencyScale. Phai quy TUNG BANG CON RIENG roi moi gop, chu
      // khong lay 1 don vi chung cho ca bang chinh: bug that VAB Q2/2026 (phat
      // hien qua regression 2026-11-18) in KQKD hop nhat HAI LAN trong cung 1
      // file - lan dau "Dvt: VND", lan sau "Dvt: trieu dong" - va parser gop ca
      // 2 lam 42 dong. Lay don vi chung se nhan ca nua in bang dong len 10^6
      // (LNST 257.748.422.823 -> 2,6 x 10^17).
      const currencies = effectiveCurrencyDeclarations(matchedTables, relevantLines, currencyFallback);
      const merged: StatementTable = {
        columns,
        rows: matchedTables.flatMap((t, i) => {
          const rows = currencies[i].scale > 1 ? scaleTableToDong(t, currencies[i].scale).rows : t.rows;
          return rows.map((row) => alignRowToColumns(row, t.labelIndex, t.maSoIndex, columns.length, labelIndex, maSoIndex));
        }),
      };
      // Ghi lai don vi goc cho ghi chu o Excel/PDF - chi khi MOI bang con deu
      // cung 1 don vi va don vi do khac dong. Bang chinh lan lon (VAB: 1 nua in
      // bang dong, 1 nua in bang trieu) thi KHONG co don vi goc nao dung cho ca
      // bang, ghi chu "da nhan 1.000.000" se sai voi nua con lai - thoi khong
      // ghi gi.
      const uniform = currencies.every((c) => c.scale === currencies[0].scale) ? currencies[0] : null;
      result[key] =
        uniform && uniform.scale > 1 ? { ...merged, currencyScale: uniform.scale, currencyUnit: uniform.unit } : merged;
    }
  }

  return result;
}

// Gop cac bang con (nhieu trang cua CUNG 1 bang chinh) co the LECH so cot -
// da gap that nhieu lan (insurance Phan I/Phan II thieu han 1 cot; CTCK MBS
// 2026-07-11 ca hai chieu: mot trang thua 1 cot trong, mot trang khac lai
// THIEU 1 cot rieng cho nhan). Khop THEO TEN khong dang tin cay cho cac cot
// KHONG dat ten ("") vi 1 bang co the co NHIEU cot "" (STT, nhan, cac o
// trong giua 2 cot gia tri...) - findIndex() luon khop vao cot "" DAU TIEN,
// lam nhieu cot dich cung tro ve 1 cot nguon, nhan doi du lieu.
//
// Thay vao do, dung 2 "moc neo" DA TINH SAN cho tung bang con (labelIndex,
// maSoIndex - xem findLabelColumnIndex/parseAllTablesInRange, co xet ca noi
// dung chu khong chi ten cot) de xac dinh CHINH XAC 2 cot quan trong nhat
// (nhan, ma so) bat ke ten cot that su la gi. PHAN CON LAI (Thuyet minh + cac
// cot gia tri, luon nam SAU ma so va theo dung thu tu tu trai qua phai) duoc
// canh theo DUOI (trailing-align, giong huong xu ly "valueSlots.slice(-N)"
// da dung trong realignRowByContent) - vi cac cot gia tri LUON o cuoi header
// va thu tu giua chung khong doi, chi so luong cot metadata (Thuyet minh) o
// GIUA moi co the khac nhau giua cac trang.
function alignRowToColumns(
  row: (string | number | null)[],
  sourceLabelIndex: number,
  sourceMaSoIndex: number,
  targetLength: number,
  targetLabelIndex: number,
  targetMaSoIndex: number
): (string | number | null)[] {
  if (row.length === targetLength && sourceLabelIndex === targetLabelIndex && sourceMaSoIndex === targetMaSoIndex) {
    return row;
  }

  const result: (string | number | null)[] = new Array(targetLength).fill(null);
  result[targetLabelIndex] = row[sourceLabelIndex] ?? null;
  if (targetMaSoIndex !== -1) result[targetMaSoIndex] = sourceMaSoIndex === -1 ? null : row[sourceMaSoIndex] ?? null;

  // Cac cot DUNG TRUOC nhan/ma so (thuong la STT) cung can duoc canh lai -
  // truoc day bi BO SOT hoan toan (chi xu ly nhan/ma so + phan trailing),
  // khien STT LUON bi xoa thanh null moi khi 1 trang can canh lai cot. Hau
  // qua: isLikelySubtotalRow (dua vao STT rong = dong tong) hieu NHAM moi
  // dong chi tiet la dong tong, lam rong memberRowIndexes va bo sot kiem tra
  // cheo (vd nhom "Cong doanh thu hoat dong" cua MBS Q2/2026). Canh theo DAU
  // doan leading (STT luon sat truoc nhan/ma so) tuong tu cach canh trailing.
  const sourceLeadingEnd = sourceMaSoIndex === -1 ? sourceLabelIndex : Math.min(sourceLabelIndex, sourceMaSoIndex);
  const targetLeadingEnd = targetMaSoIndex === -1 ? targetLabelIndex : Math.min(targetLabelIndex, targetMaSoIndex);
  const sourceLeading = row.slice(0, sourceLeadingEnd);
  const targetLeadingSlots = Array.from({ length: targetLeadingEnd }, (_, i) => i);
  const nLead = Math.min(sourceLeading.length, targetLeadingSlots.length);
  targetLeadingSlots.slice(-nLead).forEach((slot, k) => {
    result[slot] = sourceLeading.slice(-nLead)[k];
  });

  const sourceTrailingStart = Math.max(sourceLabelIndex, sourceMaSoIndex) + 1;
  const targetTrailingStart = Math.max(targetLabelIndex, targetMaSoIndex) + 1;
  const sourceTrailing = row.slice(sourceTrailingStart);
  const targetTrailingSlots = Array.from({ length: targetLength - targetTrailingStart }, (_, i) => targetTrailingStart + i);
  const n = Math.min(sourceTrailing.length, targetTrailingSlots.length);
  // Lay N cot CUOI CUNG cua ca 2 ben (cot gia tri luon o cuoi) - neu 1 ben co
  // nhieu cot "giua" hon (vd Thuyet minh co o ben nay, khong co o ben kia),
  // phan du o DAU doan trailing se tu dong bi bo qua (van giu null) thay vi
  // lam lech cac cot gia tri that o cuoi.
  targetTrailingSlots.slice(-n).forEach((slot, k) => {
    result[slot] = sourceTrailing.slice(-n)[k];
  });

  return result;
}

// Chon bo cot CHUAN de gop cac bang con: lay bo cot XUAT HIEN NHIEU LAN NHAT
// (theo TEN da normalize), KHONG con lay bo "RONG NHAT" nhu truoc - da gap
// that CTCK (MBS 2026-07-11): 1 trang KQKD le OCR ra THEM 1 cot trong du thua
// (2 cot "" lien tiep thay vi 1, co le loi render trang cua Mistral) rong hon
// het cac trang con lai CUNG bang - neu lay "rong nhat" se chon NHAM bo cot
// LE nay lam chuan. Da xac nhan qua doi chieu that: bo cot LAP LAI nhieu lan
// nhat (vd 5-6 trang deu dung 1 kieu 5-cot) moi la bo cot CHUAN THAT SU cua ca
// bang, chi 1 trang le dung kieu khac la loi OCR cuc bo. Hoa nhau ve so lan
// (vd insurance Phan I/Phan II - moi ben CHI xuat hien 1 lan) thi uu tien bo
// RONG hon (giu dung hanh vi cu cho truong hop nay).
// SUA 2026-07-25 (xac nhan qua PVB/GKM/PSN that): bang BCDKT nhieu trang, tieu
// de cot ("TÀI SẢN"/"Mã số"/ngay thang) CHI lap lai o TRANG DAU MOI nua (TÀI
// SẢN/NGUỒN VỐN), cac trang TIEP NOI khong lap lai tieu de nen bo cot cua
// chung RONG HOAN TOAN ('','','','') - neu bang bi ngat qua NHIEU trang, so
// luong fragment "rong" nay de dang ap dao ve SO LAN xuat hien so voi 1-2
// fragment co tieu de THAT (chi xuat hien 1 lan/nua), khien "most common"
// (thuan theo count) chon NHAM bo cot rong lam chuan cho CA bang gop - xoa mat
// ten cot "Mã số" thuc su, lam valueColumnIndexes (khong con nhan ra cot Mã so
// qua ten) tinh NHAM cot Mã so la 1 cot GIA TRI (cong don ca ma so 411-420 vao
// tong "Von chu so huu", tao canh bao lech gia bia dat nhu "4155 khong khop
// 400"). Khac han truong hop MBS (them 1 cot RONG xen GIUA 1 bo cot co ten -
// do la 1 fragment LE, bat thuong, can giu logic "bo rong hon" cu de xu ly),
// o day CA BO cot deu rong tron ven - khong mang tin hieu gi de "danh doi"
// lay, nen uu tien BAT KY bo cot co it nhat 1 ten THAT truoc, chi quay ve so
// count/do dai nhu cu KHI khong con bo nao co ten (an toan, khong doi hanh vi
// cu cho truong hop do).
function isAllBlankColumns(columns: string[]): boolean {
  return columns.every((c) => !c || !c.trim());
}

function mostCommonColumns(tables: ParsedTable[]): { columns: string[]; labelIndex: number; maSoIndex: number } {
  const counts = new Map<string, { count: number; columns: string[]; labelIndex: number; maSoIndex: number }>();
  for (const table of tables) {
    const key = table.columns.map((c) => normalizeLabelText(c)).join('|');
    const existing = counts.get(key);
    if (existing) existing.count++;
    else counts.set(key, { count: 1, columns: table.columns, labelIndex: table.labelIndex, maSoIndex: table.maSoIndex });
  }
  const allEntries = [...counts.values()];
  const namedEntries = allEntries.filter((entry) => !isAllBlankColumns(entry.columns));
  const candidates = namedEntries.length > 0 ? namedEntries : allEntries;

  let best: { count: number; columns: string[]; labelIndex: number; maSoIndex: number } = {
    count: 0,
    columns: candidates[0].columns,
    labelIndex: candidates[0].labelIndex,
    maSoIndex: candidates[0].maSoIndex,
  };
  for (const entry of candidates) {
    if (entry.count > best.count || (entry.count === best.count && entry.columns.length > best.columns.length)) {
      best = entry;
    }
  }
  return { columns: best.columns, labelIndex: best.labelIndex, maSoIndex: best.maSoIndex };
}

// TT99/2025 buoc mot so doanh nghiep cong bo CA mau "Q-02x" (rieng cho ky Quy,
// co ca cot Quy LAN cot Luy ke) LAN mau "B02-DN" chuan (ky giua nien do, CHI co
// cot Luy ke) cho CUNG 1 bao cao KQKD - xac nhan qua markdown that TTS/TIS/IFS
// Q2/2026. 2 bang nay lap lai GAN NHU TOAN BO cung 1 danh sach chi tieu (tu
// "Doanh thu ban hang" den "Loi nhuan sau thue"), khac nhau o SO COT gia tri.
// Neu gop chung nhu 2 NUA bo sung that cua 1 bang (vd BCDKT tach TAI SAN/NGUON
// VON qua trang) bang flatMap, cac dong TRUNG TEN gay: (1) du lieu hien trong
// Excel co hang chuc dong lap/rac; (2) findRowIndexByContentMarkers (uu tien
// "khop cuoi cung" de xu ly rac dau/cuoi bang - xem statement-shared.ts) co
// the chon nham dong cua bang IT COT hon (cac cot con thieu = null) lam
// target/term, gay canh bao sai "X khong khop X" du du lieu goc hoan toan
// dung (xac nhan qua TTS/TIS that: dong "Loi nhuan gop" bi doc thanh 0 vi
// khop nham vao ban sao chi co cot Luy ke).
//
// Phan biet voi 2 NUA bo sung THAT (TAI SAN/NGUON VON, Phan I/Phan II bao
// hiem...) qua TY LE NHAN TEN CHI TIEU TRUNG NHAU: 2 nua bo sung that gan nhu
// khong co ten chung nhau (moi nua mo ta 1 tap chi tieu khac nhau hoan toan),
// trong khi 2 ban sao cua CUNG 1 bao cao lap lai da so ten. Day la tin hieu
// CAU TRUC (dua vao NOI DUNG chi tieu, khong dua vao ten mau bieu/tu khoa rieng
// cua tung thong tu) nen ap dung chung cho ca 4 loai bang, khong rieng KQKD.
function normalizedRowLabelSet(table: ParsedTable): Set<string> {
  const labels = new Set<string>();
  for (const row of table.rows) {
    const raw = row[table.labelIndex];
    if (typeof raw !== 'string') continue;
    const normalized = normalizeGroupLabelForContentMatch(raw);
    if (normalized) labels.add(normalized);
  }
  return labels;
}

function dropRedundantDuplicateTables(tables: ParsedTable[]): ParsedTable[] {
  // Bang co continuationKey da duoc xac nhan CHAC CHAN la phan tiep cua 1
  // bang khac qua tieu de "(Tiếp theo)" that - khong xet trung o day, luon
  // giu lai nguyen ven.
  const candidateIdx = tables.map((_, idx) => idx).filter((idx) => tables[idx].continuationKey === undefined);
  if (candidateIdx.length < 2) return tables;

  // 1 bang bi ngat trang (page break) co the tach thanh NHIEU bang markdown
  // rieng ma KHONG co tieu de "(Tiếp theo)" (xac nhan qua TTS that: KQKD 23
  // dong tach thanh 2 bang 17+6 dong o 2 trang, khong co continuationKey) -
  // so sanh TUNG fragment rieng le voi bang trung lap se KHONG vuot nguong
  // (moi fragment chi mang 1 phan nho danh sach chi tieu). Nhom cac bang
  // CUNG so cot lai truoc (fragment cua 1 bang giu nguyen so cot qua cac
  // trang), dung UNION nhan cua ca nhom de so sanh trung lap.
  const clusters = new Map<number, number[]>(); // columns.length -> danh sach idx (vao `tables`)
  for (const idx of candidateIdx) {
    const key = tables[idx].columns.length;
    const arr = clusters.get(key) ?? [];
    arr.push(idx);
    clusters.set(key, arr);
  }
  const clusterKeys = [...clusters.keys()];
  const clusterLabelSets = clusterKeys.map((key) => {
    const set = new Set<string>();
    for (const idx of clusters.get(key)!) for (const label of normalizedRowLabelSet(tables[idx])) set.add(label);
    return set;
  });

  const droppedClusterKeys = new Set<number>();
  for (let x = 0; x < clusterKeys.length; x++) {
    if (droppedClusterKeys.has(x)) continue;
    for (let y = x + 1; y < clusterKeys.length; y++) {
      if (droppedClusterKeys.has(y)) continue;
      const a = clusterLabelSets[x];
      const b = clusterLabelSets[y];
      if (a.size === 0 || b.size === 0) continue;
      let shared = 0;
      for (const label of a) if (b.has(label)) shared++;
      const overlapRatio = shared / Math.min(a.size, b.size);
      // Nguong cao (60%+, toi thieu 3 chi tieu trung) - chi bat cac truong hop
      // trung lap RO RANG, tranh loai oan 2 nua bo sung that tinh co chung 1-2
      // ten chi tieu pho bien.
      if (shared < 3 || overlapRatio < 0.6) continue;
      // La 2 ban sao cua cung 1 bao cao - giu cluster co nhieu cot gia tri
      // hon (sieu tap thong tin, xac nhan qua TTS/TIS/IFS: mau Q-02x luon co
      // ca Quy LAN Luy ke, mau B02-DN chi co Luy ke).
      const loser = clusterKeys[x] >= clusterKeys[y] ? y : x;
      droppedClusterKeys.add(loser);
    }
  }
  if (droppedClusterKeys.size === 0) return tables;
  const droppedIdx = new Set<number>();
  droppedClusterKeys.forEach((x) => clusters.get(clusterKeys[x])!.forEach((idx) => droppedIdx.add(idx)));
  return tables.filter((_, idx) => !droppedIdx.has(idx));
}

// Chuan hoa markdown Mistral tra ve thanh dang van ban ma lib/export/pdf.ts da
// ky vong cho phan "Toan van bao cao" (xem drawNotesTableLine): dong dang bang
// la "nhan | gia_tri1 | gia_tri2" - KHONG co dau "|" o dau/cuoi dong (khac voi
// markdown chuan cua Mistral, luon co "|" bao quanh ca 2 dau).
export function cleanMarkdownForPdfText(markdown: string): string {
  return markdown
    .split(/\r?\n/)
    .filter((line) => !/^!\[img-\d+\.\w+\]/.test(line.trim())) // bo dong placeholder anh (khong co du lieu anh that, include_image_base64: false)
    .map((line) => {
      let cleaned = line.replace(/\*\*/g, '').replace(/^#+\s*/, '');
      const trimmed = cleaned.trim();
      if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
        const cells = trimmed
          .slice(1, -1)
          .split('|')
          .map((c) => c.trim());
        if (cells.every((c) => /^:?-+:?$/.test(c) || c === '')) return ''; // dong phan cach bang markdown ("| --- | --- |")
        cleaned = cells.join(' | ');
      }
      return cleaned;
    })
    .join('\n');
}
