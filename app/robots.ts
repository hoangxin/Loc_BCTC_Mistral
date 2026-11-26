import type { MetadataRoute } from 'next';

// Chan MOI bot ghe trang nay.
//
// Day la cong cu ca nhan, khong co khan gia cong cong - khong co ly do gi de
// Google/Bing lap chi muc, cang khong co ly do cho crawler AI hut noi dung.
//
// Them 2026-11-26, sau su co Vercel tam dung ca tai khoan vi vuot 10GB Fast
// Origin Transfer ma project NAY chiem 8,81GB (98,6%): trang chu la
// `force-dynamic` nen MOI request la mot lan function render lai tu dau va tra
// ve toan bo payload. Sau khi da cat payload tu 29,25MB xuong 7,64MB (xem
// ReportRow, lib/status.ts) thi mot crawler keo 1.000 request van du dot ~7,6GB
// - gan het han muc thang, ma khong ai bam gi ca. Da co truong hop that tren
// Vercel Community: ClaudeBot + GPTBot chiem 98% edge request cua mot site
// Hobby va dot 36GB.
//
// LUU Y robots.txt chi la QUY UOC TU NGUYEN, khong phai rao chan: bot lich su
// (Googlebot, Bingbot, GPTBot, ClaudeBot) doc file nay roi tu rut; scraper rac
// thi phot lo, va request cua chung VAN cham toi function nhu thuong. Hai lop
// chan that nam o dashboard Vercel, khong nam trong code:
//   - Deployment Protection > Vercel Authentication > All Deployments
//   - Firewall > Bot Management > AI Bots > Deny
// File nay la lop ngoai cung, re nhat, va la thu duy nhat o trong repo.
//
// Next tu sinh /robots.txt TINH luc build tu file nay (khong goi function).
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        disallow: '/',
      },
    ],
  };
}
