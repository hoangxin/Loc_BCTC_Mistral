import type { BusinessType } from './business-type';
import { findRevenueRow } from './export/validate-statements';
import {
  normalizeLabelText,
  valueColumnIndexes,
  findLabelColumnIndex,
  findRowByLabel,
  findArithmeticTotalRow,
  compareHeaderRecency,
  type FinancialStatements,
  type StatementTable,
  type UnreliableCells,
} from './export/statement-shared';

export interface AnalysisRow {
  label: string;
  percentChange: number | null;
  tier: 'level1' | 'level2' | null;
  // true khi 1 trong cac o nguon (ky nay/ky truoc) cua chi tieu nay van con
  // sai kiem tra cheo tong nhom KQKD SAU KHI DA RETRY het so lan cho phep (xem
  // extractWithGroupCheckRetry, lib/export/financial-statements.ts) - khac voi
  // percentChange === null thong thuong (khong tim thay dong/o trong that su):
  // o day CO doc duoc so nhung khong dang tin (co the do OCR gop/bia dong) -
  // percentChange bi ep ve null de tranh hien so SAI TRONG NHU DUNG, UI/export
  // can hien thi CANH BAO rieng cho truong hop nay thay vi "—" thong thuong.
  unreliable: boolean;
  // So lieu THO (VND, chua lam tron) dung de tinh percentChange - them
  // 2026-07-21 (yeu cau nguoi dung) de UI hien tooltip "kỳ này/kỳ trước" khi
  // hover o highlight vang, thay vi chi thay % ma khong biet so goc. LUON lay
  // tu gia tri OCR doc duoc (null neu khong tim thay dong/o), KHONG bi ep ve
  // null khi unreliable=true nhu percentChange - o do CHI ap dung cho suy
  // luan % (co the sai do OCR gop/bia dong), khong xoa mat chinh so da doc
  // duoc; UI hien tai chi dung 2 truong nay cho cac o co tier (khong bao gio
  // la unreliable, xem ReportsSummaryTable.tsx) nen khong xung dot.
  currentValue: number | null;
  priorValue: number | null;
}

interface Thresholds {
  level1: number;
  level2: number;
}

type Row = (string | number | null)[];
type RowFinder = (table: StatementTable) => Row | null;

interface MetricDef {
  label: string;
  statement: 'balanceSheet' | 'incomeStatement' | 'offBalanceSheet';
  // 1 finder (chi tieu don), hoac 2 (gop ngan+dai han) - null neu BAT KY
  // finder nao khong tim thay dong => ca chi tieu tra ve null (khong doan
  // bua tu 1 phan du lieu).
  finders: RowFinder[];
  thresholds: Thresholds | null;
}

const BCDKT_THRESHOLDS: Thresholds = { level1: 20, level2: 40 };

// Tim theo TEN CHI TIEU (khong phai ma so) - xem comment chi tiet o
// findRowByLabel (lib/export/statement-shared.ts) ve ly do KHONG con dung ma
// so lam khoa chinh: da xac nhan (2026-07-08, doi chieu that SJ1/Thong tu 200
// vs IDV/Thong tu 99) ma so BI DICH CHUYEN hang loat giua 2 thong tu (vd ma
// 230 tu "Bat dong san dau tu" (TT200) doi thanh "Tai san sinh hoc dai han"
// (TT99, chen nhom moi) - tra ma so vo dieu kien se ra SO SAI NHUNG TRONG HOP
// LE. Ten chi tieu (theo VAS) KHONG doi giua 2 thong tu, chi co SO THU TU la
// doi - dung lam khoa on dinh hon nhieu.
function byLabel(include: string[], exclude: string[] = [], preferSubtotal = false): RowFinder {
  return (table) =>
    findRowByLabel(
      table,
      (label) => include.every((m) => label.includes(m)) && !exclude.some((m) => label.includes(m)),
      { preferSubtotal }
    );
}

// Nhu byLabel, nhung nhan NHIEU CACH VIET khac nhau cho CUNG 1 chi tieu
// (khop 1 trong cac cach viet la du - OR, khac voi finders[] cua MetricDef
// von CONG DON nhieu chi tieu KHAC NHAU lai voi nhau). Sua 2026-07-15 (phan
// hoi nguoi dung, xac nhan qua MIG): "Loi nhuan (gop) hoat dong tai chinh"
// bi thieu chi vi MIG bo chu "gop" - cac cong ty KHONG luon dung dung tung
// chu nhu ban mau Thong tu, mot tu don le (vd "gop") co the co hoac khong co
// tuy cong ty/tuy dong trong CUNG 1 bao cao. Thay vi viet lai include[] moi
// lan gap 1 bien the, liet ke het cac cach viet DA BIET o day - khong dung
// fuzzy/edit-distance (de khop nham dong khac hoan toan), chi la 1 danh sach
// tuong minh nhu cac noi khac trong file da lam (vd KNOWN_EQUITY_DIRECT_CHILD_CONTENT).
function byLabelAny(variants: string[], exclude: string[] = []): RowFinder {
  return (table) =>
    findRowByLabel(table, (label) => variants.some((v) => label.includes(v)) && !exclude.some((m) => label.includes(m)));
}

// CHI dung cho 2 chi tieu bao hiem "Tong CP HDKDBH"/"CP QLDN": mau KQKD bao
// hiem (B02a-DNPNT) co CUNG 1 dong (cung ten, cung ma so goc) xuat hien LAP
// LAI o "Phan I - tong hop" (gia tri AM, dang khoan tru trong cong thuc) VA
// "Phan II - chi tiet theo hoat dong" (gia tri DUONG, dang tong chi phi doc
// lap) - da xac nhan qua doi chieu that bao cao Bao hiem NN&PTNT Q1/2026
// 2026-07-10. byLabel thuong (lay dong KHOP DAU TIEN) se an nham dong Phan I
// (sai dau %), vi Phan I LUON dung TRUOC Phan II trong mau nay (thu tu co
// dinh theo Thong tu 232/2012/TT-BTC) - lay dong khop CUOI CUNG de chac chan
// ra dong Phan II (duong). KHONG dung ham nay cho cac chi tieu khac (vd "Phi
// nhuong tai BH") vi o do dong CHA luon dung TRUOC dong con "Trong do:" -
// khop dau tien moi la dong dung, khop cuoi se an nham vao dong con.
function byLabelLast(include: string[], exclude: string[] = []): RowFinder {
  return (table) => {
    const labelIndex = findLabelColumnIndex(table.columns, table.rows);
    let result: Row | null = null;
    for (const row of table.rows) {
      const label = row[labelIndex];
      if (typeof label !== 'string') continue;
      const normalized = normalizeLabelText(label);
      if (include.every((m) => normalized.includes(m)) && !exclude.some((m) => normalized.includes(m))) {
        result = row;
      }
    }
    return result;
  };
}

// Danh cho 1 khai niem duoc DIEN DAT KHAC HAN nhau giua cac cong ty chung
// khoan (khac han insurance/other, noi cung 1 Thong tu nen chi lech vai tu -
// da xac nhan qua doi chieu that SSI/MBS 2026-07-11, vd dong "Lo tu cac tai
// san tai chinh FVTPL" cua SSI ghi dung tat "FVTPL" ngay trong ten, con MBS
// lai bo han tu viet tat nay o dong cha, chi con trong dong con). Thu tung bo
// include theo THU TU, tra ve dong KHOP DAU TIEN cua BO DAU TIEN CO KHOP -
// khong tron cac bo include lai voi nhau (tranh 1 bo qua long leo vo tinh
// khop nham dong khac).
function byLabelAnyOf(variants: string[][], exclude: string[] = []): RowFinder {
  return (table) => {
    for (const include of variants) {
      const row = findRowByLabel(table, (label) => include.every((m) => label.includes(m)) && !exclude.some((m) => label.includes(m)));
      if (row) return row;
    }
    return null;
  };
}

// SUA 2026-07-15 (theo phan hoi nguoi dung, sau bug MCH Q1/2026): cac chi
// tieu BCDKT "gop ngan+dai han" TRUOC DAY tim theo TEN CO hau to "ngan
// han"/"dai han" trong CHINH nhan dong (vd "PHAI TRA NGUOI BAN NGAN HAN") -
// SAI nguyen tac: MCH ghi "Phải trả người bán" (KHONG lap lai chu "ngan han")
// nhung dong nay VAN LA ngan han, vi no NAM O DOAN "A. Tài sản ngắn hạn"/"Nợ
// ngắn hạn" cua bang - giong het cach 1 nguoi doc BCTC THAT phan biet (doc VI
// TRI trong bang, khong doi hoi nhan phai nhac lai tu "ngan han"). Sua dung
// nguyen tac nay: tim theo TEN CHI TIEU GOC (khong hau to) nhung KHOANH VUNG
// tim kiem theo VI TRI - giua 2 moc TEN da biet (vd "Tài sản ngắn hạn" ->
// "Tài sản dài hạn" cho phia tai san, "Nợ ngắn hạn" -> "Nợ dài hạn" cho phia
// no phai tra) - CHINH DOAN chua dong do (khong phai nhan cua no) quyet dinh
// no la ngan han hay dai han. Day KHONG PHAI dua vao ma so/STT (van cam theo
// CLAUDE.md) - la vi tri TUONG DOI so voi 2 moc duoc xac dinh boi TEN, giong
// y het co che childrenBetween da dung o validate-statements.ts.
function findSectionBoundaryIndex(table: StatementTable, marker: string, exclude: string[] = []): number {
  const labelIndex = findLabelColumnIndex(table.columns, table.rows);
  return table.rows.findIndex((row) => {
    const label = row[labelIndex];
    if (typeof label !== 'string') return false;
    const normalized = normalizeLabelText(label);
    return normalized.includes(marker) && !exclude.some((m) => normalized.includes(m));
  });
}

// `markers`: TAT CA phai co mat trong nhan (nhu byLabel), KHONG doi hoi lien
// tiep - can thiet vi tinh tu bo sung ("ngan han"/"dai han") co the CHEN VAO
// GIUA cum tu chinh o 1 so cong ty thay vi noi them o cuoi (xac nhan qua PNJ/
// PVP that 2026-07-15, sau khi sua nham "Phai thu ngan han khach hang" thanh
// 1 cum lien tiep "PHAI THU CUA KHACH HANG" - PNJ/PVP ghi "Phải thu NGẮN HẠN
// của khách hàng", "ngan han" nam GIUA "phai thu" va "cua khach hang" nen 1
// cum lien tiep khong con la substring nua, lam ca 2 bao cao nay bi null oan,
// mac du truoc do dang chay dung).
//
// `exclude` (them 2026-10-22): loai dong KHONG duoc tinh du nam dung trong
// doan - can cho cac chi tieu co dong "Du phong ..." mang CUNG cum tu voi
// chinh chi tieu (vd "Du phong dau tu nam giu den ngay dao han dai han (*)"),
// vi ham nay tra ve dong KHOP DAU TIEN nen khong co gi dam bao dong du phong
// luon nam SAU dong goc trong moi bao cao.
function byLabelInRange(markers: string[], startIdx: number, endIdx: number, exclude: string[] = []): RowFinder {
  return (table) => {
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null;
    const labelIndex = findLabelColumnIndex(table.columns, table.rows);
    for (let i = startIdx + 1; i < endIdx; i++) {
      const label = table.rows[i][labelIndex];
      if (typeof label !== 'string') continue;
      const normalized = normalizeLabelText(label);
      if (markers.every((m) => normalized.includes(m)) && !exclude.some((m) => normalized.includes(m))) return table.rows[i];
    }
    return null;
  };
}

