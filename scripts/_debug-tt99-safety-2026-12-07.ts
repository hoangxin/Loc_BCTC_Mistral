// Kiem tra AN TOAN truoc khi noi marker: liet ke KHONG GIOI HAN moi nhan
// trong KQKD co chua "LIEN KET"/"LIEN DOANH", va danh dau nhan nao se khop
// bo marker DU KIEN. Neu co nhan KHAC NGHIA bi khop => bo marker qua rong.
// Khong goi OCR.
//
// Dung: npx tsx scripts/_debug-tt99-safety-2026-12-07.ts
import { readdirSync, readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';

// Bo marker du kien cho dong ma 27 (TT43) / ma 24 (TT202 cu):
// "Phan lai hoac lo trong cong ty lien doanh, lien ket"
const PROPOSED = [
  'TY LIEN DOANH', // khop "cong ty/cty/c.ty lien doanh"
  'TY LIEN KET', // khop "cong ty/cty/c.ty lien ket"
  'TRONG LIEN KET',
  'TRONG LIEN DOANH',
  'LDLK',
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
    if (!norm.includes('LIEN KET') && !norm.includes('LIEN DOANH') && !norm.includes('LDLK')) continue;
    const cur = labels.get(norm) ?? { n: 0, files: [] };
    cur.n++;
    if (cur.files.length < 3) cur.files.push(file.replace(/\.md$/, ''));
    labels.set(norm, cur);
  }
}

const sorted = [...labels.entries()].sort((a, b) => b[1].n - a[1].n);
let matched = 0;
let unmatched = 0;
console.log('=== MOI nhan KQKD co "LIEN KET"/"LIEN DOANH"/"LDLK" (khong gioi han) ===');
console.log('[K] = bo marker du kien SE khop; [ ] = khong khop\n');
for (const [norm, v] of sorted) {
  const hit = PROPOSED.some((m) => norm.includes(m));
  if (hit) matched += v.n;
  else unmatched += v.n;
  console.log(`${hit ? '[K]' : '[ ]'} ${String(v.n).padStart(4)}  ${norm}`);
  if (!hit) console.log(`           vd: ${v.files.join(', ')}`);
}
console.log(`\nSo nhan khac nhau: ${sorted.length}; so lan khop: ${matched}; khong khop: ${unmatched}`);
