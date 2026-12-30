import axios from 'axios';
import { NextResponse } from 'next/server';
import { withTransientRetry } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Watchlist DUNG CHUNG voi trang danh muc cua Loc_Tin_Deepseek (yeu cau nguoi
// dung 2026-12-30: them/xoa ma o ben nao thi ben kia cung doi). Chi co MOT ban
// goc: data/theo-doi.md trong repo Loc_Tin_Deepseek, doc/ghi qua API cua
// hx-news. Ben nay KHONG giu ban rieng nen khong co chuyen 2 ban lech nhau.
//
// Goi qua server (khong goi thang tu trinh duyet) de khoi vuong CORS, va de sau
// nay hx-news them dang nhap thi chi can them 1 header o day.
const API = `${process.env.HX_NEWS_URL ?? 'https://hx-news.vercel.app'}/api/danh-muc`;
const MA = /^[A-Z0-9]{3}$/;

function loi(error: unknown) {
  const tuApi = axios.isAxiosError(error) ? (error.response?.data as { error?: string } | undefined)?.error : undefined;
  const chu = tuApi ?? (error instanceof Error ? error.message : String(error));
  return NextResponse.json({ ok: false, error: `Không nối được danh mục chung: ${chu}` }, { status: 502 });
}

export async function GET() {
  try {
    const { data } = await withTransientRetry(
      () => axios.get<{ theoDoi?: { ma: string }[] }>(API, { timeout: 10000 }),
      { attempts: 2, delaysMs: [1000] }
    );
    // Trang dang nhap/trang loi tra ve HTML 200: khong duoc coi la "danh muc rong".
    if (!Array.isArray(data?.theoDoi)) throw new Error('hx-news trả về sai định dạng');
    return NextResponse.json({ ok: true, codes: data.theoDoi.map((x) => x.ma) });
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
    await axios.post(API, { luuMa: them.map((ma) => ({ ma })), boMa: bo }, { timeout: 25000 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return loi(error);
  }
}
