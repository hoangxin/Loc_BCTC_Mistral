// DO AN TOAN truoc khi them marker TRAN 'TIEN' vao
// KNOWN_BALANCE_SHEET_LEVEL1_CONTENT (lib/export/statement-shared.ts).
//
// Van de: nhieu DN khong co khoan tuong duong tien nen ghi muc 110 TRONG KHONG
// la "Tien" (vd HAG Q2/2026: "I. Tiền | 110"). Danh sach nhom cap 1-2 chi co
// 'TIEN VA CAC KHOAN TUONG DUONG TIEN' nen dong NHOM nay khong duoc nhan, ca
// khoi 110 dong gop 0 vao tong "cac muc con cua TS ngan han" -> bao lech sai
// dung bang gia tri dong do (HAG: 1.243.494.285).
//
// Rui ro cua marker tran: dong con ma 111 cung ten Y HET ("1. Tien"), neu CA
// HAI cung duoc nhan la dong nhom thi bi dem 2 LAN - nguy hiem hon ca loi dang
// sua. Co che chong trung da co san (isDuplicateKnownBalanceSheetLevel1Row:
// chi lan xuat hien DAU TIEN trong pham vi duoc tinh), nhung PHAI DO truoc chu
// khong tin suong.
//
// Script nay liet kem KHONG GIOI HAN moi dong BCDKT co nhan canonical hoa ve
// dung "TIEN", kem ngu canh: nam trong doan TS ngan han hay khong, la lan xuat
// hien thu may trong doan, va gia tri - de thay co dong nao KHAC NGHIA bi khop
// nham khong.
//
// Dung: npx tsx scripts/_debug-tien-bare-2026-12-14.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';

// Ban sao cua canonicalGroupKey (ham noi bo, khong export) - du de do
function canon(label: string): string {
  return normalizeLabelText(label)
    .replace(/^[IVXLCDM]+[.\/)\-]+\s*/i, '')
    .replace(/^[A-Z][.\/)\-]+\s*/, '')
    .replace(/^\d+[.\/)\-]+\s*/, '')
    .replace(/[“”"'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.,;:]+$/, '');
}

const dir = 'data/ocr-markdown';
type Hit = { file: string; type: string; rowIdx: number; label: string; inShortTerm: boolean; nth: number; value: string };
const hits: Hit[] = [];
const byType = new Map<string, number>();

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  const businessType = classifyBusinessType(markdown);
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

  // Khoanh doan TS ngan han: tu dong "TAI SAN NGAN HAN" den "TAI SAN DAI HAN"
  let shortStart = -1;
  let shortEnd = bs.rows.length;
  bs.rows.forEach((r, i) => {
    const c = canon(String(r[li] ?? ''));
    if (shortStart < 0 && c === 'TAI SAN NGAN HAN') shortStart = i;
    else if (shortStart >= 0 && shortEnd === bs.rows.length && c === 'TAI SAN DAI HAN') shortEnd = i;
  });

  let nth = 0;
  bs.rows.forEach((r, i) => {
    const raw = String(r[li] ?? '');
    if (canon(raw) !== 'TIEN') return;
    nth++;
    const value = r.map((c) => (typeof c === 'number' ? c : null)).find((c) => c !== null);
    hits.push({
      file: file.replace(/\.md$/, ''),
      type: businessType,
      rowIdx: i,
      label: raw.trim().slice(0, 60),
      inShortTerm: shortStart >= 0 && i > shortStart && i < shortEnd,
      nth,
      value: value === undefined || value === null ? '-' : String(value),
    });
    byType.set(businessType, (byType.get(businessType) ?? 0) + 1);
  });
}

console.log(`=== ${hits.length} dong BCDKT co nhan canonical = "TIEN" ===`);
console.log('phan theo loai hinh:', [...byType.entries()].map(([k, v]) => `${k}=${v}`).join(', '));

const outside = hits.filter((h) => !h.inShortTerm);
console.log(`\n--- ${outside.length} dong NAM NGOAI doan TS ngan han (rui ro khop nham) ---`);
for (const h of outside.slice(0, 40)) {
  console.log(`  ${h.file} [${h.type}] dong ${h.rowIdx} lan#${h.nth}: "${h.label}" = ${h.value}`);
}

const first = hits.filter((h) => h.inShortTerm && h.nth === 1);
const repeat = hits.filter((h) => h.inShortTerm && h.nth > 1);
console.log(`\n--- trong TS ngan han: ${first.length} dong la lan XUAT HIEN DAU (se duoc tinh la nhom)`);
console.log(`--- trong TS ngan han: ${repeat.length} dong LAP LAI (co che chong trung phai loai)`);

// Cac cach viet nhan goc khac nhau
const forms = new Map<string, number>();
for (const h of hits) forms.set(h.label, (forms.get(h.label) ?? 0) + 1);
console.log(`\n=== ${forms.size} cach viet nhan goc ===`);
for (const [l, n] of [...forms.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`${String(n).padStart(4)}  "${l}"`);
}

// Bao cao co dung 2 dong (110 nhom + 111 con) - ca can co che chong trung
const files = new Map<string, number>();
for (const h of hits) files.set(h.file, (files.get(h.file) ?? 0) + 1);
const twoPlus = [...files.entries()].filter(([, n]) => n >= 2);
console.log(`\n=== ${twoPlus.length} bao cao co TU 2 dong "Tien" tro len (can co che chong trung) ===`);
for (const [f, n] of twoPlus.slice(0, 30)) console.log(`  ${f}: ${n} dong`);