// Doan "Tai san ngan han"/"Tai san dai han" - khoanh vung boi 3 moc TEN (khong
// "KHAC", tranh khop nham dong "Tai san ngan han khac"/"Tai san dai han khac"
// lam moc): "Tài sản ngắn hạn" -> "Tài sản dài hạn" -> "Tổng cộng tài sản".
function byLabelInAssetSection(markers: string[], section: 'short' | 'long', exclude: string[] = []): RowFinder {
  return (table) => {
    const shortStart = findSectionBoundaryIndex(table, 'TAI SAN NGAN HAN', ['KHAC']);
    const longStart = findSectionBoundaryIndex(table, 'TAI SAN DAI HAN', ['KHAC']);
    const totalIdx = findSectionBoundaryIndex(table, 'TONG CONG TAI SAN');
    const endIdx = totalIdx === -1 ? table.rows.length : totalIdx;
    return section === 'short'
      ? byLabelInRange(markers, shortStart, longStart, exclude)(table)
      : byLabelInRange(markers, longStart, endIdx, exclude)(table);
  };
}

// Doan "No ngan han"/"No dai han" - tuong tu byLabelInAssetSection. Fallback
// moc cuoi ve "Von chu so huu" khi cong ty KHONG co doan "No dai han" rieng
// (No phai tra chi gom toan bo No ngan han, khong co no dai han nao) - khi do
// startIdx===endIdx cho phia "long", byLabelInRange tu tra null (dung, vi
// khong co gi trong doan rong).
function byLabelInLiabilitySection(markers: string[], section: 'short' | 'long'): RowFinder {
  return (table) => {
    const shortStart = findSectionBoundaryIndex(table, 'NO NGAN HAN', ['KHAC']);
    const equityStart = findSectionBoundaryIndex(table, 'VON CHU SO HUU');
    const endIdx = equityStart === -1 ? table.rows.length : equityStart;
    const longStartRaw = findSectionBoundaryIndex(table, 'NO DAI HAN', ['KHAC']);
    const longStart = longStartRaw === -1 ? endIdx : longStartRaw;
    return section === 'short' ? byLabelInRange(markers, shortStart, longStart)(table) : byLabelInRange(markers, longStart, endIdx)(table);
  };
}

// Dong tien (ma 110). HAG/ACG/BTS/GMX/HNG/ST8/TNH/VHC... that (2026-12-14):
// cong ty KHONG co khoan tuong duong tien nao ghi muc 110 TRONG KHONG la
// "Tiền" (HAG Q2/2026: "I. Tiền | 110"), nen marker
// 'TIEN VA CAC KHOAN TUONG DUONG TIEN' khong khop dong nao va chi tieu "Tien"
// bi THIEU HAN phan tien that (HAG: 1.243.494.285, chi con lai phan dau tu
// ngan han) - sumFindersAtColumn BO QUA finder khong tim thay dong nen con so
// sai van hien ra nhu binh thuong, khong co canh bao gi.
//
// KHONG dung byLabel(['TIEN']) duoc: `.includes()` se khop ca "Các khoản
// tương đương tiền", "Người mua trả tiền trước"... Phai khop CHINH XAC sau
// khi bo tien to STT.
//
// Giu NGUYEN tang khop cu (`.includes` ten day du) va chi THEM nhanh khop
// chinh xac ten tran, noi bang OR: bao cao binh thuong co CA 2 dong
// ("I. Tiền và các khoản tương đương tiền" roi "1. Tiền") thi findRowByLabel
// tra matches[0] = dong NHOM dung nhu truoc (dong tong luon dung TRUOC dong
// con), nen hanh vi hien tai khong doi; bao cao kieu HAG gio khop duoc dong
// nhom thay vi khong khop gi.
//
// Chi ap cho OTHER_METRICS (DN thuong - toan bo 21 bao cao do duoc deu la
// 'other'). INSURANCE_METRICS/SECURITIES_METRICS cung dung marker nay o dong
// 531/679 nhung CHUA do tren corpus (bao hiem 19 dong, CTCK 7 dong co nhan
// tran "Tien"), va o mau CTCK "Tiền" con la dong CON cua container "Tài sản
// tài chính" - de nguyen, khong nhan bua.
// Tien to co the gap: so thu tu La Ma/chu/so, dau sao in dam cua markdown
// ("*I. Tiền...*"), gach dau dong, bullet. Sau khi bo het, dong NHOM (ma 110)
// bat dau bang chinh chu "TIEN", con dong CON ma 112 bat dau bang "CAC KHOAN"
// - day la dau hieu CAU TRUC de phan biet 2 cap, khong phai doan theo so thu tu.
// BAT BUOC it nhat 1 dau phan cach NGAY SAU so thu tu - y het chu y thiet ke o
// isKnownBalanceSheetLevel1Label (xem comment "da phat hien qua PHS that"):
// neu cho phep KHONG can dau phan cach thi nhanh [A-Z] se an mat chu dau cua
// chinh tu "TIEN" ("TIEN" -> "IEN"), lam hong nhanh so khop ten tran. Da dinh
// dung bay nay 1 lan khi viet ham nay (VHC Q3 mat 2.028 ty tien).
const CASH_LABEL_PREFIX = /^[*••\-\s]*(?:(?:[IVXLCDM]+|[A-Z]|\d+(?:\.\d+)*)[.\/)\-,:]+\s*)?/;

function stripCashLabelPrefix(label: string): string {
  return label.replace(CASH_LABEL_PREFIX, '').replace(/\*+$/, '').trim();
}

function findTienVaTuongDuongTien(table: StatementTable): Row | null {
  return findRowByLabel(table, (label) => {
    // Nhanh 1 - GIU NGUYEN tang khop cu, de khong the hoi quy bao cao nao dang chay dung
    if (label.includes('TIEN VA CAC KHOAN TUONG DUONG TIEN')) return true;
    const body = stripCashLabelPrefix(label);
    // Nhanh 2 - cac bien the ten ma 110 do duoc tren corpus ma marker cu truot:
    // "I. Tiền và tương đương tiền" (thieu "cac khoan", 15 lan - SED), "I. Tiền,
    // các khoản tương đương tiền" (dau phay thay chu "va", 2 lan), "I.Tiền các
    // khoản tương đương tiền" (thieu chu "va", 2 lan). Doi hoi nhan BAT DAU bang
    // "TIEN" nen 1.345+ dong con ma 112 ("2. Các khoản tương đương tiền") KHONG
    // bi khop.
    if (body.startsWith('TIEN') && body.includes('TUONG DUONG TIEN')) return true;
    // Nhanh 3 - ten TRAN "Tiền" (DN khong co khoan tuong duong nao)
    return body === 'TIEN';
  });
}

// "- Nguyen gia" la dong CON, nhan lap lai GIONG HET nhau duoi MOI nhom TSCD
// (huu hinh/vo hinh/thue tai chinh) va BDS dau tu - khong the tim rieng bang
// ten (nhan qua chung chung). Tim dong cha "Tai san co dinh huu hinh" (nhan
// duy nhat, khong lap) truoc, roi lay DUNG dong ngay sau no (thu tu "Nguyen
// gia" luon nam sat duoi dong cha trong ca 2 thong tu - da verify SJ1 va IDV).
function findNguyenGiaTscdHuuHinh(table: StatementTable): Row | null {
  const labelIndex = findLabelColumnIndex(table.columns, table.rows);
  const parentIndex = table.rows.findIndex((row) => {
    const label = row[labelIndex];
    return typeof label === 'string' && normalizeLabelText(label).includes('TAI SAN CO DINH HUU HINH');
  });
  if (parentIndex === -1) return null;
  const childRow = table.rows[parentIndex + 1];
  if (!childRow) return null;
  const childLabel = childRow[labelIndex];
  if (typeof childLabel !== 'string' || !normalizeLabelText(childLabel).includes('NGUYEN GIA')) return null;
  return childRow;
}

// DT thuan hay bi viet tat "DT thuan", VA can fallback ma so 10 (vi tri KHONG
// doi giua TT200/TT99, da verify) cho truong hop OCR chep khac thuong - dung
// lai chinh xac logic da kiem chung cua validate-statements.ts, khong viet
// lai lan 2 (xem findRevenueRow o do).
const findDoanhThuThuan: RowFinder = (table) => findRevenueRow(table);

// SUA 2026-08-07 (phan hoi nguoi dung, xac nhan qua VNZ that): "LNST" hien
// tren tab Ket qua PHAI la LNST cua co dong cong ty me (NPATMI) - day la cach
// hieu pho bien khi noi "LNST" 1 co phieu (co so tinh EPS, khop cach
// Vietstock/CafeF hien thi), KHONG phai LNST hop nhat TONG (gom ca phan cua
// co dong khong kiem soat). Bao cao Hop nhat co CA 2 dong rieng - "Loi nhuan
// (lo) sau thue TNDN" (tong) VA "Loi nhuan sau thue cua co dong cong ty me"
// (phan cong ty me, VNZ that: 477 ty vs dong tong 466 ty) - uu tien dong
// "cua cong ty me" khi co, CHI fallback ve dong tong khi khong tim thay dong
// nay (bao cao Rieng le - khong tach co dong thieu so, dong tong DA CHINH LA
// LNST cua chu so huu duy nhat, khong co gi sai khi dung no). Tai dung 2 bien
// the wording da xac minh qua corpus that o SECURITIES_METRICS "LNST Công Ty
// Mẹ" (["LOI NHUAN","PHAN BO","CHU SO HUU"] / ["LOI NHUAN SAU THUE","CO
// DONG","CONG TY ME"]) thay vi doan lai tu dau.
// THU 2026-10-20 ROI BO (ghi lai de khong ai thu lai ma khong biet ket qua):
// da thu noi long ve `label.includes('LOI NHUAN SAU THUE') && label.includes('CONG TY ME')`
// (bo yeu cau co chu 'CO DONG') de bat them bien the "Lợi nhuận sau thuế của
// CÔNG TY MẸ" - HIO/SPC viet kieu nay nen dong NPATMI that bi bo sot, roi ve
// dong TONG. Chay regression toan corpus (scripts/_debug-corpus-regression-2026-10-20.ts,
// 1.213 bao cao): LAM DOI LNST cua 298 bao cao, trong do co nhung truong hop
// TE DI RO RANG (vd ACC Q2/2026: 1.245.824.446 -> 0) - noi long lam
// findRowByLabel co nhieu dong khop hon nen findArithmeticTotalRow chon ra
// dong khac han. KHONG danh doi 298 thay doi chua kiem chung lay 2 bao cao.
// Can 1 cach khoanh vung chat hon (vd chi xet trong cap dong 61/62 lien nhau)
// truoc khi dung lai - chua lam.
function findLnstCongTyMe(table: StatementTable): Row | null {
  const parentRow =
    findRowByLabel(table, (label) => label.includes('LOI NHUAN') && label.includes('PHAN BO') && label.includes('CHU SO HUU')) ??
    findRowByLabel(table, (label) => label.includes('LOI NHUAN SAU THUE') && label.includes('CO DONG') && label.includes('CONG TY ME'));
  // SUA 2026-10-22 (xac nhan qua BXH that): bao cao RIENG LE/Chung van in DU
  // 2 dong con "Loi nhuan sau thue cua co dong thieu so" (61) va "... co dong
  // cong ty me" (62) theo mau, nhung DE TRONG ca 2 (khong co cong ty con nen
  // khong tach) - dong 62 TON TAI nen uu tien NPATMI o tren bat dung no roi
  // tra ve 1 dong RONG, lam LNST hien = 0 du bao cao co lai 297.708.208 o
  // dong tong (60). Chi uu tien dong "cong ty me" khi no THUC SU co so lieu;
  // dong rong thi di tiep xuong dong tong nhu bao cao Rieng le binh thuong.
  // (KHAC voi lan thu 2026-10-20 da bo o tren: cho nay KHONG noi long dieu
  // kien KHOP NHAN - chi them kiem tra dong tim duoc co gia tri hay khong.)
  // Phai dung `typeof === 'number'`, KHONG dung numericValue(): theo quy uoc da
  // chot cua project, numericValue(o trong/"-") = 0 (xem comment o do) nen moi
  // dong - ke ca dong RONG TOAN BO - deu "co gia tri". O day can dung tin hieu
  // "co o SO THAT hay khong" moi phan biet duoc dong 62 de trong voi dong 62
  // thuc su bang 0.
  const hasValue = (row: Row) => valueColumnIndexes(table).some((i) => typeof row[i] === 'number');
  if (parentRow && hasValue(parentRow)) return parentRow;
  const totalRow = findRowByLabel(
    table,
    (label) =>
      (label.includes('LOI NHUAN SAU THUE') || label.includes('LOI NHUAN THUAN SAU THUE') || label.includes('NET PROFIT AFTER TAX')) &&
      !label.includes('CO DONG') &&
      !label.includes('ATTRIBUTABLE')
  );
  return totalRow ?? parentRow;
}

