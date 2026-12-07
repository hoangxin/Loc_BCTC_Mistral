// Do an toan cho 3 marker rong nhat vua them (2026-12-07):
//   (1) 'TY LIEN DANH'            - ma 27, bat loi OCR/chinh ta "lien danh"
//   (2) 'LOI NHUAN CHUA PHAN PHOI'- cap con truc tiep cua Von chu so huu
// Voi moi marker, liet ke KHONG GIOI HAN moi nhan khop, va danh dau nhan nao
// THUC CHAT la dong KHAC bi OCR dan vao (chua them 1 tu khoa chi tieu khac)
// hoac la dong CAP 4 (chi tiet cua ma 420).
//
// Dung: npx tsx scripts/_debug-tt99-liendanh-2026-12-07.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';

// Tu khoa cua CHI TIEU KHAC: neu nhan chua ca marker LAN 1 trong so nay thi
// gan nhu chac chan OCR da dan 2 dong vao nhau.
const OTHER_METRIC_WORDS = [
  'CHI PHI QUAN LY DOANH NGHIEP',
  'CHI PHI BAN HANG',
  'CHI PHI TAI CHINH',
  'DOANH THU HOAT DONG TAI CHINH',
  'LOI NHUAN GOP',
  'LOI NHUAN THUAN TU HOAT DONG KINH DOANH',
  'GIA VON HANG BAN',
];
// Tu chi KY: dau hieu dong CAP 4 (chi tiet cua "Loi nhuan sau thue chua phan
// phoi"), khong phai cap con truc tiep cua Von chu so huu.
const PERIOD_WORDS = ['NAM TRUOC', 'NAM NAY', 'KY TRUOC', 'KY NAY', 'LUY KE', 'UY KE', 'DEN CUOI'];

const dir = 'data/ocr-markdown';

type Hit = { n: number; files: string[] };
const liendanh = new Map<string, Hit>();
const chuaphanphoi = new Map<string, Hit>();

function add(map: Map<string, Hit>, label: string, file: string) {
  const cur = map.get(label) ?? { n: 0, files: [] };
  cur.n++;
  if (cur.files.length < 3) cur.files.push(file);
  map.set(label, cur);
}

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  if (classifyBusinessType(markdown) !== 'other') continue;
  let st;
  try {
    st = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  const short = file.replace(/\.md$/, '');

  const is = st.incomeStatement;
  if (is?.rows?.length) {
    const li = findLabelColumnIndex(is.columns, is.rows);
    if (li >= 0)
      for (const row of is.rows) {
        const raw = row[li];
        if (typeof raw !== 'string') continue;
        const n = normalizeLabelText(raw);
        if (n.includes('TY LIEN DANH')) add(liendanh, n, short);
      }
  }

  const bs = st.balanceSheet;
  if (bs?.rows?.length) {
    const li = findLabelColumnIndex(bs.columns, bs.rows);
    if (li >= 0)
      for (const row of bs.rows) {
        const raw = row[li];
        if (typeof raw !== 'string') continue;
        const n = normalizeLabelText(raw);
        if (n.includes('LOI NHUAN CHUA PHAN PHOI')) add(chuaphanphoi, n, short);
      }
  }
}

function report(title: string, map: Map<string, Hit>, badWords: string[], badTag: string) {
  const sorted = [...map.entries()].sort((a, b) => b[1].n - a[1].n);
  let ok = 0;
  let bad = 0;
  console.log(`\n=== ${title} (${sorted.length} nhan khac nhau) ===`);
  for (const [label, v] of sorted) {
    const isBad = badWords.some((w) => label.includes(w));
    if (isBad) bad += v.n;
    else ok += v.n;
    console.log(`${isBad ? badTag : '  OK  '} ${String(v.n).padStart(4)}  ${label}`);
    if (isBad) console.log(`         vd: ${v.files.join(', ')}`);
  }
  console.log(`-> dung: ${ok} lan; SAI (${badTag.trim()}): ${bad} lan`);
}

report("Nhan KQKD chua 'TY LIEN DANH'", liendanh, OTHER_METRIC_WORDS, ' DAN! ');
report("Nhan BCDKT chua 'LOI NHUAN CHUA PHAN PHOI'", chuaphanphoi, PERIOD_WORDS, ' CAP4 ');
