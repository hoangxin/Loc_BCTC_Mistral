// Kiem ke TU VUNG chi tieu THAT tren toan corpus data/ocr-markdown, tach theo
// bao cao dung mau MOI (Thong tu 99/2025 + 43/2026) vs mau CU (Thong tu
// 200/2014). Muc dich: tim moi cho ten chi tieu DOI theo thong tu moi ma code
// con bam ten cu (bieu hien am tham = o trong, khong bao loi).
//
// Dung: npx tsx scripts/_debug-tt99-vocab-2026-12-07.ts [tu-khoa-grep]
//
// Khong goi OCR. Chi doc markdown da luu.
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { normalizeLabelText, findLabelColumnIndex } from '../lib/export/statement-shared';
import type { StatementTable } from '../lib/export/statement-shared';

const dir = 'data/ocr-markdown';
const grepArg = process.argv[2] ? normalizeLabelText(process.argv[2]) : null;

type Bucket = { newFmt: Set<string>; oldFmt: Set<string> };
const perStatement: Record<string, Bucket> = {
  balanceSheet: { newFmt: new Set(), oldFmt: new Set() },
  incomeStatement: { newFmt: new Set(), oldFmt: new Set() },
  cashFlow: { newFmt: new Set(), oldFmt: new Set() },
};
// label -> { newFmt: so bao cao, oldFmt: so bao cao }
const counts = new Map<string, { n: number; o: number; st: string }>();

let totalNew = 0;
let totalOld = 0;

function labelsOf(table: StatementTable | null | undefined): string[] {
  if (!table || !table.rows?.length) return [];
  const li = findLabelColumnIndex(table.columns, table.rows);
  if (li < 0) return [];
  const out: string[] = [];
  for (const row of table.rows) {
    const raw = row[li];
    if (typeof raw !== 'string') continue;
    const norm = normalizeLabelText(raw);
    if (!norm || norm.length < 4) continue;
    out.push(norm);
  }
  return out;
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
  // Dau hieu mau MOI: ten bao cao doi ("Bao cao tinh hinh tai chinh") HOAC
  // chi tieu doi ten ("cho phan bo"). Dung CA 2 de khong bo sot.
  const normDoc = normalizeLabelText(markdown);
  const isNew =
    normDoc.includes('BAO CAO TINH HINH TAI CHINH') ||
    normDoc.includes('CHO PHAN BO') ||
    normDoc.includes('99/2025');
  if (isNew) totalNew++;
  else totalOld++;

  for (const key of ['balanceSheet', 'incomeStatement', 'cashFlow'] as const) {
    const seen = new Set(labelsOf((statements as unknown as Record<string, StatementTable | undefined>)[key]));
    for (const label of seen) {
      perStatement[key][isNew ? 'newFmt' : 'oldFmt'].add(label);
      const k = `${key}\u0000${label}`;
      const cur = counts.get(k) ?? { n: 0, o: 0, st: key };
      if (isNew) cur.n++;
      else cur.o++;
      counts.set(k, cur);
    }
  }
}

console.log(`Bao cao nhom 'other': mau MOI = ${totalNew}, mau CU = ${totalOld}\n`);

if (grepArg) {
  console.log(`=== Cac nhan chua "${grepArg}" ===`);
  const hits = [...counts.entries()]
    .filter(([k]) => k.split('\u0000')[1].includes(grepArg))
    .sort((a, b) => b[1].n + b[1].o - (a[1].n + a[1].o));
  for (const [k, v] of hits.slice(0, 80)) {
    const [st, label] = k.split('\u0000');
    console.log(`  [${st}] moi=${v.n} cu=${v.o}  ${label}`);
  }
  process.exit(0);
}

// Nhan chi xuat hien (hoac xuat hien ap dao) o mau MOI => tu vung thong tu moi
console.log('=== Nhan DAC TRUNG mau MOI (ty le mau moi cao vot) ===');
for (const key of ['balanceSheet', 'incomeStatement', 'cashFlow'] as const) {
  console.log(`\n--- ${key} ---`);
  const rows = [...counts.entries()]
    .filter(([k, v]) => v.st === key && v.n >= Math.max(10, totalNew * 0.02))
    .map(([k, v]) => {
      const label = k.split('\u0000')[1];
      const rNew = v.n / Math.max(1, totalNew);
      const rOld = v.o / Math.max(1, totalOld);
      return { label, v, rNew, rOld, lift: rNew - rOld };
    })
    .filter((r) => r.lift > 0.15)
    .sort((a, b) => b.lift - a.lift);
  for (const r of rows.slice(0, 60)) {
    console.log(
      `  moi=${(r.rNew * 100).toFixed(0)}% cu=${(r.rOld * 100).toFixed(0)}%  ${r.label}`,
    );
  }
}

console.log('\n=== Nhan DAC TRUNG mau CU (bien mat trong mau MOI) ===');
for (const key of ['balanceSheet', 'incomeStatement', 'cashFlow'] as const) {
  console.log(`\n--- ${key} ---`);
  const rows = [...counts.entries()]
    .filter(([k, v]) => v.st === key && v.o >= Math.max(10, totalOld * 0.05))
    .map(([k, v]) => {
      const label = k.split('\u0000')[1];
      const rNew = v.n / Math.max(1, totalNew);
      const rOld = v.o / Math.max(1, totalOld);
      return { label, v, rNew, rOld, lift: rOld - rNew };
    })
    .filter((r) => r.lift > 0.15)
    .sort((a, b) => b.lift - a.lift);
  for (const r of rows.slice(0, 60)) {
    console.log(
      `  cu=${(r.rOld * 100).toFixed(0)}% moi=${(r.rNew * 100).toFixed(0)}%  ${r.label}`,
    );
  }
}
