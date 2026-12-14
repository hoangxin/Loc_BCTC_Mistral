// Kiem tra 2 chu de cua bai Vietstock ky 3 + ky 4 (TT99/2025) tren toan corpus:
//   KY 3: "Dau tu nam giu den ngay dao han" nuot cac khoan cho vay; them 3 dong
//         moi (ma 124 du phong HTM ngan han, 125 dau tu ngan han khac, 126 du
//         phong dau tu ngan han khac) + ma 264/266 ben dai han; BO ma 135/215
//         "Phai thu ve cho vay".
//   KY 4: tach vat nuoi/cay trong khoi "Hang ton kho" sang "Tai san sinh hoc"
//         ngan han (ma 150: 151/152/153) va dai han (ma 230: 231 -> 232/233 ->
//         234/235, 236/237/238).
//
// Cau hoi can tra loi bang SO LIEU, khong doan: nhung bao cao CO cac dong moi
// nay co bi lech tong "TS ngan han"/"TS dai han"/"Dau tu tai chinh" khong?
//
// Dung: npx tsx scripts/_debug-tt99-k34-2026-12-14.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';
// LUU Y: PHAI dung validateFinancialStatements, KHONG dung
// findAllGroupSumMismatches. Lan dau viet script nay toi dung nham ham thu 2 va
// no tra ve mang RONG cho ca HAG Q2/2026 (bao cao chac chan CO canh bao "Tong
// cac muc trong TS ngan han khong khop" trong cache) - tuc ket luan "0 bao cao
// lech" la GIA. Xem scripts/_debug-tt99-selftest-2026-12-14.ts: no chay dung
// HAG de chung minh bo loc that su bat duoc lech.
import { validateFinancialStatements } from '../lib/export/validate-statements';

type Theme = 'sinh-hoc' | 'dau-tu-moi' | 'cho-vay-cu';
const THEME_MARKERS: Record<Theme, string[]> = {
  'sinh-hoc': ['TAI SAN SINH HOC'],
  // 3 dong CHI co o mau TT99
  'dau-tu-moi': ['DU PHONG DAU TU NAM GIU DEN NGAY DAO HAN', 'DAU TU NGAN HAN KHAC', 'DAU TU DAI HAN KHAC'],
  // 2 dong TT99 da BO - con sot lai o bao cao nao?
  'cho-vay-cu': ['PHAI THU VE CHO VAY'],
};

const dir = 'data/ocr-markdown';
const stats: Record<Theme, { total: number; withMismatch: string[] }> = {
  'sinh-hoc': { total: 0, withMismatch: [] },
  'dau-tu-moi': { total: 0, withMismatch: [] },
  'cho-vay-cu': { total: 0, withMismatch: [] },
};
// Moi nhan "la" quanh 2 chu de - de soi tay xem co nhan nao code chua biet
const bioLabels = new Map<string, number>();

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  if (classifyBusinessType(markdown) !== 'other') continue;
  let st;
  try {
    st = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  const bs = st.balanceSheet;
  if (!bs?.rows?.length) continue;
  const li = findLabelColumnIndex(bs.columns, bs.rows);
  if (li < 0) continue;

  const labels = bs.rows.map((r) => (typeof r[li] === 'string' ? normalizeLabelText(r[li] as string) : ''));
  const short = file.replace(/\.md$/, '');

  // Chi lay canh bao lech tong cua BCDKT phan TAI SAN
  let assetMismatch = '';
  try {
    for (const issue of validateFinancialStatements(st, 'other')) {
      const text = typeof issue === 'string' ? issue : (issue.message ?? JSON.stringify(issue));
      if (/TS ngan han|TS dai han/i.test(text)) {
        assetMismatch = text.slice(0, 150);
        break;
      }
    }
  } catch {
    /* bo qua */
  }

  for (const theme of Object.keys(THEME_MARKERS) as Theme[]) {
    const hit = labels.some((l) => THEME_MARKERS[theme].some((m) => l.includes(m)));
    if (!hit) continue;
    stats[theme].total++;
    if (assetMismatch) stats[theme].withMismatch.push(`${short}: ${assetMismatch}`);
  }

  for (const l of labels) {
    if (!l.includes('SINH HOC') && !l.includes('SUC VAT') && !l.includes('VAT NUOI') && !l.includes('CAY TRONG')) continue;
    bioLabels.set(l, (bioLabels.get(l) ?? 0) + 1);
  }
}

for (const theme of Object.keys(THEME_MARKERS) as Theme[]) {
  const s = stats[theme];
  console.log(`\n=== ${theme}: ${s.total} bao cao co dong nay; ${s.withMismatch.length} bao cao kem lech tong TAI SAN ===`);
  for (const line of s.withMismatch.slice(0, 15)) console.log('  ' + line);
}

console.log(`\n=== MOI nhan BCDKT lien quan sinh hoc (${bioLabels.size} cach viet) ===`);
for (const [l, n] of [...bioLabels.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`${String(n).padStart(4)}  ${l}`);
}
