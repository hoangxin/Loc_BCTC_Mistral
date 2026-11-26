import { readStatusMeta } from '@/lib/pipeline';

export const dynamic = 'force-dynamic';

// CHI tra phan nhe cua FetchStatus (xem FetchStatusMeta, lib/status.ts) -
// KHONG kem `reports`.
//
// SUA 2026-11-26 (su co Vercel tam dung tai khoan vi vuot 10GB Fast Origin
// Transfer, project nay chiem 98,6% = 8,81GB): truoc day route tra ve nguyen
// readStatus(), tuc ~29MB JSON (toan bo 2.026 bao cao o data/fetch-status/,
// ~34MB tren dia) MOI LAN goi.
// Ba cho polling deu goi no moi 5 giay trong toi da 15 phut:
//   - app/FetchControls.tsx      (doi "Tai BCTC" xong)
//   - app/CustomSourceForm.tsx   (doi "Them nguon rieng" xong)
//   - app/ClearResultsButton.tsx (doi "Xoa" xong)
// => 1 lan bam co the ngon vai GB Fast Origin Transfer, dung bang cac cot cao
// 1-2GB/ngay tren bieu do Usage.
//
// Ca 3 cho do chi doc `running`, `generatedAt`, `lastCustomSourceCheck` - cac
// truong khac trong meta giu lai cho re va de khong lam hep nghia endpoint.
// Khong co gi o client doc `reports` tu day (danh sach bao cao den tu trang
// chu, app/page.tsx), nen hanh vi giao dien khong doi.
export async function GET() {
  return Response.json(readStatusMeta());
}
