// Parse lai TOAN BO corpus bang parser hien tai roi NHOM cac canh bao
// validate theo loai, de tim canh bao SAI do chua phu het ten chi tieu TT99/
// TT43. Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-warning-scan-2026-12-07.ts [so-vi-du]
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { validateFinancialStatements } from '../lib/export/validate-statements';

const dir = 'data/ocr-markdown';
const maxExamples = Number(process.argv[2] ?? 4);

// Gom canh bao ve 1 "loai" de dem: bo het so, ten cot, ten cong ty
function bucketOf(message: string): string {
  return message
    .replace(/\(-?[\d.,]+\)/g, '(So)')
    .replace(/-?[\d.,]{4,}/g, 'So')
    .replace(/"[^"]{0,40}"/g, '"X"')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 150);
}

const buckets = new Map<string, { n: number; files: string[] }>();
let totalReports = 0;
let reportsWithIssue = 0;

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  const businessType = classifyBusinessType(markdown);
  if (businessType !== 'other') continue;
  let statements;
  try {
    statements = parseStatementsFromMarkdown(markdown);
  } catch {
    continue;
  }
  totalReports++;
  let issues;
  try {
    issues = validateFinancialStatements(statements, businessType);
  } catch (err) {
    issues = [{ table: 'balanceSheet' as const, message: `THROW: ${(err as Error).message}` }];
  }
  if (issues.length) reportsWithIssue++;
  for (const issue of issues) {
    const key = `[${issue.table}] ${bucketOf(issue.message)}`;
    const cur = buckets.get(key) ?? { n: 0, files: [] };
    cur.n++;
    if (cur.files.length < maxExamples) cur.files.push(file.replace(/\.md$/, ''));
    buckets.set(key, cur);
  }
}

console.log(`Bao cao 'other' parse duoc: ${totalReports}; co >=1 canh bao: ${reportsWithIssue}\n`);
const sorted = [...buckets.entries()].sort((a, b) => b[1].n - a[1].n);
for (const [key, v] of sorted.slice(0, 40)) {
  console.log(`${String(v.n).padStart(5)}  ${key}`);
  console.log(`       vd: ${v.files.join(', ')}`);
}
console.log(`\nTong so loai canh bao: ${sorted.length}`);
