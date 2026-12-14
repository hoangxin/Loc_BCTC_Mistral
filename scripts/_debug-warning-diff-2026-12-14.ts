// SO CANH BAO THEO TUNG BAO CAO giua code HIEN TAI va cache.
//
// Ly do ton tai: scripts/_debug-corpus-regression-2026-10-20.ts CHI IN ra bao
// cao doi SO DONG hoac doi LNST. Mot thay doi chi lam doi SO CANH BAO (vd them
// marker dong nhom -> het bao lech sai, hoac nguoc lai: dem TRUNG 1 dong ->
// them canh bao) LOT LUOI HOAN TOAN. Da bi dung 1 lan 2026-12-07: them
// 'LOI NHUAN CHUA PHAN PHOI' vao danh sach con truc tiep cua VCSH gay dem trung
// dong cap 4 o HUG/AMP/RTB/SDD, regression bao "khong co gi doi" (xem
// feedback_regression_misses_warning_only_changes trong bo nho).
//
// Script nay parse lai toan bo data/ocr-markdown bang code HIEN TAI, roi so
// TAP HOP thong diep canh bao voi cache data/fetch-status/, in ra tung canh
// bao DUOC THEM (nghi la lech moi) va BI BO (nghi la da chua).
//
// Dung: npx tsx scripts/_debug-warning-diff-2026-12-14.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { validateFinancialStatements } from '../lib/export/validate-statements';

type CachedReport = {
  stockCode?: string;
  periodYear?: number;
  periodSlug?: string;
  statementScope?: string;
  warnings?: unknown[];
};

// Khoa cache -> ten file markdown: <MA>__<nam><ky><Scope>.md
// LUU Y: statementScope trong cache co DAU tieng Viet ("Hợp nhất") trong khi
// ten file da bo dau ("Hopnhat") - quen buoc bo dau thi chi khop duoc cac bao
// cao "Chung" (997/2.026), mat hon mot nua corpus ma van chay tron tru.
function cacheKeyOf(r: CachedReport): string {
  const scope = (r.statementScope ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s+/g, '');
  const slug = (r.periodSlug ?? '').toUpperCase();
  return `${r.stockCode}__${r.periodYear}${slug}${scope}`;
}

const cached = new Map<string, Set<string>>();
for (const f of readdirSync('data/fetch-status').filter((x) => x !== 'index.json')) {
  let arr: CachedReport[];
  try {
    arr = Object.values(JSON.parse(readFileSync(`data/fetch-status/${f}`, 'utf-8')));
  } catch {
    continue;
  }
  for (const r of arr) {
    if (!r?.stockCode) continue;
    const msgs = (r.warnings ?? []).map((w) =>
      typeof w === 'string' ? w : ((w as { message?: string }).message ?? JSON.stringify(w))
    );
    cached.set(cacheKeyOf(r), new Set(msgs));
  }
}

const dir = 'data/ocr-markdown';
let compared = 0;
let cacheTotal = 0;
let nowTotal = 0;
const added: string[] = [];
const removed: string[] = [];
const changedReports: string[] = [];

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const key = file.replace(/\.md$/, '');
  const before = cached.get(key);
  if (!before) continue;

  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  let now: Set<string>;
  try {
    const st = parseStatementsFromMarkdown(markdown);
    now = new Set(validateFinancialStatements(st, classifyBusinessType(markdown)).map((i) => i.message));
  } catch {
    continue;
  }

  compared++;
  cacheTotal += before.size;
  nowTotal += now.size;

  const plus = [...now].filter((m) => !before.has(m));
  const minus = [...before].filter((m) => !now.has(m));
  if (plus.length === 0 && minus.length === 0) continue;

  changedReports.push(`${key}  w ${before.size} -> ${now.size}`);
  for (const m of plus) added.push(`  + ${key}: ${m.slice(0, 135)}`);
  for (const m of minus) removed.push(`  - ${key}: ${m.slice(0, 135)}`);
}

console.log(`Doi chieu ${compared} bao cao co ca markdown lan cache`);
console.log(`Tong canh bao: cache ${cacheTotal} -> code hien tai ${nowTotal}  (${nowTotal - cacheTotal >= 0 ? '+' : ''}${nowTotal - cacheTotal})`);
console.log(`Bao cao doi tap canh bao: ${changedReports.length}`);

console.log(`\n=== CANH BAO BI BO (${removed.length}) - nghi la da chua ===`);
for (const l of removed.slice(0, 80)) console.log(l);
if (removed.length > 80) console.log(`  ... va ${removed.length - 80} dong nua`);

console.log(`\n=== CANH BAO DUOC THEM (${added.length}) - PHAI SOI TUNG DONG ===`);
for (const l of added) console.log(l);

console.log(`\n=== Bao cao doi tap canh bao (${changedReports.length}) ===`);
for (const l of changedReports.slice(0, 60)) console.log(l);