// 22 chi tieu tang truong nguoi dung yeu cau (2026-07-08, them "DT Chua Thuc
// Hien" 2026-08-17), danh cho
// businessType === 'other' (doanh nghiep thuong, Thong tu 200/2014 hoac
// 99/2025). Cac cot BCDKT gop ca ngan+dai han khi nguoi dung yeu cau gop (vd
// "Trả trước người bán" = NH + DH) - CA 2 finder phai tim thay thi moi cong,
// thieu 1 ben la tra null (xem sumFindersAtColumn duoi).
const OTHER_METRICS: MetricDef[] = [
  // MO RONG 2026-10-22 (yeu cau nguoi dung): "Tien" = Tien va tuong duong tien
  // + Dau tu tai chinh NGAN HAN + "Dau tu nam giu den ngay dao han" DAI HAN.
  // Ly do: tien gui co ky han tren 12 thang ban chat van la tien gui, chi khac
  // ky han - khong cong vao thi 1 cong ty chuyen tien gui tu <12 thang sang
  // >12 thang se bi hien nhu "tien bay hoi" du khong he rut ra.
  //
  // Dung byLabelInAssetSection(...,'long') de khoanh dung doan "Tai san dai
  // han" (dong ngan han CUNG TEN da nam trong "Dau tu tai chinh ngan han" o
  // tren, cong lan nua la dem 2 lan), va loai dong "Du phong dau tu nam giu
  // den ngay dao han" (dong contra, gia tri am).
  //
  // Marker ['DAU TU','DEN NGAY DAO HAN'] (khong doi hoi chu "NAM GIU") de bat
  // ca 3 cach viet co that trong corpus: "Dau tu nam giu den ngay dao han dai
  // han", "Cac khoan dau tu nam giu den ngay dao han", "Chung khoan dau tu giu
  // den ngay dao han".
  //
  // THU HEP LAI 2026-12-14 (quyet dinh nguoi dung): BO phan "HTM dai han",
  // "Tien" chi con = Tien va tuong duong tien + Dau tu tai chinh NGAN HAN.
  // Ly do: Thong tu 99/2025 BO 2 dong "Phai thu ve cho vay ngan han" (ma 135)
  // va "...dai han" (ma 215), GOP cac khoan cho vay theo khe uoc vao chinh
  // dong "Dau tu nam giu den ngay dao han" (TK 128). Tuc dong HTM dai han
  // gio KHONG con thuan tien gui ky han nhu luc dat dinh nghia 2026-10-22
  // nua, ma lan ca tien DA CHO VAY: VPL co 25.961 ty cho ben lien quan vay
  // nam trong do (98% gia tri dong), NVL thi tien gui chi chiem 0,9% trong
  // 29.915 ty. Toan thi truong khoang 191 nghin ty chuyen tu phai thu sang
  // dong dau tu trong nam 2026. Cong vao "Tien" la dem tien da cho vay nhu
  // tien mat, va nguong canh bao tren chi tieu nay lech theo.
  //
  // Nguoi dung nhan dinh (2026-12-14): cac khoan cho vay thuong duoc de o
  // "Dau tu nam giu den ngay dao han DAI HAN", nen bo ve dung phan ngan han.
  // Tach rieng phan cho vay khoi phan tien gui thi phai doc THUYET MINH, ma
  // pipeline chi OCR 3 bang chinh - khong lam duoc o tang nay.
  //
  // Code cu giu lai duoi dang comment (quy uoc du an - xem
  // feedback_keep_superseded_code_commented trong bo nho) de khoi phuc duoc
  // neu sau nay doc duoc thuyet minh va tach duoc 2 phan:
  //   byLabelInAssetSection(['DAU TU', 'DEN NGAY DAO HAN'], 'long', ['DU PHONG']),
  {
    label: 'Tiền',
    statement: 'balanceSheet',
    finders: [findTienVaTuongDuongTien, byLabel(['DAU TU TAI CHINH NGAN HAN'])],
    thresholds: BCDKT_THRESHOLDS,
  },
  // SUA 2026-07-15 (theo yeu cau nguoi dung - dinh nghia truoc do "chi ngan
  // han" la NHAM, chinh xac phai la TONG phai thu khach hang ngan+dai han):
  // doi ten bo het "ngan han" khoi nhan, cong ca 2 doan (giong cach "Tra truoc
  // nguoi ban" da lam) - doan "dai han" tra ve null neu cong ty khong co dong
  // "Phai thu dai han cua khach hang" (hiem gap), sum tu dong chi tinh phan
  // ngan han, khong sai khac gi so voi truoc doi voi cac bao cao da xac nhan
  // (PNJ/PVP/MCH deu khong co phai thu dai han khach hang).
  {
    label: 'Phải thu khách hàng',
    statement: 'balanceSheet',
    finders: [byLabelInAssetSection(['PHAI THU', 'KHACH HANG'], 'short'), byLabelInAssetSection(['PHAI THU', 'KHACH HANG'], 'long')],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Trả trước người bán',
    statement: 'balanceSheet',
    finders: [byLabelInAssetSection(['TRA TRUOC CHO NGUOI BAN'], 'short'), byLabelInAssetSection(['TRA TRUOC CHO NGUOI BAN'], 'long')],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Phải thu khác',
    statement: 'balanceSheet',
    finders: [byLabel(['PHAI THU NGAN HAN KHAC']), byLabel(['PHAI THU DAI HAN KHAC'])],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Tồn kho',
    statement: 'balanceSheet',
    finders: [byLabel(['HANG TON KHO'], [], true)],
    thresholds: BCDKT_THRESHOLDS,
  },
  // THEM 2026-12-14 (yeu cau nguoi dung, nguong highlight dat GIONG "Ton kho").
  // Thong tu 99/2025 TACH vat nuoi/cay trong RA KHOI "Hang ton kho", chuyen
  // sang 2 muc rieng: "Tài sản sinh học ngắn hạn" (ma 150, trong TS ngan han)
  // va "Tài sản sinh học dài hạn" (ma 230, trong TS dai han). Hau qua neu
  // khong co chi tieu nay: BAF co hang ton kho 2.726 ty cuoi 2025 xuong 454 ty
  // o Q3/2026 - nhin nhu sut 83% trong khi thuc chat 2.392 ty dan heo thit
  // chuyen sang muc moi, va bang bien dong KHONG co cot nao cho thay phan gia
  // tri do di dau. Do tren corpus: 949/2.011 bao cao da co dong nay.
  //
  // Cong CA 2 doan (giong cach "Phai thu khach hang" cong ngan+dai han): doan
  // nao cong ty khong co thi finder tra null, sum tu dong bo qua.
  //
  // Dung byLabelInAssetSection (khoanh doan) thay vi byLabel vi 2 ly do do
  // duoc tren corpus:
  //  1. Co bao cao ghi TRAN "V. Tài sản sinh học" / "III. Tài sản sinh học"
  //     (3+3 lan) - khong co hau to ngan/dai han, chi phan biet duoc BANG DOAN
  //     no nam trong. Marker tran + khoanh doan bat duoc ca 2 cach viet.
  //  2. Dong du phong "Dự phòng tổn thất tài sản sinh học ngắn hạn" (ma 153,
  //     55 lan tren corpus) CHUA tron marker nay nhu 1 phan cau, phai loai -
  //     gia tri am cua no da duoc tru san trong chinh dong nhom (150 = 151 +
  //     152 + 153), cong them 1 lan nua la tru TRUNG.
  {
    label: 'TS Sinh học',
    statement: 'balanceSheet',
    finders: [
      byLabelInAssetSection(['TAI SAN SINH HOC'], 'short', ['DU PHONG']),
      byLabelInAssetSection(['TAI SAN SINH HOC'], 'long', ['DU PHONG']),
    ],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Nguyên giá tscđ hữu hình',
    statement: 'balanceSheet',
    finders: [findNguyenGiaTscdHuuHinh],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'BĐS Đầu tư',
    statement: 'balanceSheet',
    finders: [byLabel(['BAT DONG SAN DAU TU'], [], true)],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'TS Dở dang',
    statement: 'balanceSheet',
    finders: [byLabel(['TAI SAN DO DANG DAI HAN'], [], true)],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'TS Thuế TN Hoãn lại',
    statement: 'balanceSheet',
    finders: [byLabel(['TAI SAN THUE THU NHAP HOAN LAI'])],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Phải trả người bán',
    statement: 'balanceSheet',
    finders: [byLabelInLiabilitySection(['PHAI TRA NGUOI BAN'], 'short'), byLabelInLiabilitySection(['PHAI TRA NGUOI BAN'], 'long')],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Người mua trả trước',
    statement: 'balanceSheet',
    finders: [byLabelInLiabilitySection(['NGUOI MUA TRA TIEN TRUOC'], 'short'), byLabelInLiabilitySection(['NGUOI MUA TRA TIEN TRUOC'], 'long')],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Chi phí phải trả',
    statement: 'balanceSheet',
    finders: [byLabelInLiabilitySection(['CHI PHI PHAI TRA'], 'short'), byLabelInLiabilitySection(['CHI PHI PHAI TRA'], 'long')],
    thresholds: BCDKT_THRESHOLDS,
  },
  // Them 2026-08-17 (yeu cau nguoi dung): gop "Doanh thu chua thuc hien ngan
  // han" + "... dai han". CHI cho nhom 'other' (DN thuong) - nguoi dung chot ro
  // KHONG ap dung cho bank/bao hiem/chung khoan, nen khong them vao 3 mang
  // *_METRICS con lai. Nguong rieng 20/30 (khac BCDKT_THRESHOLDS 20/40) theo
  // dung yeu cau: >=20% vang nhat (level1), >=30% vang dam + nhap nhay
  // (level2 - UI/Excel tu ap mau theo tier, xem tierClassForState o
  // app/ReportsSummaryTable.tsx).
  //
  // Dung byLabelInLiabilitySection (khoanh vung theo doan "No ngan han"/"No dai
  // han") thay vi ep hau to "NGAN HAN"/"DAI HAN" vao chinh nhan - cung ly do da
  // xac nhan qua MCH that (xem comment o findSectionBoundaryIndex): nhieu cong
  // ty ghi gon "Doanh thu chua thuc hien" khong lap lai ky han, VI TRI trong
  // bang moi la thu quyet dinh no la ngan hay dai han.
  //
  // SUA 2026-10-21 (nguoi dung bao "o nay trong o hau het cac ma"): Thong tu
  // 99/2025/TT-BTC DOI TEN chi tieu nay thanh "Doanh thu CHO PHAN BO" (ma 319
  // ngan han / 337 dai han) - tu ky 2026 gan nhu ca san dung ten moi, nen
  // finder chi bam ten cu bo sot. Do tren corpus markdown da luu: 1.157/1.217
  // bao cao 'other' dung ten moi, trong do 90% bi trong (so 56,7% o nhom con
  // dung ten cu - phan nay la trong THAT vi cong ty khong co chi tieu). Giu CA
  // 2 cach goi (bao cao ky cu van phai doc duoc) va van khoanh vung theo doan
  // No ngan/dai han. Bat buoc co ca 2 tu "DOANH THU" + "CHO PHAN BO" de khong
  // khop nham "CHI PHI cho phan bo" (ten moi cua "Chi phi tra truoc", ma
  // 161/271 - nam ben TAI SAN nen ngoai vung, nhung van chot chan cho chac).
  {
    label: 'DT Chưa Thực Hiện',
    statement: 'balanceSheet',
    finders: [
      byLabelInLiabilitySection(['DOANH THU CHUA THUC HIEN'], 'short'),
      byLabelInLiabilitySection(['DOANH THU CHUA THUC HIEN'], 'long'),
      byLabelInLiabilitySection(['DOANH THU', 'CHO PHAN BO'], 'short'),
      byLabelInLiabilitySection(['DOANH THU', 'CHO PHAN BO'], 'long'),
    ],
    thresholds: { level1: 20, level2: 30 },
  },
  {
    label: 'Phải trả khác',
    statement: 'balanceSheet',
    finders: [byLabel(['PHAI TRA NGAN HAN KHAC']), byLabel(['PHAI TRA DAI HAN KHAC'])],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Dự phòng phải trả',
    statement: 'balanceSheet',
    finders: [byLabel(['DU PHONG PHAI TRA NGAN HAN']), byLabel(['DU PHONG PHAI TRA DAI HAN'])],
    thresholds: BCDKT_THRESHOLDS,
  },
  // byLabelInLiabilitySection (khong phai byLabel voi tu khoa day du) - xac
  // nhan qua MCH that (2026-07-15): MCH ghi gon "Vay ngắn hạn"/"Vay dài hạn",
  // KHONG co cum "và nợ thuê tài chính" nhu marker cu gia dinh - marker goc
  // "VAY" + khoanh vung theo doan (giong 5 chi tieu tren) khop dung ca 2 cach
  // dien dat ma khong can liet ke tung bien the tu ngu.
  {
    label: 'Vay',
    statement: 'balanceSheet',
    finders: [byLabelInLiabilitySection(['VAY'], 'short'), byLabelInLiabilitySection(['VAY'], 'long')],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'Vốn CSH',
    statement: 'balanceSheet',
    finders: [byLabel(['VON CHU SO HUU'], [], true)],
    thresholds: BCDKT_THRESHOLDS,
  },
  {
    label: 'DT thuần',
    statement: 'incomeStatement',
    finders: [findDoanhThuThuan],
    thresholds: { level1: 20, level2: 30 },
  },
  {
    label: 'Lãi gộp',
    statement: 'incomeStatement',
    // "GROSS PROFIT" them 2026-07-25 (CDO that - xem comment o findRevenueRow,
    // lib/export/validate-statements.ts, ve cung boi canh song ngu TT99/2025).
    finders: [byLabelAny(['LOI NHUAN GOP', 'GROSS PROFIT'])],
    thresholds: { level1: 30, level2: 40 },
  },
  {
    label: 'CPBH',
    statement: 'incomeStatement',
    finders: [byLabelAny(['CHI PHI BAN HANG', 'SELLING EXPENSE'])],
    thresholds: null,
  },
  {
    label: 'CPQLDN',
    statement: 'incomeStatement',
    finders: [byLabelAny(['CHI PHI QUAN LY DOANH NGHIEP', 'GENERAL AND ADMINISTRATION EXPENSE'])],
    thresholds: null,
  },
  {
    label: 'LNST',
    statement: 'incomeStatement',
    // Uu tien dong "cua co dong cong ty me" (NPATMI), fallback ve dong tong
    // khi bao cao khong tach co dong thieu so (Rieng le) - xem comment day du
    // o findLnstCongTyMe.
    finders: [findLnstCongTyMe],
    thresholds: { level1: 40, level2: 50 },
  },
];

