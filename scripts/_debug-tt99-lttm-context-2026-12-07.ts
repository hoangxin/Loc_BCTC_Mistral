// In NGU CANH cac dong quanh "Loi the thuong mai" (Thong tu 43/2026 - BCTC hop
// nhat) trong BCDKT cua vai bao cao that, de biet dong nay la cap-1 doc lap hay
// dong con cua "Tai san dai han khac". Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-lttm-context-2026-12-07.ts [so-bao-cao]
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { normalizeLabelText, findLabelColumnIndex } from '../lib/export/statement-shared';

const dir = 'data/ocr-markdown';
const limit = Number(process.argv[2] ?? 6);
let shown = 0;

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  if (shown >= limit) break;
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  if (classifyBusinessType(markdown) !== 'other') continue;
  let statements;
  try {
    statements = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  const bs = statements.balanceSheet;
  if (!bs?.rows?.length) continue;
  const li = findLabelColumnIndex(bs.columns, bs.rows);
  if (li < 0) continue;
  const idx = bs.rows.findIndex(
    (r) => typeof r[li] === 'string' && normalizeLabelText(r[li] as string).includes('LOI THE THUONG MAI'),
  );
  if (idx < 0) continue;
  shown++;
  console.log(`\n================ ${file} ================`);
  console.log(`cot nhan = ${li}, cac cot: ${JSON.stringify(bs.columns)}`);
  for (let i = Math.max(0, idx - 8); i <= Math.min(bs.rows.length - 1, idx + 5); i++) {
    const mark = i === idx ? '>>' : '  ';
    console.log(`${mark} ${String(i).padStart(3)} | ${JSON.stringify(bs.rows[i])}`);
  }
}
if (shown === 0) console.log('Khong tim thay bao cao nao co "Loi the thuong mai".');
