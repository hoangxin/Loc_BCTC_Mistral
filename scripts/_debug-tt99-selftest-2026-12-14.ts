// TU KIEM TRA cho scripts/_debug-tt99-k34-2026-12-14.ts: bao cao HAG Q2/2026
// CHAC CHAN co canh bao "Tong cac muc trong TS ngan han khong khop" (xem cache
// data/fetch-status/2026-Q2.json). Neu script do bao "0 bao cao lech" thi phai
// chac day la KET QUA THAT chu khong phai bo loc sai.
//
// Dung: npx tsx scripts/_debug-tt99-selftest-2026-12-14.ts
import { readFileSync } from 'fs';
import { parseStatementsFromMarkdown } from '../lib/export/markdown-tables';
import { findAllGroupSumMismatches, validateFinancialStatements } from '../lib/export/validate-statements';

const md = readFileSync('data/ocr-markdown/HAG__2026Q2Hopnhat.md', 'utf-8');
const st = parseStatementsFromMarkdown(md);

// Ham SAI (lan dau toi dung nham): tra ve rong du bao cao co lech that
const wrong = findAllGroupSumMismatches(st);
console.log(`findAllGroupSumMismatches: ${wrong.length} muc  <-- KHONG dung cho lech tong BCDKT`);

// Ham DUNG
const right = validateFinancialStatements(st, 'other');
console.log(`validateFinancialStatements: ${right.length} muc`);
for (const i of right) console.log('  -', (typeof i === 'string' ? i : i.message).slice(0, 140));

const hasAssetMismatch = right.some((i) => /TS ngan han|TS dai han/i.test(typeof i === 'string' ? i : i.message));
console.log(hasAssetMismatch ? '\nOK: bo loc BAT DUOC lech tong tai san' : '\nLOI: bo loc KHONG bat duoc - dung tin ket qua');
