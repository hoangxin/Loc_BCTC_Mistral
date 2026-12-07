// Do RIENG tac dong cua viec them 'BANG CAN DOI KE TOAN' vao
// COVER_PAGE_SECTION_NAME_MARKERS (markdown-tables.ts).
//
// isCoverPageOrSummaryTable() dem so marker ten-muc xuat hien trong TOAN BO
// text cua bang (ten cot + MOI o cua MOI dong), >=2 la XOA ca bang. Nen them 1
// marker la con dao 2 luoi:
//   LOI: bang "Muc luc" cua bao cao chi dung ten CU se dem du 2 -> loai dung.
//   HAI: 1 bang BCDKT THAT ma OCR dan ca tieu de vao, hoac bao cao dung CA 2
//        ten (551 bao cao!), co the dat 2 -> mat ca bang BCDKT.
//
// Cach do: voi moi khoi bang markdown, dem so marker ten-muc KHONG ke marker
// moi, roi xem bang nao chuyen tu "<2" sang ">=2" khi THEM marker moi. Voi moi
// bang nhu vay, in so dong co >=2 o SO (dau hieu bang chi tieu that) de phan
// biet muc luc (0-1 so/dong) voi bang BCDKT that (hang chuc dong co so).
//
// Dung: npx tsx scripts/_debug-tt99-coverpage-2026-12-07.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { normalizeLabelText } from '../lib/export/statement-shared';

const NEW_MARKER = 'BANG CAN DOI KE TOAN';
const OLD_MARKERS = [
  'BAO CAO TINH HINH TAI CHINH',
  'BAO CAO KET QUA HOAT DONG',
  'BAO CAO LUU CHUYEN TIEN TE',
  'THUYET MINH BAO CAO TAI CHINH',
  'BAO CAO CUA BAN TONG GIAM DOC',
  'BAO CAO CUA BAN GIAM DOC',
  'BAO CAO KIEM TOAN',
];

const dir = 'data/ocr-markdown';
let flipped = 0;
const risky: string[] = [];
const benign: string[] = [];

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  const lines = markdown.split(/\r?\n/);
  let block: string[] = [];
  const blocks: string[][] = [];
  for (const line of lines) {
    if (line.trimStart().startsWith('|')) block.push(line);
    else if (block.length) {
      blocks.push(block);
      block = [];
    }
  }
  if (block.length) blocks.push(block);

  for (const b of blocks) {
    const norm = normalizeLabelText(b.join(' | '));
    const before = OLD_MARKERS.reduce((n, m) => n + (norm.includes(m) ? 1 : 0), 0);
    if (before >= 2) continue; // da bi loai tu truoc, marker moi khong doi gi
    if (!norm.includes(NEW_MARKER)) continue;
    if (before + 1 < 2) continue; // van <2, khong doi gi
    flipped++;
    // Dem so dong "co so lieu": >=2 o chua so >=4 chu so
    const dataRows = b.filter((line) => (line.match(/\b\d[\d.,\s]{3,}/g) ?? []).length >= 2).length;
    const tag = `${file.replace(/\.md$/, '')}  dong=${b.length} dong_co_so=${dataRows}`;
    if (dataRows >= 5) risky.push(tag);
    else benign.push(tag);
  }
}

console.log(`Bang chuyen tu "khong phai trang bia" -> "trang bia" khi them '${NEW_MARKER}': ${flipped}`);
console.log(`\n=== NGUY HIEM (>=5 dong co so lieu: co the la BCDKT/KQKD THAT bi xoa) : ${risky.length} ===`);
for (const r of risky.slice(0, 40)) console.log('  ' + r);
console.log(`\n=== LANH (<5 dong co so: dung la muc luc/trang bia) : ${benign.length} ===`);
for (const r of benign.slice(0, 40)) console.log('  ' + r);
