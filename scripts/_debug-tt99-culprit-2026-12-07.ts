// Tim CHINH XAC dong gay lech: voi moi bao cao bi canh bao "tong cac muc
// trong <nhom> khong khop", tinh diff = (dong tong bao cao) - (tong tinh
// duoc), roi tim dong CHUA duoc tinh nao co gia tri DUNG BANG diff. Dong do
// chinh la ten chi tieu con bi bo sot. Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-culprit-2026-12-07.ts
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { validateFinancialStatements } from '../lib/export/validate-statements';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';
import type { StatementTable } from '../lib/export/statement-shared';

const dir = 'data/ocr-markdown';
const TOL = 1; // dong

// "...Tong cac muc trong <nhom> (sum) khong khop dong <nhom> (reported)"
const RE_GROUP = /Tong cac muc (?:trong|cua) "?(.+?)"? \((-?\d+)\) khong khop dong "?(.+?)"? \((-?\d+)\)/;
// "...Tong cac dong con cua "X" (sum) khong khop chinh dong "X" (reported)"
const RE_CHILD = /Tong cac dong con cua "(.+?)" \((-?\d+)\) khong khop chinh dong "(.+?)" \((-?\d+)\)/;

const culprits = new Map<string, { n: number; files: string[] }>();
let scanned = 0;
let withMismatch = 0;
let pinpointed = 0;
let unexplained = 0;

function rowNumbers(table: StatementTable, row: (string | number | null)[], li: number): number[] {
  const out: number[] = [];
  row.forEach((cell, i) => {
    if (i !== li && typeof cell === 'number') out.push(cell);
  });
  return out;
}

function canon(label: string): string {
  return normalizeLabelText(label)
    .replace(/^([IVXLCDM]+|[A-Z]|\d+)(?:\s+|\s*[.\/)-]+\s*)/, '')
    .replace(/^[-+*•]\s*/, '')
    .replace(/\s*\(\s*\d+\s*=[^)]*\)\s*$/, '')
    .replace(/\*/g, '')
    .trim();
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
  scanned++;
  let issues;
  try {
    issues = validateFinancialStatements(statements, 'other');
  } catch {
    continue;
  }
  for (const issue of issues) {
    const m = RE_GROUP.exec(issue.message) ?? RE_CHILD.exec(issue.message);
    if (!m) continue;
    withMismatch++;
    const sum = Number(m[2]);
    const reported = Number(m[4]);
    const diff = reported - sum;
    if (!Number.isFinite(diff) || Math.abs(diff) < 1000) continue;
    const table = issue.table === 'incomeStatement' ? statements.incomeStatement : statements.balanceSheet;
    if (!table?.rows?.length) continue;
    const li = findLabelColumnIndex(table.columns, table.rows);
    if (li < 0) continue;
    // Tim dong co gia tri = diff (hoac = -diff: dong bi tinh THEM)
    let found = false;
    for (const row of table.rows) {
      const raw = String(row[li] ?? '').trim();
      if (!raw) continue;
      const nums = rowNumbers(table, row, li);
      if (!nums.some((v) => Math.abs(v - diff) <= TOL || Math.abs(v + diff) <= TOL)) continue;
      const key = `${diff > 0 ? 'BO SOT' : 'TINH THEM'} | ${canon(raw)}`;
      if (!key.split('| ')[1] || key.split('| ')[1].length < 4) continue;
      const cur = culprits.get(key) ?? { n: 0, files: [] };
      cur.n++;
      if (cur.files.length < 5) cur.files.push(file.replace(/\.md$/, ''));
      culprits.set(key, cur);
      found = true;
      break;
    }
    if (found) pinpointed++;
    else unexplained++;
  }
}

console.log(`Bao cao quet: ${scanned}; canh bao lech tong: ${withMismatch}; khoanh dung dong: ${pinpointed}; khong giai thich duoc: ${unexplained}\n`);
const sorted = [...culprits.entries()].sort((a, b) => b[1].n - a[1].n);
for (const [key, v] of sorted.slice(0, 45)) {
  console.log(`${String(v.n).padStart(5)}  ${key}`);
  console.log(`       vd: ${v.files.join(', ')}`);
}
