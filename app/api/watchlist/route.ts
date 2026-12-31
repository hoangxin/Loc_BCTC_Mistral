import axios from 'axios';
import { NextResponse } from 'next/server';
import { withTransientRetry } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Watchlist DUNG CHUNG voi trang danh muc cua Loc_Tin_Deepseek (yeu cau nguoi
// dung 2026-12-30: them/xoa ma o ben nao thi ben kia cung doi). Chi co MOT ban
// goc: data/theo-doi.md o nhanh `danh-muc` cua repo Loc_Tin_Deepseek (nhanh
// do tat dung trang Vercel; ma nguon va workflow van o master). Ben nay KHONG giu ban
// rieng nen khong co chuyen 2 ban lech nhau.
//
// Noi thang voi GitHub, KHONG qua hx-news: hx-news nam sau Vercel
// Authentication nen server nay goi sang chi nhan trang dang nhap (thu that
// 2026-12-30). GITHUB_DISPATCH_TOKEN phai duoc cap ca repo Loc_Tin_Deepseek.
const API = 'https://api.github.com/repos/hoangxin/Loc_Tin_Deepseek';
const NHANH = 'master';
const NHANH_DANH_MUC = 'danh-muc';
const MA = /^[A-Z0-9]{3}$/;

function headers(accept: string) {
  const token = process.env.GITHUB_DISPATCH_TOKEN;
  if (!token) throw new Error('server thiếu GITHUB_DISPATCH_TOKEN');
  return { Authorization: `Bearer ${token}`, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' };
}

function loi(error: unknown) {
  const ma = axios.isAxiosError(error) ? error.response?.status : undefined;
  const chu =
    ma === 401 || ma === 403 || ma === 404
      ? `khóa GitHub của trang này chưa được cấp quyền vào Loc_Tin_Deepseek (${ma})`
      : error instanceof Error ? error.message : String(error);
  return NextResponse.json({ ok: false, error: `Không nối được danh mục chung: ${chu}` }, { status: 502 });
}

export async function GET() {
  try {
    const { data } = await withTransientRetry(
      () =>
        axios.get<string>(`${API}/contents/data/theo-doi.md?ref=${NHANH_DANH_MUC}`, {
          headers: headers('application/vnd.github.raw+json'),
          responseType: 'text',
          timeout: 10000,
        }),
      { attempts: 2, delaysMs: [1000] }
    );
    const o1 = String(data).split('\n').filter((d) => d.trim().startsWith('|')).map((d) => d.split('|')[1]?.trim() ?? '');
    // Khong thay dong tieu de thi file sai dinh dang: khong duoc coi la "danh muc rong".
    if (!o1.some((o) => o.toLowerCase() === 'mã')) throw new Error('file danh mục sai định dạng');
    return NextResponse.json({ ok: true, codes: o1.filter((o) => MA.test(o)) });
  } catch (error) {
    return loi(error);
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { them?: unknown; bo?: unknown } | null;
  const loc = (x: unknown) => (Array.isArray(x) ? x.filter((m): m is string => typeof m === 'string' && MA.test(m)) : []);
  const them = loc(body?.them);
  const bo = loc(body?.bo);
  if (!them.length && !bo.length) return NextResponse.json({ ok: false, error: 'Không có mã hợp lệ.' }, { status: 400 });
  try {
    // Khong tu gui lai khi loi mang: phia trinh duyet giu thay doi va gui lai sau.
    const thayDoi = { luuMa: them.map((ma) => ({ ma })), boMa: bo, themCongTy: [], boCongTy: [] };
    await axios.post(
      `${API}/actions/workflows/luu-danh-muc.yml/dispatches`,
      { ref: NHANH, inputs: { thay_doi: Buffer.from(JSON.stringify(thayDoi), 'utf8').toString('base64') } },
      { headers: headers('application/vnd.github+json'), timeout: 25000 }
    );
    return NextResponse.json({ ok: true });
  } catch (error) {
    return loi(error);
  }
}
