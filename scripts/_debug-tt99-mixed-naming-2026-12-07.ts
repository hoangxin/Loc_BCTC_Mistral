// Dem so bao cao TRON CA 2 CACH GOI (ten TT200 cu + ten TT99/TT43 moi) cho
// CUNG 1 chi tieu, trong CUNG 1 file. Bang chung cho nguyen tac: moi finder
// phai nhan CA 2 ten CUNG LUC, KHONG duoc phan nhanh theo "bao cao nay theo
// thong tu nao" (vd FRT ghi "Chi phi lai vay" o KQKD nhung "Chi phi di vay da
// tra" o LCTT; Masan dung ca "Bang can doi ke toan rieng" lan "Bao cao tinh
// hinh tai chinh rieng"; AGP ghi ngan han ten cu + dai han ten moi).
//
// Dung: npx tsx scripts/_debug-tt99-mixed-naming-2026-12-07.ts
// Khong goi OCR.
import { readdirSync, readFileSync } from 'fs';
import { normalizeLabelText } from '../lib/export/statement-shared';

const dir = 'data/ocr-markdown';

// [ten chi tieu, marker TT200 cu, marker TT99/TT43 moi]
const PAIRS: [string, string, string][] = [
  ['Ten bao cao BCDKT', 'BANG CAN DOI KE TOAN', 'BAO CAO TINH HINH TAI CHINH'],
  ['Chi phi tra truoc / cho phan bo', 'CHI PHI TRA TRUOC', 'CHI PHI CHO PHAN BO'],
  ['Doanh thu chua thuc hien / cho phan bo', 'DOANH THU CHUA THUC HIEN', 'DOANH THU CHO PHAN BO'],
  ['Thang du von co phan / thang du von', 'THANG DU VON CO PHAN', 'THANG DU VON'],
  ['Co phieu quy / mua lai cua chinh minh', 'CO PHIEU QUY', 'CO PHIEU MUA LAI CUA CHINH MINH'],
  ['Chi phi lai vay / chi phi di vay (KQKD)', 'CHI PHI LAI VAY', 'CHI PHI DI VAY'],
  ['Tien lai vay da tra / chi phi di vay da tra', 'TIEN LAI VAY DA TRA', 'CHI PHI DI VAY DA TRA'],
  ['Tien chi tra lai vay / chi phi di vay da tra', 'TIEN CHI TRA LAI VAY', 'CHI PHI DI VAY DA TRA'],
  ['Thue TNDN da nop (LCTT truc tiep)', 'TIEN CHI NOP THUE THU NHAP DOANH NGHIEP', 'THUE THU NHAP DOANH NGHIEP DA NOP'],
  ['Tien do KE HOACH hop dong xay dung', 'TIEN DO KE HOACH HOP DONG XAY DUNG', 'TIEN DO HOP DONG XAY DUNG'],
  ['Du phong dau tu tai chinh dai han', 'DU PHONG DAU TU TAI CHINH DAI HAN', 'DU PHONG TON THAT DAU TU VAO DON VI KHAC'],
];

const counts = PAIRS.map(() => ({ onlyOld: 0, onlyNew: 0, both: 0, neither: 0 }));
const examples: string[][] = PAIRS.map(() => []);
let total = 0;

for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
  const norm = normalizeLabelText(readFileSync(`${dir}/${file}`, 'utf-8'));
  total++;
  PAIRS.forEach(([, oldM, newM], i) => {
    const hasOld = norm.includes(oldM);
    const hasNew = norm.includes(newM);
    if (hasOld && hasNew) {
      counts[i].both++;
      if (examples[i].length < 6) examples[i].push(file.replace(/\.md$/, ''));
    } else if (hasOld) counts[i].onlyOld++;
    else if (hasNew) counts[i].onlyNew++;
    else counts[i].neither++;
  });
}

console.log(`Tong so file markdown: ${total}\n`);
console.log('chi tieu'.padEnd(46), 'chi CU'.padStart(7), 'chi MOI'.padStart(8), 'CA HAI'.padStart(7), 'khong co'.padStart(9));
PAIRS.forEach(([name], i) => {
  const c = counts[i];
  console.log(
    name.padEnd(46),
    String(c.onlyOld).padStart(7),
    String(c.onlyNew).padStart(8),
    String(c.both).padStart(7),
    String(c.neither).padStart(9),
  );
});

console.log('\n=== Vi du bao cao TRON CA 2 TEN trong cung 1 file ===');
PAIRS.forEach(([name], i) => {
  if (examples[i].length) console.log(`  ${name}: ${examples[i].join(', ')}`);
});
