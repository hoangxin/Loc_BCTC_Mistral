import axios from 'axios';
import { randomUUID } from 'crypto';
import { sleep, withTransientRetry } from './http';
import type { OcrMode } from './ocr-mode';

// Anh Hoang yeu cau 25/12/2026: so du Mistral khong du cho luot OCR sap chay thi DUNG va hoi qua Telegram, thay vi
// chay toi luc het tien. Viec doc so du va hoi nam o repo rieng tu hoangxin/canh-bao-credit (du-tien.yml): cookie
// Mistral chi o do. File nay chi goi workflow do va cho ket qua. Repo nay CONG KHAI nen khong in so du ra log.
//
// File nay co o CA HAI nhanh main va ocr-online - sua thi sua ca hai.
const API = 'https://api.github.com/repos/hoangxin/canh-bao-credit';
// Bang gia nam o cau-hinh.json cua skill ocr-market-data (USD/trang) - doi gia thi sua ca hai noi.
const USD_PER_PAGE: Record<OcrMode, number> = { batch: 0.002, sync: 0.004 };
const FIND_RUN_MS = 3 * 60_000;
// Anh co 60 phut de tra loi (cho_phut); cong thoi gian cho runner va job "ngung".
const WAIT_ANSWER_MS = 75 * 60_000;
const POLL_MS = 10_000;

export const CREDIT_STOP_NOTE =
  'Dung truoc khi OCR: credit Mistral khong du va anh Hoang chua cho chay tiep (da hoi qua Telegram). Chua OCR trang nao.';

interface Run { id: number; display_title: string; status: string }
interface RunJob { name: string; conclusion: string | null }

// true = duoc OCR. Khong goi duoc cong (token hong, GitHub loi) thi VAN cho chay, vi luc do khong co can cu la thieu
// tien. Da goi duoc ma khong co cau tra loi ro rang thi KHONG chay.
export async function creditAllowsOcr(pages: number, mode: OcrMode, viec: string): Promise<boolean> {
  const token = process.env.CREDIT_DISPATCH_TOKEN;
  if (pages <= 0) return true;
  if (!token) {
    console.warn('[credit] Khong co CREDIT_DISPATCH_TOKEN - bo qua buoc kiem so du Mistral.');
    return true;
  }
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' };
  const get = <T>(path: string) =>
    withTransientRetry(() => axios.get<T>(`${API}${path}`, { headers, timeout: 20_000 })).then((r) => r.data);
  const ma = randomUUID();
  let run: Run | undefined;
  try {
    const inputs = { ma, can_usd: (pages * USD_PER_PAGE[mode]).toFixed(3), viec: viec.slice(0, 200) };
    // Khong retry: POST lap lai co the hoi anh hai lan.
    await axios.post(`${API}/actions/workflows/du-tien.yml/dispatches`, { ref: 'main', inputs }, { headers, timeout: 20_000 });
    const until = Date.now() + FIND_RUN_MS;
    while (!run && Date.now() < until) {
      await sleep(POLL_MS / 2);
      const list = await get<{ workflow_runs: Run[] }>('/actions/workflows/du-tien.yml/runs?event=workflow_dispatch&per_page=20');
      run = list.workflow_runs.find((r) => r.display_title.includes(ma));
    }
    if (!run) throw new Error('khong thay luot chay du-tien.yml');
  } catch (e) {
    console.log(`::warning::Khong kiem duoc so du Mistral truoc OCR (${errorText(e)}) - van chay tiep.`);
    return true;
  }

  const until = Date.now() + WAIT_ANSWER_MS;
  try {
    while (run.status !== 'completed') {
      if (Date.now() > until) throw new Error('qua thoi gian cho');
      await sleep(POLL_MS);
      run = await get<Run>(`/actions/runs/${run.id}`);
    }
    const { jobs } = await get<{ jobs: RunJob[] }>(`/actions/runs/${run.id}/jobs`);
    const stop = jobs.find((j) => j.name === 'ngung');
    if (stop?.conclusion === 'skipped') {
      console.log('[credit] Duoc phep OCR.');
      return true;
    }
    console.log(`::warning::${CREDIT_STOP_NOTE}`);
  } catch (e) {
    console.log(`::warning::Khong doc duoc cau tra loi ve credit Mistral (${errorText(e)}) - khong OCR.`);
  }
  return false;
}

// Khong in ca doi tuong loi cua axios: no chua header Authorization.
function errorText(e: unknown): string {
  if (axios.isAxiosError(e)) return `HTTP ${e.response?.status ?? e.code ?? '?'}`;
  return e instanceof Error ? e.message : String(e);
}
