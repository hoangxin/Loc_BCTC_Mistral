// Kiem chung 2 thay doi tang chi tieu ngay 2026-12-14 tren bao cao THAT:
//   1. Chi tieu MOI "TS Sinh hoc" (ma 150 ngan han + ma 230 dai han)
//   2. Chi tieu "Tien" da BO phan HTM dai han
// Doi chieu truc tiep voi dong BCDKT cua chinh bao cao do.
//
// Dung: npx tsx scripts/_debug-sinhhoc-metric-2026-12-14.ts
// Khong goi OCR.
import { readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { classifyBusinessType } from '../lib/business-type';
import { computeAnalysisRows } from '../lib/analysis';
import { findLabelColumnIndex, normalizeLabelText } from '../lib/export/statement-shared';

const files = process.argv.slice(2);
const targets = files.length
  ? files
  : [
      'VNM__2026Q3Hopnhat',
      'HAG__2026Q2Hopnhat',
      'BAF__2026Q2Hopnhat',
      'DBC__2026Q3Hopnhat',
      'NSC__2026Q2Chung',
      'VPH__2026Q2Hopnhat',
    ];

for (const t of targets) {
  let markdown: string;
  try {
    markdown = readFileSync(`data/ocr-markdown/${t}.md`, 'utf-8');
  } catch {
    console.log(`\n### ${t}: KHONG CO FILE`);
    continue;
  }
  const businessType = classifyBusinessType(markdown);
  const st = parseStatementsFromMarkdown(markdown);
  const rows = computeAnalysisRows(st, businessType);

  console.log(`\n### ${t} [${businessType}]`);
  for (const r of rows) {
    if (!['TS Sinh học', 'Tiền', 'Tồn kho'].includes(r.label)) continue;
    const fmt = (v: number | null) => (v === null ? '-' : v.toLocaleString('vi-VN'));
    const pct = r.percentChange === null ? '-' : `${r.percentChange.toFixed(1)}%`;
    console.log(
      `  ${r.label.padEnd(14)} ky nay=${fmt(r.currentValue).padStart(20)}  ky truoc=${fmt(r.priorValue).padStart(20)}  ${pct}  tier=${r.tier ?? '-'}`
    );
  }

  // Doi chieu: in cac dong BCDKT lien quan
  const bs = st.balanceSheet;
  if (!bs?.rows?.length) continue;
  const li = findLabelColumnIndex(bs.columns, bs.rows);
  if (li < 0) continue;
  console.log('  --- dong BCDKT doi chieu ---');
  bs.rows.forEach((r) => {
    const label = normalizeLabelText(String(r[li] ?? ''));
    if (!/SINH HOC|TUONG DUONG TIEN|DAU TU TAI CHINH NGAN HAN|DEN NGAY DAO HAN|HANG TON KHO/.test(label)) return;
    const nums = r.filter((c) => typeof c === 'number').slice(0, 2).join(' | ');
    console.log(`     ${String(r[li]).trim().slice(0, 58).padEnd(60)} ${nums}`);
  });
}
