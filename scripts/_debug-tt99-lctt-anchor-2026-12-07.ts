// An toan cho viec them NEO (anchor, trong so 100) cho bang LCTT theo ten moi
// TT99/2025: "Chi phi di vay da tra" (ma 04/14, thay "Tien chi tra lai vay") va
// "Thue thu nhap doanh nghiep da nop" (ma 05, thay "Tien chi nop thue TNDN").
//
// Neo co trong so ANCHOR_WEIGHT=100 nen 1 neo sai = ca bang thuyet minh bi
// phan loai thanh LCTT. Vi vay phai dem: nhan chua cum do xuat hien trong bang
// NAO (LCTT thuc su hay bang khac?).
//
// Cach do: quet THO tung bang markdown (khong qua classifyTableByContent de
// khong vong tron), danh dau bang la LCTT neu co "LUU CHUYEN TIEN" - neo da co
// san va doc lap voi 2 cum dang xet.
//
// Dung: npx tsx scripts/_debug-tt99-lctt-anchor-2026-12-07.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { normalizeLabelText } from '../lib/export/statement-shared';

const PHRASES = ['CHI PHI DI VAY DA TRA', 'THUE THU NHAP DOANH NGHIEP DA NOP'];

const dir = 'data/ocr-markdown';
type Stat = { inLctt: number; outLctt: number; samples: string[] };
const stats = new Map<string, Stat>(PHRASES.map((p) => [p, { inLctt: 0, outLctt: 0, samples: [] }]));

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const markdown = readFileSync(`${dir}/${file}`, 'utf-8');
  // Tach tho thanh cac "bang": cac khoi dong lien tiep bat dau bang '|'
  const lines = markdown.split(/\r?\n/);
  let block: string[] = [];
  const blocks: string[][] = [];
  for (const line of lines) {
    if (line.trimStart().startsWith('|')) block.push(line);
    else if (block.length) {
      blocks.push(block);
      block = [];
    }
  }
  if (block.length) blocks.push(block);

  for (const b of blocks) {
    const norm = normalizeLabelText(b.join('\n'));
    const isLctt = norm.includes('LUU CHUYEN TIEN');
    for (const p of PHRASES) {
      if (!norm.includes(p)) continue;
      const s = stats.get(p)!;
      if (isLctt) s.inLctt++;
      else {
        s.outLctt++;
        if (s.samples.length < 12) {
          // trich 1 doan quanh cum de xem bang do la bang gi
          const idx = norm.indexOf(p);
          s.samples.push(`${file.replace(/\.md$/, '')}: ...${norm.slice(Math.max(0, idx - 160), idx + 80)}...`);
        }
      }
    }
  }
}

for (const [p, s] of stats) {
  console.log(`\n=== "${p}" ===`);
  console.log(`  trong bang CO "LUU CHUYEN TIEN" (LCTT that): ${s.inLctt}`);
  console.log(`  trong bang KHAC (nguy co phan loai sai):     ${s.outLctt}`);
  for (const sample of s.samples) console.log(`    ${sample}`);
}