const INSURANCE_BCDKT_THRESHOLDS: Thresholds = { level1: 20, level2: 35 };
const INSURANCE_KQKD_THRESHOLDS_A: Thresholds = { level1: 20, level2: 30 };
const INSURANCE_KQKD_THRESHOLDS_B: Thresholds = { level1: 30, level2: 40 };
const INSURANCE_KQKD_THRESHOLDS_C: Thresholds = { level1: 40, level2: 50 };

// 17 chi tieu tang truong danh cho businessType === 'insurance' (Mau
// B01-DNPNT/B02a-DNPNT, Thong tu 232/2012/TT-BTC - doanh nghiep bao hiem phi
// nhan tho), yeu cau user 2026-07-10, doi chieu nhan that qua bao cao Cong ty
// CP Bao hiem Ngan hang Nong nghiep Q1/2026 (script tam OCR, khong luu lai).
// KQKD bao hiem co "Phan I - tong hop" (Mau B02-DNPNT) VA "Phan II - chi tiet
// theo hoat dong" (Mau B02a-DNPNT) - nhieu dong LAP LAI CUNG GIA TRI o ca 2
// phan (khac ten sub-table nhung cung 1 ma so goc), rieng "Tong chi phi
// HDKDBH" va "CP QLDN" bi LAP LAI VOI DAU NGUOC NHAU (Phan I ghi am trong
// cong thuc tru, Phan II ghi duong nhu 1 dong tong doc lap) - dung
// byLabelLast() rieng cho 2 dong nay de chac chan lay dong Phan II (duong),
// xem comment tai byLabelLast.
const INSURANCE_METRICS: MetricDef[] = [
  // Cong them "Dau tu nam giu den ngay dao han" DAI HAN giong nhom 'other'
  // (2026-10-22, yeu cau nguoi dung) - dinh nghia "Tien" cua 2 nhom nay von
  // giong het nhau (tien + dau tu TC ngan han) va BCDKT bao hiem cung co doan
  // "Tai san dai han" voi dong nay; xem comment day du o OTHER_METRICS.
  // KHONG ap dung cho SECURITIES_METRICS: o do HTM ngan+dai da la 1 chi tieu
  // RIENG ("HTM"), cong vao "Tien" nua la dem 2 lan tren cung 1 bang.
  {
    label: 'Tiền',
    statement: 'balanceSheet',
    finders: [
      byLabel(['TIEN VA CAC KHOAN TUONG DUONG TIEN']),
      byLabel(['DAU TU TAI CHINH NGAN HAN']),
      byLabelInAssetSection(['DAU TU', 'DEN NGAY DAO HAN'], 'long', ['DU PHONG']),
    ],
    thresholds: INSURANCE_BCDKT_THRESHOLDS,
  },
  {
    label: 'Tổng TS',
    statement: 'balanceSheet',
    // "TONG" va "TAI SAN" rieng (khong doi hoi lien tiep, giong finder cung
    // ten o CTCK duoi) - sua 2026-07-15 (phan hoi nguoi dung, xac nhan qua
    // MIG): truoc day doi hoi "TONG TAI SAN" lien tiep, khong khop "TỔNG CỘNG
    // TÀI SẢN" (co chen "CỘNG" o giua, cach mau bieu Bao hiem cua MIG hay
    // dung) - CUNG mot loi wording-variant nhu CTCK da tung gap va sua, chi
    // chua duoc dong bo sang day.
    finders: [byLabel(['TONG', 'TAI SAN'])],
    thresholds: INSURANCE_BCDKT_THRESHOLDS,
  },
  {
    label: 'Dự phòng nghiệp vụ',
    statement: 'balanceSheet',
    finders: [byLabel(['DU PHONG NGHIEP VU'])],
    thresholds: INSURANCE_BCDKT_THRESHOLDS,
  },
  {
    label: 'Nợ',
    statement: 'balanceSheet',
    finders: [byLabel(['NO PHAI TRA'])],
    thresholds: INSURANCE_BCDKT_THRESHOLDS,
  },
  {
    label: 'Vốn CSH',
    statement: 'balanceSheet',
    finders: [byLabel(['VON CHU SO HUU'], [], true)],
    thresholds: INSURANCE_BCDKT_THRESHOLDS,
  },
  {
    label: 'DT Phí BH',
    statement: 'incomeStatement',
    // Loai tru "Doanh thu phi bao hiem THUAN" (dong rieng = DT Phi BH - Phi
    // nhuong tai BH) - cung chua "DOANH THU PHI BAO HIEM" nhu dong muc tieu.
    finders: [byLabel(['DOANH THU PHI BAO HIEM'], ['THUAN'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_A,
  },
  {
    label: 'Phí Nhượng Tái BH',
    statement: 'incomeStatement',
    finders: [byLabel(['PHI NHUONG TAI BAO HIEM'])],
    thresholds: null,
  },
  {
    label: 'DT Thuần HĐKDBH',
    statement: 'incomeStatement',
    finders: [byLabel(['DOANH THU THUAN HOAT DONG KINH DOANH BAO HIEM'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_A,
  },
  {
    label: 'Chi bồi thường',
    statement: 'incomeStatement',
    // Loai tru "TONG chi boi thuong bao hiem" (dong khac, da gop them thu boi
    // thuong nhuong tai + bien dong du phong - user chon dung dong "Chi boi
    // thuong" don, khong phai dong Tong).
    finders: [byLabel(['CHI BOI THUONG'], ['TONG'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_A,
  },
  {
    label: 'Dự Phòng Bồi Thường BH Gốc & Nhận TBH',
    statement: 'incomeStatement',
    // Nhan chi con "GOC VA NHAN TAI BAO HIEM" (khong ep "Tang"/"Giam" o dau vi
    // tu nay doi theo dau gia tri tung ky - vd bao cao mau doc duoc la "Giam
    // du phong...", ky khac co the la "Tang du phong...").
    finders: [byLabel(['DU PHONG BOI THUONG BAO HIEM GOC VA NHAN TAI BAO HIEM'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_A,
  },
  {
    label: 'CP Khác HĐKDBH',
    statement: 'incomeStatement',
    finders: [byLabel(['CHI PHI KHAC HOAT DONG KINH DOANH BAO HIEM'])],
    thresholds: null,
  },
  {
    label: 'Tổng CP HĐKDBH',
    statement: 'incomeStatement',
    finders: [byLabelLast(['TONG CHI PHI HOAT DONG KINH DOANH BAO HIEM'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_A,
  },
  {
    label: 'LN Gộp HĐKDBH',
    statement: 'incomeStatement',
    finders: [byLabelAny(['LOI NHUAN GOP HOAT DONG KINH DOANH BAO HIEM', 'LOI NHUAN HOAT DONG KINH DOANH BAO HIEM'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_B,
  },
  {
    label: 'LN Gộp Tài Chính',
    statement: 'incomeStatement',
    // Sua 2026-07-15 (phan hoi nguoi dung, xac nhan qua MIG that): MIG ghi
    // "17. Lợi nhuận hoạt động tài chính (25 = 23 + 24)", KHONG co chu "gop"
    // - them bien the (xem byLabelAny).
    finders: [byLabelAny(['LOI NHUAN GOP HOAT DONG TAI CHINH', 'LOI NHUAN HOAT DONG TAI CHINH'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_B,
  },
  {
    label: 'CP QLDN',
    statement: 'incomeStatement',
    finders: [byLabelLast(['CHI PHI QUAN LY DOANH NGHIEP'])],
    thresholds: null,
  },
  {
    label: 'LNTT',
    statement: 'incomeStatement',
    finders: [byLabel(['LOI NHUAN KE TOAN TRUOC THUE'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_C,
  },
  {
    label: 'LNST',
    statement: 'incomeStatement',
    finders: [byLabel(['LOI NHUAN SAU THUE'], ['CO DONG'])],
    thresholds: INSURANCE_KQKD_THRESHOLDS_C,
  },
];

const SECURITIES_THRESHOLDS_A: Thresholds = { level1: 20, level2: 30 };
const SECURITIES_THRESHOLDS_B: Thresholds = { level1: 40, level2: 50 };

// 30 chi tieu tang truong danh cho businessType === 'securities' (Mau
// B01-CTCK/B02-CTCK, Thong tu 210/2014/TT-BTC + sua doi 334/2016/TT-BTC),
// yeu cau user 2026-07-11, doi chieu nhan that qua 2 bao cao doc lap (script
// tam OCR, khong luu lai): SSI (hop nhat, Quy 1/2026) va MBS (kiem toan, nam
// 2025) - CO CHU DICH chon 2 cong ty khac nhau de phat hien cau chu khac
// nhau giua cac CTCK (vd SSI "TỔNG CỘNG TÀI SẢN" vs MBS "TỔNG TÀI SẢN"; SSI
// "của CTCK"/"Trung tâm Lưu ký Chứng khoán" vs MBS "của công ty chứng
// khoán"/"VSDC" - ten moi cua chinh to chuc luu ky) - CHI dua vao 1 bao cao
// se de ra finder qua khop chat, sai voi cong ty khac.
//
// Rieng "TS Ngan Han"/"Vay"/"Trai phieu phat hanh"/"No"/"TSTC Niem Yet Cua
// CTCK" va nhieu dong KQKD KHONG co nguong (theo dung yeu cau user, chi hien
// %, khong to mau tier).
//
// "Vay"/"Trai phieu phat hanh" gop ca ngan+dai han (2 finder, ca 2 phai tim
// thay moi cong - xem sumFindersAtColumn) nhung CA 2 bao cao mau deu chi co 1
// trong 2 ky han cho tung dong (SSI: Vay ngan han, KHONG co Trai phieu; MBS:
// Trai phieu dai han, KHONG co Vay dai han rieng) - dung "—" o ky han con
// thieu la HANH VI DUNG THEO QUY UOC DA CHOT (giong "Tra truoc nguoi ban"
// NH+DH cua nhom 'other'), KHONG phai bug.
const SECURITIES_METRICS: MetricDef[] = [
  {
    label: 'Tiền',
    statement: 'balanceSheet',
    finders: [byLabel(['TIEN VA CAC KHOAN TUONG DUONG TIEN'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'FVTPL',
    statement: 'balanceSheet',
    finders: [byLabel(['FVTPL'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'HTM',
    statement: 'balanceSheet',
    // Ngan han: dong DAU TIEN gioi thieu ca ten day + viet tat "(HTM)". Dai
    // han: dong lap lai o "Tai san dai han" KHONG con viet tat (quy uoc rut
    // gon khi nhac lai lan 2 - da xac nhan SSI, dong 1.1 duoi "TÀI SẢN DÀI
    // HẠN" khong co "(HTM)") - dung co/khong "HTM" de phan biet ngan/dai.
    finders: [
      byLabel(['CAC KHOAN DAU TU NAM GIU DEN NGAY DAO HAN', 'HTM']),
      byLabel(['CAC KHOAN DAU TU NAM GIU DEN NGAY DAO HAN'], ['HTM']),
    ],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'AFS',
    statement: 'balanceSheet',
    finders: [byLabel(['TAI SAN TAI CHINH SAN SANG DE BAN'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'Cho Vay',
    statement: 'balanceSheet',
    finders: [byLabel(['CAC KHOAN CHO VAY'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'TS Ngắn Hạn',
    statement: 'balanceSheet',
    finders: [byLabel(['TAI SAN NGAN HAN'])],
    thresholds: null,
  },
  {
    label: 'Tổng TS',
    statement: 'balanceSheet',
    // "TONG" va "TAI SAN" rieng (khong doi hoi lien tiep) de khop CA 2 bien
    // the: "TỔNG CỘNG TÀI SẢN" (SSI) va "TỔNG TÀI SẢN" (MBS).
    finders: [byLabel(['TONG', 'TAI SAN'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'Vay',
    statement: 'balanceSheet',
    finders: [byLabel(['VAY VA NO THUE', 'NGAN HAN']), byLabel(['VAY VA NO THUE', 'DAI HAN'])],
    thresholds: null,
  },
  {
    label: 'Trái phiếu phát hành',
    statement: 'balanceSheet',
    finders: [byLabel(['TRAI PHIEU PHAT HANH', 'NGAN HAN']), byLabel(['TRAI PHIEU PHAT HANH', 'DAI HAN'])],
    thresholds: null,
  },
  {
    label: 'Nợ',
    statement: 'balanceSheet',
    finders: [byLabel(['NO PHAI TRA'])],
    thresholds: null,
  },
  {
    label: 'Vốn CSH',
    statement: 'balanceSheet',
    finders: [byLabel(['VON CHU SO HUU'], [], true)],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'TSTC Niêm Yết Của CTCK',
    statement: 'offBalanceSheet',
    // Loai truong hop "...cua Nha dau tu" (dong khac, xem duoi) - dong nay la
    // tai san CUA CHINH CTCK.
    finders: [byLabel(['TAI SAN TAI CHINH', 'NIEM YET'], ['NHA DAU TU'])],
    thresholds: null,
  },
  {
    label: 'TSTC Niêm Yết Của NĐT',
    statement: 'offBalanceSheet',
    finders: [byLabel(['TAI SAN TAI CHINH', 'NIEM YET', 'NHA DAU TU'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'Tiền Của KH',
    statement: 'offBalanceSheet',
    finders: [byLabel(['TIEN GUI CUA KHACH HANG'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'Phải Trả Của NĐT Về GDCK',
    statement: 'offBalanceSheet',
    // Dong cha luon dung TRUOC 2 dong con "...trong nuoc"/"...nuoc ngoai" (y
    // het cung 1 dong nay) - khop dau tien la dung, khong can preferSubtotal.
    finders: [byLabel(['PHAI TRA', 'NHA DAU TU', 'VE TIEN GUI GIAO DICH CHUNG KHOAN'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'Lãi FVTPL',
    statement: 'incomeStatement',
    finders: [byLabel(['LAI TU CAC TAI SAN TAI CHINH', 'FVTPL'])],
    thresholds: null,
  },
  {
    label: 'Lỗ FVTPL',
    statement: 'incomeStatement',
    // SSI ghi "FVTPL" ngay trong ten dong; MBS bo tu viet tat nay o dong cha
    // (chi con trong dong con "a. Lo tu ban...FVTPL") - can nhieu bien the,
    // ke ca giua CHINH MBS qua 2 ky bao cao khac nhau (FY2025 "Lo cac TSTC
    // DUOC ghi nhan theo gia tri hop ly..."; Q2/2026 "Lo cac TSTC ghi nhan
    // thong qua lai/lo" - khong co "duoc"/"theo gia tri hop ly") - dung tu
    // khoa NGAN va TACH RIENG ("GHI NHAN" khong doi hoi "DUOC" di truoc) de
    // chiu duoc ca 2 bien the nay.
    finders: [
      byLabelAnyOf([['LO TU CAC TAI SAN TAI CHINH', 'FVTPL'], ['LO CAC TAI SAN TAI CHINH', 'GHI NHAN']]),
    ],
    thresholds: null,
  },
  {
    label: 'Lãi/Lỗ HTM',
    statement: 'incomeStatement',
    finders: [byLabel(['LAI TU CAC KHOAN DAU TU NAM GIU DEN NGAY DAO HAN'])],
    thresholds: null,
  },
  {
    label: 'Lãi cho vay',
    statement: 'incomeStatement',
    finders: [byLabel(['LAI TU CAC KHOAN CHO VAY VA PHAI THU'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'CP Lãi Vay',
    statement: 'incomeStatement',
    finders: [byLabel(['CHI PHI LAI VAY'])],
    thresholds: null,
  },
  {
    label: 'Lãi AFS',
    statement: 'incomeStatement',
    finders: [byLabel(['TAI SAN TAI CHINH SAN SANG DE BAN'])],
    thresholds: null,
  },
  {
    label: 'Lỗ AFS',
    statement: 'incomeStatement',
    // "AFS" co the nam ngay sau "tai chinh" (SSI: "...tai san tai chinh AFS
    // khi phan loai lai") hoac sau khi nhac lai ca cum "san sang de ban"
    // (MBS Q2/2026: "...tai san tai chinh SAN SANG DE BAN (AFS) khi phan
    // loai lai") - dung "KHI PHAN LOAI LAI" don le, du dac trung (khong thay
    // o dong nao khac trong bang) de chiu duoc ca 2 bien the.
    finders: [byLabel(['KHI PHAN LOAI LAI'])],
    thresholds: null,
  },
  {
    label: 'DT Môi Giới',
    statement: 'incomeStatement',
    // Sua 2026-07-16 (phan hoi nguoi dung, xac nhan qua FTS that): FTS ghi
    // gon "Doanh thu môi giới chứng khoán", KHONG co "nghiệp vụ" (khac voi
    // dong Chi phi tuong ung cua chinh FTS - "Chi phí nghiệp vụ môi giới
    // chứng khoán" - VAN co du "nghiệp vụ", nen chi rieng ben Doanh thu can
    // them bien the).
    finders: [byLabelAny(['DOANH THU NGHIEP VU MOI GIOI CHUNG KHOAN', 'DOANH THU MOI GIOI CHUNG KHOAN'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'CP Môi Giới',
    statement: 'incomeStatement',
    // Dong bo voi CTCK_INCOME_FORMULAS (lib/export/statement-shared.ts,
    // 2026-07-16) - cung 1 rui ro "nghiep vu" bi bo nhu ben Doanh thu Moi
    // Gioi cua FTS, du chua gap that o phia chi phi.
    finders: [byLabelAny(['CHI PHI NGHIEP VU MOI GIOI CHUNG KHOAN', 'CHI PHI MOI GIOI CHUNG KHOAN'])],
    thresholds: null,
  },
  {
    label: 'DT Hoạt Động',
    statement: 'incomeStatement',
    finders: [byLabel(['CONG DOANH THU HOAT DONG'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'CP Hoạt Động',
    statement: 'incomeStatement',
    finders: [byLabel(['CONG CHI PHI HOAT DONG'])],
    thresholds: null,
  },
  {
    label: 'CP Quản lý',
    statement: 'incomeStatement',
    finders: [byLabel(['CHI PHI QUAN LY'])],
    thresholds: SECURITIES_THRESHOLDS_A,
  },
  {
    label: 'LNTT',
    statement: 'incomeStatement',
    finders: [byLabel(['TONG LOI NHUAN KE TOAN TRUOC THUE'])],
    thresholds: SECURITIES_THRESHOLDS_B,
  },
  {
    label: 'LNST',
    statement: 'incomeStatement',
    finders: [byLabel(['LOI NHUAN KE TOAN SAU THUE'])],
    thresholds: SECURITIES_THRESHOLDS_B,
  },
  {
    label: 'LNST Công Ty Mẹ',
    statement: 'incomeStatement',
    // Chi co o bao cao Hop nhat (co cong ty con) - bao cao Rieng le se tra
    // null cho ca chi tieu nay (khong co dong nay), theo dung quy uoc chung.
    finders: [byLabelAnyOf([['LOI NHUAN', 'PHAN BO', 'CHU SO HUU'], ['LOI NHUAN SAU THUE', 'CO DONG', 'CONG TY ME']])],
    thresholds: SECURITIES_THRESHOLDS_B,
  },
];

const BANK_THRESHOLDS_A: Thresholds = { level1: 10, level2: 20 };
const BANK_THRESHOLDS_B: Thresholds = { level1: 20, level2: 30 };
const BANK_THRESHOLDS_C: Thresholds = { level1: 30, level2: 40 };

// 18 chi tieu tang truong danh cho businessType === 'bank' (Mau B02a/B03a/
// TCTD-HN, Thong tu 49/2014/TT-NHNN), yeu cau user 2026-07-12, doi chieu nhan
// that qua 3 bao cao Q1/2026 (HDBank, Vietcombank, MB Bank - script tam OCR,
// khong luu lai) + 1 mau anh chup nguoi dung cung cap (EIB). BCDKT NH bi
// Mistral tach 2 bang RIENG giong VAS thuong (nua "A. Tai san" + nua "B. No
// phai tra va Von chu so huu" trang sau) - xem 2 marker rieng them vao
// BALANCE_SHEET_CONTENT_MARKERS (markdown-tables.ts) de nua B khong bi rot
// nham vao offBalanceSheet do trung chu "Tien gui cua khach hang" voi bang
// ngoai BCTC cua CTCK.
// SUA 2026-07-14 (theo yeu cau nguoi dung, sau khi BID lo ra 1 bien the ten
// moi "Tien, VANG gui tai va cho vay TCTD khac" - thieu chu "cac", chen them
// "vang" - lam 2 bien the du lieu cu (byLabelAnyOf) khong khop): THAY VI liet
// ke tung bien the chinh ta tung ngan hang (de vo lai moi khi gap ten moi),
// gom TAT CA dong CO THE LIEN QUAN (goi la "ung vien" - qua CAU TRUC, khong
// phai tu ngu chinh xac: co "GUI TAI" HOAC "CHO VAY", di kem "TCTD KHAC"/"TO
// CHUC TIN DUNG KHAC") roi dung CHUNG findArithmeticTotalRow (statement-shared.ts,
// tong quat hoa tu chinh fix nay - xem comment o do) de xac minh BANG PHEP
// CONG xem co ung vien nao CHINH LA tong cac ung vien con lai hay khong:
// - Neu CO (vd BID: dong "III" = dong "Tien gui tai" + dong "Cho vay" + dong
//   "Du phong" am) -> DUNG THANG dong tong do, KHONG tu cong lai thu cong (an
//   toan hon, gom du moi khoan dieu chinh nhu du phong ma khi tu cong co the
//   bo sot).
// - Neu KHONG (ngan hang chi in cac dong thanh phan, khong co dong tong rieng)
//   -> cong TAT CA ung vien lai (findArithmeticTotalRow khong lam buoc nay,
//   rieng metric nay MOI can "cong het" khi khong co dong tong - cac finder
//   khac dung findRowByLabel/preferSubtotal thuong KHONG muon tu dong cong
//   moi dong khop, nen buoc nay giu rieng o day, khong dua vao ham dung chung).
function findTienGuiChoVayTctdKhac(table: StatementTable): Row | null {
  const labelIndex = findLabelColumnIndex(table.columns, table.rows);

  const candidates = table.rows.filter((row) => {
    const label = row[labelIndex];
    if (typeof label !== 'string') return false;
    const l = normalizeLabelText(label);
    // Phia No phai tra dung "GUI ... VA VAY" (khong phai "GUI TAI"/"CHO VAY")
    // nen tu dong bi loai qua cau truc, khong can loai tru rieng.
    const isTctdKhac = l.includes('TCTD KHAC') || l.includes('TO CHUC TIN DUNG KHAC');
    return isTctdKhac && (l.includes('GUI TAI') || l.includes('CHO VAY'));
  });
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const totalRow = findArithmeticTotalRow(table, candidates);
  if (totalRow) return totalRow;

  return table.columns.map((_, i) => {
    if (i === labelIndex) return 'Tien gui & cho vay TCTD khac (gop tu cac dong thanh phan)';
    const values = candidates.map((row) => row[i]).filter((v): v is number => typeof v === 'number');
    return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) : null;
  });
}

const BANK_METRICS: MetricDef[] = [
  {
    label: 'Tiền Gửi & Cho Vay TCTD Khác',
    statement: 'balanceSheet',
    // "TCTD" (viet tat) hay "to chuc tin dung" (viet day du) tuy ngan hang -
    // da xac nhan HDB/MBB dung "TCTD" nhung VCB viet day du khong viet tat,
    // can 2 bien the (giong cach xu ly "L/C"/"thu tin dung" o duoi). BID tach
    // rieng 2 dong (xem findTienGuiChoVayTctdKhac).
    finders: [findTienGuiChoVayTctdKhac],
    thresholds: null,
  },
  {
    label: 'Cho Vay KH',
    statement: 'balanceSheet',
    // "Cho vay khach hang" la ten CA dong tong (VI.) LAN dong con duy nhat
    // (1.) cua no - dong tong luon dung TRUOC dong con trong tai lieu goc
    // (khop dau tien la dung, khong can preferSubtotal - xem GROUP_STT_PATTERN
    // o statement-shared.ts cho truong hop can phan biet ro hon).
    finders: [byLabel(['CHO VAY KHACH HANG'])],
    thresholds: BANK_THRESHOLDS_A,
  },
  {
    label: 'CK Đầu Tư',
    statement: 'balanceSheet',
    finders: [byLabel(['CHUNG KHOAN DAU TU'])],
    thresholds: null,
  },
  {
    label: 'Lãi, Phí Phải Thu',
    statement: 'balanceSheet',
    // Tach rieng 2 cum (khong dung nguyen ca cau co dau phay) - OCR/bao cao
    // khac nhau co the ghi dau phay khac di, 2 cum con la dac trung du de
    // khong nham dong nao khac.
    finders: [byLabel(['CAC KHOAN LAI', 'PHI PHAI THU'])],
    thresholds: null,
  },
  {
    label: 'Tổng TS',
    statement: 'balanceSheet',
    // Dong bo voi finder cung ten o CTCK/Bao hiem (xem comment o ban Bao
    // hiem) - "TONG"/"TAI SAN" tach roi de khop ca bien the "TỔNG CỘNG TÀI
    // SẢN"/"TỔNG TÀI SẢN CÓ" (mau Ngan hang B02a/TCTD-HN hay dung).
    finders: [byLabel(['TONG', 'TAI SAN'])],
    thresholds: BANK_THRESHOLDS_A,
  },
  {
    label: 'Tiền & Vay TCTD Khác',
    statement: 'balanceSheet',
    // Ben No phai tra: "Tien gui VA vay cac TCTD khac" (khac "Tien gui TAI VA
    // CHO vay..." ben Tai san o tren - PHAI phan biet ro, 2 chi tieu khac
    // nhau hoan toan). Can 2 bien the "TCTD"/"to chuc tin dung" giong chi tieu
    // tren.
    finders: [byLabelAnyOf([['TIEN GUI VA VAY CAC TCTD KHAC'], ['TIEN GUI VA VAY CAC TO CHUC TIN DUNG KHAC']])],
    thresholds: null,
  },
  {
    label: 'Tiền Gửi Của KH',
    statement: 'balanceSheet',
    finders: [byLabel(['TIEN GUI CUA KHACH HANG'])],
    thresholds: BANK_THRESHOLDS_A,
  },
  {
    label: 'Giấy Tờ Có Giá',
    statement: 'balanceSheet',
    finders: [byLabel(['PHAT HANH GIAY TO CO GIA'])],
    thresholds: null,
  },
  {
    label: 'Vốn CSH',
    statement: 'balanceSheet',
    // "Von chu so huu" xuat hien LAP LAI trong CA dong tieu de muc lon "B. No
    // phai tra VA von chu so huu" (khong co gia tri, chi la header) LAN dong
    // tong "Tong no phai tra VA von chu so huu" (gia tri SAI - gom ca no phai
    // tra) - CA 2 deu chua "NO PHAI TRA" nen loai truc tiep bang exclude, an
    // toan hon dua vao preferSubtotal (da gap that HDB/VCB 2026-07-12:
    // preferSubtotal tung chon NHAM dong tieu de "B." vi GROUP_STT_PATTERN
    // chap nhan moi chu hoa don, khong phan biet duoc "B" (header) voi "VIII"
    // (dong nhom that su) - dong tieu de LUON dung TRUOC nen bi .find() chon
    // truoc, tra ve toan gia tri null). VCB con dung ten khac han "Von va cac
    // quy" cho dong nhom, chi co dong TONG moi ghi "TONG VON CHU SO HUU" - loai
    // "NO PHAI TRA" van an toan cho ca 2 kieu bao cao.
    //
    // SUA 2026-07-14 (bao cao nguoi dung): 1 ngan hang khac KHONG co dong TONG
    // rieng ghi "TONG VON CHU SO HUU" - dong nhom "Von va cac quy" chinh la
    // dong mang gia tri tong duoc dung, nen finder cu (chi khop "VON CHU SO
    // HUU") tra ve null hoan toan cho bao cao nay du Excel/PDF goc deu co so
    // lieu. Them bien the "VON VA CAC QUY" lam phuong an du phong (CHI dung khi
    // khong tim thay dong nao khop "VON CHU SO HUU" - vd bi header "B. No phai
    // tra va Von chu so huu" loai het), cung loai tru "NO PHAI TRA" nhu bien
    // the chinh.
    finders: [byLabelAnyOf([['VON CHU SO HUU'], ['VON VA CAC QUY']], ['NO PHAI TRA'])],
    thresholds: BANK_THRESHOLDS_B,
  },
  {
    label: 'Nợ Tiềm Ẩn Ngoại Bảng',
    statement: 'offBalanceSheet',
    // 5 chi tieu trong muc "Nghia vu no tiem an" (mau B02a/TCTD-HN) - KHONG
    // gom "Cam ket giao dich hoi doai" (khac ban chat, rui ro thi truong chu
    // khong phai rui ro tin dung - yeu cau user 2026-07-12, loai khoi tong).
    // "Cam ket trong nghiep vu L/C" co 2 bien the ten: da xac nhan HDB/MBB
    // dung "L/C" nhung VCB lai dung "thu tin dung" (khong viet tat), can
    // byLabelAnyOf. Mot vai dong (vd "Cam ket cho vay khong huy ngang") TUY
    // NGAN HANG co in hay khong (da xac nhan qua doi chieu that: HDB/VCB/MBB
    // deu KHONG co dong nay, mau EIB nguoi dung cung cap CO nhung gia tri "-")
    // - dong thieu duoc coi la 0 (xem sumFindersAtColumn).
    finders: [
      byLabel(['BAO LANH VAY VON']),
      byLabel(['CAM KET CHO VAY KHONG HUY NGANG']),
      byLabelAnyOf([['CAM KET TRONG NGHIEP VU', 'L/C'], ['CAM KET TRONG NGHIEP VU', 'THU TIN DUNG']]),
      byLabel(['BAO LANH KHAC']),
      byLabel(['CAM KET KHAC']),
    ],
    thresholds: BANK_THRESHOLDS_B,
  },
  {
    label: 'Thu Nhập Lãi Thuần',
    statement: 'incomeStatement',
    finders: [byLabel(['THU NHAP LAI THUAN'])],
    thresholds: BANK_THRESHOLDS_B,
  },
  {
    label: 'Tổng TN Hoạt Động',
    statement: 'incomeStatement',
    // Mau B03/TCTD-HN KHONG in san dong tong nay (da xac nhan qua 2 bao cao
    // that HDB/VCB Q1/2026, 2026-07-12) - phai tinh bang tong 7 dong nhom I-VII
    // (Thu nhap lai thuan + Lai thuan HD dich vu + Lai thuan HDKD ngoai hoi +
    // (Lo)/Lai CK kinh doanh + Lai/(Lo) CK dau tu + Lai thuan HD khac + Thu
    // nhap gop von mua co phan) = dung 7 finder cong lai (sumFindersAtColumn),
    // da verify khop tuyet doi voi so lieu that VCB (IX - VIII = tong 7 dong).
    finders: [
      byLabel(['THU NHAP LAI THUAN']),
      byLabel(['LAI THUAN TU HOAT DONG DICH VU']),
      byLabel(['LAI THUAN TU HOAT DONG KINH DOANH NGOAI HOI']),
      byLabel(['THUAN TU MUA BAN CHUNG KHOAN KINH DOANH']),
      byLabel(['THUAN TU MUA BAN CHUNG KHOAN DAU TU']),
      byLabel(['LAI THUAN TU HOAT DONG KHAC']),
      byLabel(['THU NHAP TU GOP VON', 'MUA CO PHAN']),
    ],
    thresholds: BANK_THRESHOLDS_B,
  },
  {
    label: 'CP Hoạt Động',
    statement: 'incomeStatement',
    // Loai 2 dong con trung tu ngu "Chi phi hoat dong dich vu"/"Chi phi hoat
    // dong khac" (deu chua "CHI PHI HOAT DONG" nhu dong nhom that su).
    finders: [byLabel(['CHI PHI HOAT DONG'], ['DICH VU', 'KHAC'])],
    thresholds: null,
  },
  {
    label: 'LN Thuần Trước Dự Phòng',
    statement: 'incomeStatement',
    finders: [byLabel(['LOI NHUAN THUAN', 'TRUOC CHI PHI DU PHONG RUI RO TIN DUNG'])],
    thresholds: BANK_THRESHOLDS_C,
  },
  {
    label: 'CP Dự Phòng',
    statement: 'incomeStatement',
    finders: [byLabel(['CHI PHI DU PHONG RUI RO TIN DUNG'])],
    thresholds: BANK_THRESHOLDS_C,
  },
  {
    label: 'LNTT',
    statement: 'incomeStatement',
    finders: [byLabel(['TONG LOI NHUAN TRUOC THUE'])],
    thresholds: BANK_THRESHOLDS_C,
  },
  {
    label: 'LNST',
    statement: 'incomeStatement',
    finders: [byLabel(['LOI NHUAN SAU THUE'], ['CO DONG'])],
    thresholds: BANK_THRESHOLDS_C,
  },
  {
    label: 'LNST Cty Mẹ',
    statement: 'incomeStatement',
    // Ten dong nay khac han giua cac ngan hang (da xac nhan HDB "Loi nhuan
    // thuan CUA CHU SO HUU" vs VCB "Loi nhuan thuan...PHAN BO cho CO DONG cua
    // Ngan hang" vs CTG "Loi nhuan thuan CUA CO DONG Ngan hang", khong co
    // "phan bo") - can 3 bien the, giong cach lam voi SECURITIES_METRICS
    // "LNST Cong Ty Me" (xem comment byLabelAnyOf o tren).
    finders: [
      byLabelAnyOf([
        ['LOI NHUAN THUAN', 'CHU SO HUU'],
        ['LOI NHUAN THUAN', 'PHAN BO', 'CO DONG'],
        ['LOI NHUAN THUAN', 'CUA CO DONG', 'NGAN HANG'],
      ]),
    ],
    thresholds: BANK_THRESHOLDS_C,
  },
];

// "-" VA o trong (null) deu duoc coi la 0 (quy uoc BCTC VN: khong phat sinh)
// (doi huong 2026-07-08 - truoc do chi "-" moi la 0, o trong bi coi la
// "khong doc duoc"; nhung doi chieu markdown-tables.ts thi o trong markdown
// LUON thanh null ngay tu buoc parse, con OCR "doc sai/nham" thi hau nhu
// khong xay ra voi Mistral - nen null thuc te gan nhu luon la o trong that,
// khong phai loi doc). Cell KHONG phai so va KHONG phai "-" (vd chu rac that
// su hiem gap) van tra ve "khong tinh duoc" - chi undefined (hang bi lech
// cot cau truc) moi giu nguyen an toan tuyet doi.
export function numericValue(cell: string | number | null | undefined): number | null {
  if (typeof cell === 'number') return cell;
  if (cell === '-' || cell === null) return 0;
  return null;
}

// Cong gia tri cac finder cua 1 chi tieu tai 1 cot gia tri cu the.
// unreliableCells: key "rowIndex:columnIndex" cua BANG KQKD van con sai kiem
// tra cheo tong nhom sau khi da retry (xem AnalysisRow.unreliable) - tra ve co
// unreliable=true rieng, KHONG tron vao "khong tim thay" (value=null thong
// thuong), de phia goi bao canh bao dung loai.
//
// SUA 2026-07-13 (yeu cau user, xac nhan qua doi chieu that DRI/PTI/ACG/NTC):
// truoc day 1 finder KHONG tim thay dong (vd nua "dai han" cua cap chi tieu
// NH+DH nhu "Tra truoc nguoi ban") lam CA chi tieu tra ve null, du nua "ngan
// han" van doc day du - hau qua la cot % thay doi trong toang o hau het bao
// cao, vi da so cong ty KHONG in dong "dai han" khi so du = 0 (bo han dong,
// khong phai OCR doc sai) thay vi in kem gia tri "-". Gio coi dong thieu la 0
// va cong tiep cac finder con lai - dung quy uoc "-"/o trong = 0 (xem
// numericValue) nhung ap dung o CAP CA DONG, khong chi CAP O TRONG TRONG 1
// dong da tim thay. Truong hop hiem TAT CA finder deu thieu se cho sum=0 o CA
// 2 ky, computePercentChange() da tu chan chia cho 0 (tra null, hien "—")
// nen khong hien nham "0%" trong truong hop nay.
function sumFindersAtColumn(
  table: StatementTable,
  finders: RowFinder[],
  columnIndex: number,
  unreliableCells: Set<string>
): { value: number | null; unreliable: boolean } {
  let sum = 0;
  let unreliable = false;
  for (const find of finders) {
    const row = find(table);
    if (!row) continue;
    if (unreliableCells.size > 0) {
      const rowIndex = table.rows.indexOf(row);
      if (unreliableCells.has(`${rowIndex}:${columnIndex}`)) unreliable = true;
    }
    const value = numericValue(row[columnIndex]);
    if (value === null) return { value: null, unreliable };
    sum += value;
  }
  return { value: sum, unreliable };
}

// BCDKT: cot gia tri dau tien THUONG la ky nay (cuoi ky), cot thu hai THUONG
// la dau ky/dau nam - da verify qua du lieu OCR that (SJ1 va IDV). SUA
// 2026-07-23: KHONG con chi dua vao vi tri - doc tieu de qua compareHeaderRecency
// (ngay thang/tu khoa CUOI-DAU, xem statement-shared.ts) truoc, CHI fallback
// ve vi tri khi tieu de khong cho tin hieu ro rang nao (phong ngua truong
// hop hiem gap bao cao dao nguoc thu tu 2 cot - user yeu cau 2026-07-23).
export function balanceSheetPeriodColumns(table: StatementTable): { currentIndex: number; priorIndex: number } | null {
  const [firstIndex, secondIndex] = valueColumnIndexes(table);
  if (firstIndex === undefined || secondIndex === undefined) return null;
  const recency = compareHeaderRecency(table.columns[firstIndex] ?? '', table.columns[secondIndex] ?? '');
  if (recency < 0) return { currentIndex: secondIndex, priorIndex: firstIndex };
  return { currentIndex: firstIndex, priorIndex: secondIndex };
}

// KQKD: KHONG the dung vi tri co dinh - bao cao Quy co toi 4 cot gia tri
// (Quy nay nam nay/nam truoc + Luy ke nam nay/nam truoc, da verify qua du
// lieu OCR that SJ1 va IDV). Nhan dien qua TEXT tieu de cot: "ky nay" = chua
// "NAM NAY" va KHONG chua "LUY KE" (loai 2 cot luy ke); "cung ky" tuong tu voi
// "NAM TRUOC". Fallback ve vi tri (giong BCDKT) neu khong khop pattern nao ca
// (vd bao cao dung tu ngu khac thuong).
export function incomeStatementPeriodColumns(table: StatementTable): { currentIndex: number; priorIndex: number } | null {
  const valueIndexes = valueColumnIndexes(table);
  const currentIndex = valueIndexes.find((i) => {
    const normalized = normalizeLabelText(table.columns[i] ?? '');
    return normalized.includes('NAM NAY') && !normalized.includes('LUY KE');
  });
  const priorIndex = valueIndexes.find((i) => {
    const normalized = normalizeLabelText(table.columns[i] ?? '');
    return normalized.includes('NAM TRUOC') && !normalized.includes('LUY KE');
  });
  if (currentIndex !== undefined && priorIndex !== undefined) return { currentIndex, priorIndex };

  // SUA 2026-07-23: neu tu khoa "NAM NAY"/"NAM TRUOC" khong khop (vd bao cao
  // dung DUNG NAM THAT thay vi chu "nay"/"truoc", xac nhan qua corpus that
  // MIG/NTC/ABW/VRG...), thu compareHeaderRecency (ngay thang/nam so sanh
  // duoc) TRUOC KHI fallback ve vi tri THUAN TUY - phong ngua truong hop hiem
  // 2 cot bi dao nguoc thu tu (user yeu cau 2026-07-23).
  //
  // SUA 2026-08-10 (xac nhan qua TAH that): khi bao cao co CA 4 cot gia tri
  // (Quy nay/Luy ke nay/Quy truoc/Luy ke truoc) VA dung DUNG NAM THAT thay vi
  // chu "nay"/"truoc" (nen khoi NAM NAY/NAM TRUOC ngay tren khong khop), lay
  // THANG 2 cot DAU cua valueIndexes lam fallback la SAI: cot 1+2 la "Quy 2
  // nam 2026"/"Luy ke den cuoi quy 2 nam 2026" - CUNG 1 nam, khac LOAI ky (quy
  // vs luy ke), khong phai cap hien tai/ky truoc that. compareHeaderRecency
  // tra ve 0 (ca 2 cung nam 2026, khong phan biet duoc) nen giu nguyen vi tri
  // goc -> LNST Quy 2/2026 bi so sanh nham voi Luy ke 6 thang dau 2026 thay vi
  // Quy 2/2025. Uu tien cap cot "KHONG luy ke" (chi Quy don thuan, loai het
  // cot chua "LUY KE") truoc khi lay 2 cot dau - dam bao ghep dung QUY voi
  // QUY, LUY KE voi LUY KE khi so sanh theo vi tri/recency.
  //
  // CHAN 2026-08-10 (xac nhan qua CTR that, PHAT HIEN qua regression tren toan
  // corpus TRUOC KHI ghi cache - xem feedback_check_inflight_run_before_pushing_data_json
  // ve tinh than "kiem tra truoc khi day"): bo loc "LUY KE" o tren chi AN TOAN
  // khi CA 4 tieu de cot la van ban THAT rieng cho tung cot. CTR dung dang
  // "banner": 1 dong tieu de CHUNG "Số liệu lũy kế từ đầu năm đến cuối kỳ" phu
  // tren CA 4 cot gia tri (table.columns cua 3/4 cot la CHUOI RONG ""), con TEN
  // RIENG tung cot ("Quý II/2026"/"Quý II/2025"...) nam o 1 DONG DU LIEU rieng
  // ben duoi (giong kieu SHE, xem comment isNotesSectionTitleHeadingLine o
  // markdown-tables.ts) - khong phai header that. Khi do, cot mang banner
  // "chua chu LUY KE" o TREN lai la cot QUY (khong phai luy ke that), con cac
  // cot RONG "" (khong chua "LUY KE" vi khong co chu gi) duoc coi la
  // "khong luy ke" oan, chon nham cap 2 cot [4,5] (Quy2025 + Luy ke 2026) lam
  // hien tai/ky truoc - dao lon hoan toan gia tri hien thi. Chi kich hoat bo
  // loc khi TAT CA cot gia tri co tieu de KHONG RONG (moi cot co van ban rieng
  // that su) - dam bao dung dung truong hop TAH (4 tieu de day du, khac nhau),
  // tranh hoan toan truong hop banner/rong nhu CTR.
  const allValueHeadersNonEmpty = valueIndexes.every((i) => normalizeLabelText(table.columns[i] ?? '') !== '');
  const nonCumulativeIndexes = allValueHeadersNonEmpty
    ? valueIndexes.filter((i) => !normalizeLabelText(table.columns[i] ?? '').includes('LUY KE'))
    : [];

  // CHAN 2026-08-10 (xac nhan qua FTM that, PHAT HIEN CUNG dot regression voi
  // CTR): tieu de "khong rong" khong dam bao la van ban PHAN BIET duoc nam/ky -
  // FTM dung tieu de banner LAP LAI y het nhau ("Quy II"/"Luy ke"/"Quy II"/
  // "Luy ke", khong nam thang gi ca), ten cot THAT (kem nam ro rang) lai nam o
  // 1 DONG DU LIEU rieng ben duoi (giong CTR/SHE). Cap "khong luy ke" loc duoc
  // ([idx Quy II dau, idx Quy II sau]) THIEU tin hieu de compareHeaderRecency
  // phan biet chieu (2 tieu de y het "Quy II") -> recency=0 -> code cu
  // (truoc do) mac dinh giu vi tri [fallbackFirst=hien tai], nhung o day
  // fallbackFirst LAI la cot NAM CU HON (theo thu tu that trong file - xac
  // nhan qua FTM: cot 2025 dung TRUOC cot 2026, nguoc voi da so bao cao) ->
  // gan sai chieu hien tai/ky truoc, dao nguoc dau %. Vi KHONG CO tin hieu nao
  // (ca chu "nay"/"truoc" LAN nam/ngay thang) de xac dinh chieu that su cho
  // CHINH cap da loc, an toan hon la BO qua uu tien loc "LUY KE" trong truong
  // hop nay (quay ve vi tri THO tren toan bo valueIndexes nhu code cu, KHONG
  // tu suy doan chieu) - chi giu uu tien loc khi no THAT SU giup
  // compareHeaderRecency ra ket qua RO RANG (recency != 0), tranh doi tu "sai
  // 1 kieu" (cu, tron quy+luy ke) sang "sai kieu khac" (moi, dung cap quy
  // nhung dao chieu).
  const filteredRecency =
    nonCumulativeIndexes.length >= 2
      ? compareHeaderRecency(table.columns[nonCumulativeIndexes[0]] ?? '', table.columns[nonCumulativeIndexes[1]] ?? '')
      : 0;
  const candidateIndexes = nonCumulativeIndexes.length >= 2 && filteredRecency !== 0 ? nonCumulativeIndexes : valueIndexes;

  const [fallbackFirst, fallbackSecond] = candidateIndexes;
  if (fallbackFirst === undefined || fallbackSecond === undefined) return null;
  const recency = compareHeaderRecency(table.columns[fallbackFirst] ?? '', table.columns[fallbackSecond] ?? '');
  if (recency < 0) return { currentIndex: fallbackSecond, priorIndex: fallbackFirst };
  return { currentIndex: fallbackFirst, priorIndex: fallbackSecond };
}

export function computePercentChange(current: number | null, prior: number | null): number | null {
  if (current === null || prior === null) return null;
  if (prior === 0) return null; // khong tinh % tang truong tu goc 0 (vo cuc/khong xac dinh)
  return ((current - prior) / Math.abs(prior)) * 100;
}

function tierFor(percentChange: number | null, thresholds: Thresholds | null): 'level1' | 'level2' | null {
  if (percentChange === null || thresholds === null) return null;
  if (percentChange >= thresholds.level2) return 'level2';
  if (percentChange >= thresholds.level1) return 'level1';
  return null;
}

const NO_UNRELIABLE_CELLS: Set<string> = new Set();
const NO_UNRELIABLE_CELLS_BY_TABLE: UnreliableCells = { balanceSheet: NO_UNRELIABLE_CELLS, incomeStatement: NO_UNRELIABLE_CELLS };

// offBalanceSheet (rieng CTCK) co CUNG hinh dang cot voi balanceSheet (Ma so/
// Chi tieu/Thuyet minh/2 cot gia tri "cuoi ky"/"dau nam") nen dung lai chinh
// ham balanceSheetPeriodColumns(), khong can viet rieng.
//
// unreliableCells (tu ExtractFinancialStatementsResult) chi co gia tri thuc
// su cho balanceSheet/incomeStatement (2026-07-12, mo rong tu ban dau CHI co
// incomeStatement - xem findAllGroupSumMismatches, lib/export/validate-statements.ts)
// - offBalanceSheet LUON dung Set RONG (chua co kiem tra cheo rieng cho bang
// nay) de tranh rowIndex trung ngau nhien giua cac bang khac nhau bi hieu nham.
// Thu tu hien cot yeu cau nguoi dung 2026-07-14: KQKD (incomeStatement) truoc,
// roi toi BCDKT (balanceSheet), cuoi cung la ngoai bang (offBalanceSheet, chi
// CTCK/bank). Sap xep O DAY (khong doi thu tu khai bao trong tung mang
// *_METRICS) de khong dung cham logic finder/nhan dien dong - sort on truoc
// khi map giu nguyen thu tu tuong doi giua cac chi tieu cung 1 statement (Array.sort
// da la stable tu ES2019).
const STATEMENT_ORDER: Record<MetricDef['statement'], number> = {
  incomeStatement: 0,
  balanceSheet: 1,
  offBalanceSheet: 2,
};

function buildAnalysisRows(statements: FinancialStatements, metrics: MetricDef[], unreliableCells: UnreliableCells): AnalysisRow[] {
  const balanceSheetPeriods = balanceSheetPeriodColumns(statements.balanceSheet);
  const incomeStatementPeriods = incomeStatementPeriodColumns(statements.incomeStatement);
  const offBalanceSheetPeriods = balanceSheetPeriodColumns(statements.offBalanceSheet);
  const orderedMetrics = [...metrics].sort((a, b) => STATEMENT_ORDER[a.statement] - STATEMENT_ORDER[b.statement]);

  return orderedMetrics.map((metric) => {
    const table =
      metric.statement === 'balanceSheet'
        ? statements.balanceSheet
        : metric.statement === 'offBalanceSheet'
          ? statements.offBalanceSheet
          : statements.incomeStatement;
    const periods =
      metric.statement === 'balanceSheet'
        ? balanceSheetPeriods
        : metric.statement === 'offBalanceSheet'
          ? offBalanceSheetPeriods
          : incomeStatementPeriods;

    if (periods === null) {
      return { label: metric.label, percentChange: null, tier: null, unreliable: false, currentValue: null, priorValue: null };
    }

    const unreliableCellsForTable =
      metric.statement === 'balanceSheet'
        ? unreliableCells.balanceSheet
        : metric.statement === 'incomeStatement'
          ? unreliableCells.incomeStatement
          : NO_UNRELIABLE_CELLS;
    const current = sumFindersAtColumn(table, metric.finders, periods.currentIndex, unreliableCellsForTable);
    const prior = sumFindersAtColumn(table, metric.finders, periods.priorIndex, unreliableCellsForTable);
    const unreliable = current.unreliable || prior.unreliable;
    const percentChange = unreliable ? null : computePercentChange(current.value, prior.value);
    return {
      label: metric.label,
      percentChange,
      tier: tierFor(percentChange, metric.thresholds),
      unreliable,
      currentValue: current.value,
      priorValue: prior.value,
    };
  });
}

// Dispatch theo businessType: 'other' dung 22 chi tieu (yeu cau user
// 2026-07-08, +1 "DT Chua Thuc Hien" 2026-08-17), 'insurance' dung 17 chi tieu rieng (yeu cau user 2026-07-10,
// mau B01/B02a-DNPNT), 'securities' dung 30 chi tieu rieng (yeu cau user
// 2026-07-11, mau B01-CTCK/B02-CTCK), 'bank' dung 18 chi tieu rieng (yeu cau
// user 2026-07-12, mau B02a/B03a-TCTD-HN).
export function computeAnalysisRows(
  statements: FinancialStatements,
  businessType: BusinessType,
  unreliableCells: UnreliableCells = NO_UNRELIABLE_CELLS_BY_TABLE
): AnalysisRow[] {
  if (businessType === 'insurance') {
    return buildAnalysisRows(statements, INSURANCE_METRICS, unreliableCells);
  }
  if (businessType === 'securities') {
    return buildAnalysisRows(statements, SECURITIES_METRICS, unreliableCells);
  }
  if (businessType === 'bank') {
    return buildAnalysisRows(statements, BANK_METRICS, unreliableCells);
  }
  return buildAnalysisRows(statements, OTHER_METRICS, unreliableCells);
}
