// SO CHI TIEU PHAN TICH THEO TUNG BAO CAO giua code HIEN TAI va cache.
//
// Song song voi _debug-warning-diff-2026-12-14.ts (so canh bao): script nay so
// tang PHAN TICH - tung chi tieu, tung bao cao - de thay CHINH XAC thay doi o
// lib/analysis.ts cham vao nhung dau. Regression corpus khong nhin thay tang
// nay (no chi so so dong/LNST/canh bao).
//
// Thay script cu scripts/_debug-analysis-regression.ts (doc
// data/latest-fetch.json - file da bo tu 2026-10-25, cache gio tach theo ky).
//
// Dung: npx tsx scripts/_debug-analysis-diff-2026-12-14.ts [ten-chi-tieu-can-liet-ke]
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { computeAnalysisRows } from '../lib/analysis';

type CachedRow = { label: string; currentValue: number | null; priorValue: number | null };
type CachedReport = {
  stockCode?: string;
  periodYear?: number;
  periodSlug?: string;
  statementScope?: string;
  analysis?: CachedRow[];
};

const detailLabel = process.argv[2] ?? 'Tiền';

function cacheKeyOf(r: CachedReport): string {
  const scope = (r.statementScope ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s+/g, '');
  return `${r.stockCode}__${r.periodYear}${(r.periodSlug ?? '').toUpperCase()}${scope}`;
}

const cached = new Map<string, Map<string, CachedRow>>();
for (const f of readdirSync('data/fetch-status').filter((x) => x !== 'index.json')) {
  let arr: CachedReport[];
  try {
    arr = Object.values(JSON.parse(readFileSync(`data/fetch-status/${f}`, 'utf-8')));
  } catch {
    continue;
  }
  for (const r of arr) {
    if (!r?.stockCode || !r.analysis) continue;
    cached.set(cacheKeyOf(r), new Map(r.analysis.map((a) => [a.label, a])));
  }
}

const sameNum = (a: number | null | undefined, b: number | null | undefined) => {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  return Math.abs(a - b) < 1;
};

let compared = 0;
const changedByLabel = new Map<string, number>();
const newByLabel = new Map<string, { withValue: number; zeroOrNull: number }>();
const details: string[] = [];

for (const file of readdirSync('data/ocr-markdown').filter((f) => f.endsWith('.md')).sort()) {
  const key = file.replace(/\.md$/, '');
  const before = cached.get(key);
  if (!before) continue;
  const markdown = readFileSync(`data/ocr-markdown/${key}.md`, 'utf-8');
  let now: ReturnType<typeof computeAnalysisRows>;
  try {
    now = computeAnalysisRows(parseStatementsFromMarkdown(markdown), classifyBusinessType(markdown));
  } catch {
    continue;
  }
  compared++;

  for (const row of now) {
    const old = before.get(row.label);
    if (!old) {
      const bucket = newByLabel.get(row.label) ?? { withValue: 0, zeroOrNull: 0 };
      if (row.currentValue || row.priorValue) bucket.withValue++;
      else bucket.zeroOrNull++;
      newByLabel.set(row.label, bucket);
      continue;
    }
    if (sameNum(old.currentValue, row.currentValue) && sameNum(old.priorValue, row.priorValue)) continue;
    changedByLabel.set(row.label, (changedByLabel.get(row.label) ?? 0) + 1);
    if (row.label === detailLabel) {
      const f = (v: number | null) => (v === null ? 'null' : v.toLocaleString('vi-VN'));
      details.push(`  ${key.padEnd(26)} ${f(old.currentValue)} -> ${f(row.currentValue)}`);
    }
  }

  for (const [label] of before) {
    if (!now.some((r) => r.label === label)) changedByLabel.set(`(MAT) ${label}`, (changedByLabel.get(`(MAT) ${label}`) ?? 0) + 1);
  }
}

console.log(`Doi chieu ${compared} bao cao\n`);
console.log('=== CHI TIEU MOI (khong co trong cache) ===');
for (const [l, b] of newByLabel) console.log(`  ${l}: ${b.withValue} bao cao CO so, ${b.zeroOrNull} bao cao 0/null`);
console.log('\n=== CHI TIEU DOI SO (so bao cao) ===');
for (const [l, n] of [...changedByLabel.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(5)}  ${l}`);
console.log(`\n=== Chi tiet "${detailLabel}" (${details.length} bao cao) ===`);
for (const d of details) console.log(d);

