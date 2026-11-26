import { readStatus } from '@/lib/pipeline';
import type { ReportRow } from '@/lib/status';
import { formatTimestamp } from '@/lib/format';
import { getPreviousQuarter } from '@/lib/quarter';
import FetchControls from './FetchControls';
import CustomSourceForm from './CustomSourceForm';
import ResultsByPeriodTabs from './ResultsByPeriodTabs';
import Tabs from './Tabs';
import FailedReportsBadge from './FailedReportsBadge';
import InterruptedReportsBadge from './InterruptedReportsBadge';
import ExcludedReportsBadge from './ExcludedReportsBadge';

// Doc dong tu dia (khong import tinh JSON nua) - `data/latest-fetch.json`
// KHONG nam trong repo (gitignore, la du lieu sinh ra luc chay, xem
// README) nen import tinh se lam VO BUILD tren may khac/Vercel (da gap that
// khi test build production 2026-07-06: "Module not found: Can't resolve
// '@/data/latest-fetch.json'" tren 1 checkout moi khong co san file nay).
// readStatus() da tu xu ly truong hop file chua ton tai (tra ve trang thai
// rong), va force-dynamic de Next khong co gang prerender tinh trang nay.
export const dynamic = 'force-dynamic';

export default function HomePage() {
  const status = readStatus();
  const previousQuarter = getPreviousQuarter();
  // Bo truong `statements` truoc khi dua xuong client - xem ReportRow
  // (lib/status.ts): ~12KB/bao cao khong cho nao o client dung toi, chi
  // "Xuat Excel" (app/api/report-file) can va no tu doc lai o server.
  // Voi 2.026 bao cao (do 2026-11-26), cat payload tu 29,25MB xuong 7,64MB.
  const reportRows: ReportRow[] = status.reports.map(({ statements: _statements, ...rest }) => rest);

  return (
    <main className="page">
      <header className="site-header">
        <h1>Lọc BCTC</h1>
        <span className="updated-at">
          {status.generatedAt ? `Cập nhật lúc ${formatTimestamp(status.generatedAt)}` : 'Chưa có dữ liệu'}
        </span>
      </header>

      <Tabs
        statsBar={
          status.periodLabel && (
            <>
              <strong>{status.periodLabel}</strong>
              {' · '}
              {status.totalFound} tìm thấy · {status.totalMatched} sau lọc · {status.downloaded} đã tải file
              {status.failed.length > 0 && (
                <>
                  {' · '}
                  <FailedReportsBadge failed={status.failed} />
                </>
              )}
              {status.interruptedReports.length > 0 && (
                <>
                  {' · '}
                  <InterruptedReportsBadge interrupted={status.interruptedReports} />
                </>
              )}
              {status.excludedReports.length > 0 && (
                <>
                  {' · '}
                  <ExcludedReportsBadge excluded={status.excludedReports} />
                </>
              )}
            </>
          )
        }
        fetchTab={
          <div className="controls-bar">
            <FetchControls
              currentGeneratedAt={status.generatedAt}
              previousQuarter={previousQuarter}
              existingReports={reportRows.map((r) => ({
                stockCode: r.stockCode,
                periodYear: r.periodYear,
                periodSlug: r.periodSlug,
                title: r.title,
              }))}
            />
            <CustomSourceForm />
          </div>
        }
        resultsTab={
          reportRows.length === 0 ? (
            <div className="empty-state">Chưa có báo cáo nào - chọn quý và bấm "Tải BCTC" ở tab "Chọn báo cáo lọc", hoặc thêm nguồn riêng.</div>
          ) : (
            <ResultsByPeriodTabs reports={reportRows} currentGeneratedAt={status.generatedAt} />
          )
        }
      />
    </main>
  );
}
