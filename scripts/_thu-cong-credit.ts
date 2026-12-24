import { creditAllowsOcr } from '../lib/credit-gate';
creditAllowsOcr(100, 'batch', 'thu cong, khong OCR').then((r) => console.log('KET QUA THU:', r));
