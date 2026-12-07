// In toan bo nhan LCTT cua 1 bao cao (mac dinh HSG Q2 hop nhat) de doi chieu
// voi markdown goc - dung de xac minh 3 dong LCTT bien mat sau khi them neo
// TT99 la RAC bi loai dung hay dong THAT bi mat.
//
// Dung: npx tsx scripts/_debug-tt99-hsg-2026-12-07.ts [ten-file-khong-duoi-md]
// Khong goi OCR.
import { readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { findLabelColumnIndex } from '../lib/export/statement-shared';

const name = process.argv[2] ?? 'HSG__2026Q2Hopnhat';
const markdown = readFileSync(`data/ocr-markdown/${name}.md`, 'utf-8');
const st = parseStatementsFromMarkdown(markdown);

for (const key of ['balanceSheet', 'incomeStatement', 'cashFlow'] as const) {
  const t = st[key];
  console.log(`\n=== ${key}: ${t?.rows?.length ?? 0} dong ===`);
  if (!t?.rows?.length) continue;
  console.log(`cot: ${JSON.stringify(t.columns)}`);
  const li = findLabelColumnIndex(t.columns, t.rows);
  t.rows.forEach((row, i) => {
    console.log(`${String(i).padStart(3)}  ${String(row[li] ?? '')}  ||  ${row.filter((_, j) => j !== li).join(' | ')}`);
  });
}
