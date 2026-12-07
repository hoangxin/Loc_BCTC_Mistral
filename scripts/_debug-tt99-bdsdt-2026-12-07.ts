// An toan + do phu cho dong KQKD ma 21 (TT99/2025 + TT43/2026):
// "Lai/lo cua hoat dong ban, thanh ly bat dong san dau tu".
// Liet ke KHONG GIOI HAN moi nhan KQKD co chua "BAT DONG SAN DAU TU"/"BDSDT"
// va danh dau nhan nao khop marker HIEN TAI vs marker DU KIEN.
// Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-bdsdt-2026-12-07.ts
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';

const CURRENT = ['BAN, THANH LY BAT DONG SAN DAU TU'];
const PROPOSED = [
  'BAN, THANH LY BAT DONG SAN DAU TU',
  'BAN THANH LY BAT DONG SAN DAU TU',
  'BAN, THANH LY BDSDT',
  'BAN THANH LY BDSDT',
  'THANH LY BAT DONG SAN DAU TU',
  'THANH LY BDSDT',
];

const dir = 'data/ocr-markdown';
const labels = new Map<string, { n: number; files: string[] }>();

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  if (classifyBusinessType(markdown) !== 'other') continue;
  let statements;
  try {
    statements = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  const table = statements.incomeStatement;
  if (!table?.rows?.length) continue;
  const li = findLabelColumnIndex(table.columns, table.rows);
  if (li < 0) continue;
  for (const row of table.rows) {
    const raw = row[li];
    if (typeof raw !== 'string') continue;
    const norm = normalizeLabelText(raw);
    if (!norm.includes('BAT DONG SAN DAU TU') && !norm.includes('BDSDT')) continue;
    const cur = labels.get(norm) ?? { n: 0, files: [] };
    cur.n++;
    if (cur.files.length < 3) cur.files.push(file.replace(/\.md$/, ''));
    labels.set(norm, cur);
  }
}

const sorted = [...labels.entries()].sort((a, b) => b[1].n - a[1].n);
let nowHit = 0;
let newHit = 0;
let total = 0;
console.log('=== MOI nhan KQKD co "BAT DONG SAN DAU TU"/"BDSDT" ===');
console.log('cot 1: marker HIEN TAI khop? cot 2: marker DU KIEN khop?\n');
for (const [norm, v] of sorted) {
  const a = CURRENT.some((m) => norm.includes(m));
  const b = PROPOSED.some((m) => norm.includes(m));
  total += v.n;
  if (a) nowHit += v.n;
  if (b) newHit += v.n;
  console.log(`${a ? 'HT' : '--'} ${b ? 'DK' : '--'} ${String(v.n).padStart(4)}  ${norm}`);
  if (!b) console.log(`          vd: ${v.files.join(', ')}`);
}
console.log(`\nSo nhan khac nhau: ${sorted.length}; tong lan: ${total}; marker HIEN TAI khop: ${nowHit}; DU KIEN khop: ${newHit}`);
