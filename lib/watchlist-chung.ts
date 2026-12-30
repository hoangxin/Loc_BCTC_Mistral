// Trang thai watchlist dung chung (xem app/api/watchlist/route.ts), phan thuan
// tinh toan. `goc` = danh muc doc duoc gan nhat, `cho` = thay doi bam o day ma
// ban goc chua kip co (luu qua GitHub Actions, thuong duoi 1 phut).
export interface ChoGhi {
  them: boolean;
  at: number;
  guiLuc?: number;
  // Doi y khi luot luu nguoc lai co the con dang chay (them roi xoa ngay).
  dao?: boolean;
}
export interface WatchlistChung {
  goc: string[];
  cho: Record<string, ChoGhi>;
}

export const RE_MA = /^[A-Z0-9]{3}$/;
// Thay doi `dao` ma ban goc "da khop" thi van giu them 1 luc: luot luu truoc do
// co the chua chay xong. Thay doi thuong thi khop la bo ngay, neu khong se gui de
// len thay doi vua lam o hx-news.
const GIU_THEM_MS = 90_000;
const GUI_LAI_MS = 3 * 60_000;

export function hienThi({ goc, cho }: WatchlistChung): string[] {
  const ra = new Set(goc);
  for (const [ma, c] of Object.entries(cho)) c.them ? ra.add(ma) : ra.delete(ma);
  return [...ra];
}

export function nhanGoc(w: WatchlistChung, goc: string[], luc: number): WatchlistChung {
  const cho = Object.entries(w.cho).filter(
    ([ma, c]) => !(c.guiLuc && goc.includes(ma) === c.them && (!c.dao || luc - c.guiLuc > GIU_THEM_MS))
  );
  return { goc, cho: Object.fromEntries(cho) };
}

export function canGui(w: WatchlistChung, luc: number): string[] {
  return Object.entries(w.cho)
    .filter(([ma, c]) => !c.guiLuc || (w.goc.includes(ma) !== c.them && luc - c.guiLuc > GUI_LAI_MS))
    .map(([ma]) => ma);
}

export function doi(w: WatchlistChung, ma: string, them: boolean, at: number): WatchlistChung {
  const truoc = w.cho[ma];
  if (!truoc && w.goc.includes(ma) === them) return w;
  return { goc: w.goc, cho: { ...w.cho, [ma]: { them, at, dao: truoc?.guiLuc !== undefined } } };
}
