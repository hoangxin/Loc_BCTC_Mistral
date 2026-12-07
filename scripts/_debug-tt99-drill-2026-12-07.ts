// Khoan sau 1 loai canh bao: in cac dong cua doan lien quan + danh dau dong
// nao duoc tinh vao tong, de biet ten chi tieu nao bi bo sot. Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-drill-2026-12-07.ts <loai> [so-bao-cao]
//   loai = vcsh | tsnh | tsdh | kqkd
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { validateFinancialStatements } from '../lib/export/validate-statements';
import {
  findLabelColumnIndex,
  isLikelySubtotalRow,
  normalizeLabelText,
} from '../lib/export/statement-shared';

const KIND = (process.argv[2] ?? 'vcsh') as 'vcsh' | 'tsnh' | 'tsdh' | 'kqkd';
const LIMIT = Number(process.argv[3] ?? 3);

const NEEDLE: Record<string, string> = {
  vcsh: 'Tong cac muc trong Von chu so huu',
  tsnh: 'Tong cac muc trong TS ngan han',
  tsdh: 'Tong cac muc trong TS dai han',
  kqkd: 'Tong cac dong con cua',
};
const SECTION_START: Record<string, string> = {
  vcsh: 'VON CHU SO HUU',
  tsnh: 'TAI SAN NGAN HAN',
  tsdh: 'TAI SAN DAI HAN',
  kqkd: '',
};

const dir = 'data/ocr-markdown';
let shown = 0;

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  if (shown >= LIMIT) break;
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  if (classifyBusinessType(markdown) !== 'other') continue;
  let statements;
  try {
    statements = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  let issues;
  try {
    issues = validateFinancialStatements(statements, 'other');
  } catch {
    continue;
  }
  const hit = issues.find((i) => i.message.includes(NEEDLE[KIND]));
  if (!hit) continue;

  const table = KIND === 'kqkd' ? statements.incomeStatement : statements.balanceSheet;
  if (!table?.rows?.length) continue;
  shown++;
  const li = findLabelColumnIndex(table.columns, table.rows);
  console.log(`\n=============== ${file} ===============`);
  console.log(`canh bao: ${hit.message}`);
  console.log(`cot: ${JSON.stringify(table.columns)} (cot nhan = ${li})`);

  let from = 0;
  if (SECTION_START[KIND]) {
    const idx = table.rows.findIndex(
      (r) =>
        typeof r[li] === 'string' &&
        normalizeLabelText(r[li] as string).includes(SECTION_START[KIND]) &&
        isLikelySubtotalRow(table, r, li),
    );
    if (idx >= 0) from = idx;
  }
  const to = Math.min(table.rows.length - 1, from + 34);
  for (let i = from; i <= to; i++) {
    const row = table.rows[i];
    const raw = String(row[li] ?? '');
    const sub = isLikelySubtotalRow(table, row, li) ? 'SUB' : '   ';
    const vals = row.filter((_, k) => k !== li && typeof row[k] === 'number');
    console.log(`  ${String(i).padStart(3)} ${sub} | ${raw.slice(0, 68).padEnd(68)} | ${vals.slice(0, 2).join(' , ')}`);
  }
}
if (shown === 0) console.log('Khong tim thay bao cao nao khop loai canh bao nay.');
