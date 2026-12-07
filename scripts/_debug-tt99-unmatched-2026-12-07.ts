// Kiem ke cac dong CO GIA TRI nhung KHONG duoc tinh vao tong, tren toan
// corpus - de biet CHINH XAC ten chi tieu nao con bi bo sot (thay vi doan).
// Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-unmatched-2026-12-07.ts <vcsh|level1>
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import {
  findLabelColumnIndex,
  isKnownCap4Label,
  isLikelySubtotalRow,
  normalizeLabelText,
  valueColumnIndexes,
  equityDirectChildRows,
} from '../lib/export/statement-shared';
import type { StatementTable } from '../lib/export/statement-shared';

const MODE = (process.argv[2] ?? 'vcsh') as 'vcsh' | 'level1';
const dir = 'data/ocr-markdown';

const missed = new Map<string, { n: number; files: string[] }>();

function note(label: string, file: string) {
  const key = normalizeLabelText(label)
    .replace(/^([IVXLCDM]+|[A-Z]|\d+)(?:\s+|\s*[.\/)-]+\s*)/, '')
    .replace(/^-\s*/, '')
    .replace(/\s*\(\s*\d+\s*=[^)]*\)\s*$/, '')
    .trim();
  if (!key || key.length < 4) return;
  const cur = missed.get(key) ?? { n: 0, files: [] };
  cur.n++;
  if (cur.files.length < 4) cur.files.push(file.replace(/\.md$/, ''));
  missed.set(key, cur);
}

function hasValue(table: StatementTable, row: (string | number | null)[]): boolean {
  return valueColumnIndexes(table).some((i) => typeof row[i] === 'number' && row[i] !== 0);
}

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  if (classifyBusinessType(markdown) !== 'other') continue;
  let statements;
  try {
    statements = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  const table = statements.balanceSheet;
  if (!table?.rows?.length) continue;
  const li = findLabelColumnIndex(table.columns, table.rows);
  if (li < 0) continue;

  if (MODE === 'vcsh') {
    // Doan tu dong "VON CHU SO HUU" (dong tong) den dong "TONG CONG NGUON VON"
    const start = table.rows.findIndex(
      (r) =>
        typeof r[li] === 'string' &&
        normalizeLabelText(r[li] as string).includes('VON CHU SO HUU') &&
        isLikelySubtotalRow(table, r, li),
    );
    if (start < 0) continue;
    let end = table.rows.findIndex(
      (r, i) =>
        i > start &&
        typeof r[li] === 'string' &&
        /TONG CONG NGUON VON|TONG NGUON VON|TONG CONG NO VA VON/.test(normalizeLabelText(r[li] as string)),
    );
    if (end < 0) end = table.rows.length;
    const counted = new Set(equityDirectChildRows(table, li, start, end));
    for (let i = start + 1; i < end; i++) {
      const row = table.rows[i];
      const raw = String(row[li] ?? '').trim();
      if (!raw) continue;
      if (counted.has(row)) continue;
      if (isKnownCap4Label(raw)) continue;
      const n = normalizeLabelText(raw);
      // Bo qua dong tieu de cap trung gian "I. Von chu so huu" (trung ten cha)
      if (n.includes('VON CHU SO HUU') && isLikelySubtotalRow(table, row, li)) continue;
      if (!hasValue(table, row)) continue;
      note(raw, file);
    }
  }
}

const sorted = [...missed.entries()].sort((a, b) => b[1].n - a[1].n);
console.log(`=== Dong CO GIA TRI nhung KHONG duoc tinh vao tong (${MODE}) ===`);
for (const [label, v] of sorted.slice(0, 50)) {
  console.log(`${String(v.n).padStart(5)}  ${label}`);
  console.log(`       vd: ${v.files.join(', ')}`);
}
console.log(`\nTong so ten khac nhau: ${sorted.length}`);
