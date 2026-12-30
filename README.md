# Lọc BCTC (bản Mistral OCR)

Clone từ project `Loc_BCTC` gốc (2026-07-05), thay thế bước đọc/tách 3 bảng tài chính từ Qwen vision
(qua OpenRouter) sang **Mistral OCR API** (gọi trực tiếp `api.mistral.ai`, không qua OpenRouter) - độ
chính xác cao hơn, rẻ hơn, xem chi tiết lý do trong lịch sử trao đổi lúc quyết định.

Tải báo cáo tài chính theo kỳ (Quý/6 tháng/9 tháng/Cả năm) từ Vietstock
(`finance.vietstock.vn/tai-lieu/bao-cao-tai-chinh.htm`) **hoặc từ 1 link web công ty tự paste vào (AI
duyệt trang tự tìm)**, chấp nhận cả PDF/DOCX/DOC/ZIP/RAR, tính % thay đổi theo tiêu chí riêng ra 1 bảng
kết quả, rồi cho xuất Excel/PDF ĐẦY ĐỦ (3 bảng BCTC + toàn văn) cho TỪNG báo cáo cụ thể. Chạy bằng giao
diện web hoặc bằng lệnh `npm run fetch`.

## Cấu trúc

- `lib/vietstock-reports.ts` - gọi thẳng 3 API JSON nội bộ của Vietstock (`getrptterm`, `getrptfile`)
  để lấy danh sách kỳ báo cáo/báo cáo của 1 kỳ, không cần trình duyệt headless. Vietstock có **7 loại kỳ
  mỗi năm** (đã xác nhận qua gọi API thật 2026-07-05): Quý 1-4, "6T" (6 tháng đầu năm - báo cáo soát xét
  bán niên, hồ sơ RIÊNG với Quý 2 dù cùng hạn cuối kỳ 30/6), "9T" (9 tháng, cùng hạn Quý 3), "Năm" (báo
  cáo kiểm toán cả năm, cùng hạn Quý 4) - `fetchReportTerms()` lấy danh sách kỳ THẬT này (dropdown UI tự
  "tịnh tiến" theo ngày hiện tại vì là dữ liệu sống, không cần tự tính lịch); `fetchReportFilesForTerm()`
  lấy danh mục báo cáo thật của 1 kỳ (dùng cho xem trước lẫn tải thật).
- `lib/period-label.ts` - suy ra nhãn hiển thị ("Quý 2/2026", "6 tháng đầu năm 2026"...) và tên thư mục
  từ 1 `ReportTerm`.
- `lib/quarter.ts` - chỉ còn tính "quý vừa qua" theo giờ Việt Nam (`getPreviousQuarter`/`isSameQuarter`) -
  dùng để xác định mặc định dropdown + bật lựa chọn "Từ lần tải cuối" đúng lúc.
- `lib/filter.ts` - lọc sơ bộ theo **metadata** (mã CK, tên công ty, tiêu đề...) trước khi tải - hiện
  đang pass-through (giữ nguyên toàn bộ), chờ chốt tiêu chí thật.
- `lib/download.ts` - tải file báo cáo về `data/reports/<năm>-Q<quý>/` (bất kể định dạng gì - việc nhận
  diện/giải nén là của `lib/report-source.ts`).
- `lib/report-source.ts` (`resolveReportSourceFiles`) - chuẩn hoá MỌI định dạng tải về thành 1 hoặc
  nhiều file PDF/DOCX/DOC đọc được: PDF/DOCX/DOC giữ nguyên 1-1; ZIP (`adm-zip`)/RAR (`node-unrar-js`,
  chạy WASM, không cần cài `unrar`) giải nén ra, giữ lại các entry PDF/DOCX/DOC (bỏ qua ảnh/readme...) -
  **1 lần tải có thể ra NHIỀU dòng** nếu zip/rar chứa nhiều file (vd vừa có bản Hợp nhất vừa Riêng lẻ).
  Trước đây các file `.zip` (VD `CAP_...zip`, `KTS_...zip` ở Q2/2026) bị bỏ qua hoàn toàn - đã test lại
  bằng zip thật, ra đúng các PDF bên trong.
- `lib/report-extract.ts` (`extractReportContentForResolvedFiles`) - điểm nối DUY NHẤT rẽ nhánh theo
  định dạng để trích 3 bảng (CHỈ 3 bảng - KHÔNG còn toàn văn ở bước này nữa, xem `lib/export/full-document.ts`
  dưới): PDF qua `determineStatementPageScope` + Mistral OCR (`extractFinancialStatements`, chỉ phạm vi
  trước "Thuyết minh", rẻ); DOCX qua `lib/export/docx-statements.ts` (mammoth, đọc bảng HTML thật, chuyển
  sang cú pháp markdown của Mistral rồi tái dùng `parseStatementsFromMarkdown`); DOC (Word 97-2003 nhị
  phân cũ) qua `lib/export/doc-statements.ts` (`word-extractor` lấy text thuần, tự dò ranh giới cột bằng
  `lib/text-columnarize.ts` - độ tin cậy thấp hơn docx/pdf vì không có ranh giới cột gốc). DOCX/DOC
  **KHÔNG gọi AI/OCR nào** (đọc trực tiếp), khác PDF phải OCR.
- `lib/statement-scope.ts` (`classifyStatementScope`) - phân loại "Hợp nhất/Riêng lẻ/Chung" cho cột
  "Loại BCTC": ưu tiên dò từ khoá trong tên file/tiêu đề Vietstock, fallback dò trong chính nội dung tài
  liệu, và trả "Chung" (KHÔNG đoán bừa Hợp nhất hay Riêng lẻ) nếu không thấy dấu hiệu gì - đúng cho công
  ty không có công ty con, chỉ có 1 báo cáo duy nhất.
- `lib/analysis.ts` (`computeAnalysisRows`) - áp tiêu chí đọc BCTC để ra % thay đổi mỗi chỉ tiêu (CĐKT so
  đầu kỳ, KQKD so cùng kỳ - đã có sẵn 2 cột đó ngay trong 1 báo cáo). **TODO: đang pass-through (trả
  rỗng), chờ tiêu chí thật của user** - khi có, chỉ cần sửa file này, không đụng UI/pipeline/export.
- `lib/custom-source.ts` (`runCustomSourceCheck`) - nút "Thêm nguồn riêng": dùng Mistral chat
  (`lib/ai/mistral-chat.ts`, cùng `MISTRAL_API_KEY`) duyệt trang tối đa 4 bước nhảy (VD trang chủ ->
  "Quan hệ cổ đông" -> "Báo cáo tài chính") để tự tìm link BCTC, rồi CHỈ trích 3 bảng (không toàn văn,
  giống luồng Vietstock) - chạy trên GitHub Actions runner (xem mục dispatch dưới), LUÔN ghi
  `FetchStatus.lastCustomSourceCheck` (kể cả không tìm thấy) qua `writeCustomSourceCheck` để
  `app/CustomSourceForm.tsx` (polling) phân biệt được "chưa xong" với "xong nhưng không thấy". Mã
  CK/Sàn GD/Quý/Năm/Loại BCTC (`CustomSourceOverrides`) do người dùng tự nhập trên form - **sửa
  2026-07-29**: trước đây app tự đoán (bỏ trống `stockCode`/`exchange`, `getPreviousQuarter()`,
  `classifyStatementScope()`) và hay ra kết quả trống/sai vì website từng công ty không có quy ước chung
  như Vietstock để suy dựng chính xác.
- `lib/summary-row.ts`, `lib/export/summary-excel.ts`/`summary-pdf.ts`, `app/api/export-summary` - bảng
  tổng hợp % nhiều công ty (build buffer, không ghi đĩa) từ đợt làm trước - vẫn giữ code, nhưng **hiện
  không còn nút nào trên UI gọi tới** (nút "Excel"/"PDF" mỗi dòng giờ trỏ vào `app/api/report-file`, xem
  dưới) - để đó chờ quyết định lại cách dùng khi có tiêu chí % thật.
- `lib/pdf-text.ts` (`determineStatementPageScope`) - dùng Tesseract.js (local, không tốn token) **CHỈ
  để xác định phạm vi trang** trước điểm "Thuyết minh báo cáo tài chính" (fuzzy match, chịu được lỗi
  OCR) - không dùng để đọc nội dung số liệu, việc đó do Mistral OCR đảm nhiệm (xem dưới).
- `lib/ai/mistral-ocr.ts` (`callMistralOcr`) - gọi Mistral OCR API (`api.mistral.ai/v1/ocr`, model
  `MISTRAL_OCR_MODEL`, mặc định `mistral-ocr-latest`) trên chính file PDF gốc, trả về markdown từng
  trang. Tự động retry khi gặp lỗi mạng/tạm thời (429, 5xx, kết nối bị cắt giữa chừng) - tối đa 3 lần,
  cách nhau 2s, không retry lỗi request/key sai (4xx khác).
- `lib/export/markdown-tables.ts` (`parseStatementsFromMarkdown`) - parse markdown Mistral trả về
  thành 3 bảng (`FinancialStatements`) **hoàn toàn local, không gọi AI thêm**: nhận diện 3 mục theo tiêu
  đề (bỏ qua mục lục trang bìa liệt kê cả 4 tên bảng cùng lúc), gộp các bảng con trong 1 mục (VD bảng
  cân đối kế toán thường tách "Tài sản" + "Nguồn vốn" thành 2 bảng markdown riêng), và canh lại các dòng
  bị lệch cột (theo nội dung - tìm ô nhãn/mã số/giá trị bằng hình dạng, không theo vị trí cố định).
- `lib/export/financial-statements.ts` (`extractFinancialStatements`) - gọi `callMistralOcr` cho phạm
  vi trang đã xác định, parse qua `markdown-tables.ts`, rồi kiểm tra chéo (`validate-statements.ts`).
  Không còn vòng lặp "gọi lại AI sửa lỗi" như bản Qwen vision cũ (khái niệm đó dựa trên việc yêu cầu
  model đọc lại ảnh kỹ hơn, không áp dụng được với OCR thuần) - nếu kiểm tra chéo phát hiện lệch, báo
  qua `warnings`, không tự "sửa".
- `lib/export/full-document.ts` (`extractFullReportFromPdf`) - OCR TOÀN VĂN CẢ tài liệu (kể cả Thuyết
  minh) trong 1 LẦN GỌI DUY NHẤT, rồi tách CẢ 3 bảng lẫn toàn văn TỪ CÙNG 1 kết quả đó - CHỈ dùng lúc
  user bấm "Xuất Excel/PDF" cho 1 báo cáo cụ thể (`app/api/report-file`), KHÔNG BAO GIỜ ghép với kết quả
  OCR 3 bảng (rẻ hơn, phạm vi hẹp hơn) đã tính lúc "Tải BCTC" - quyết định của user (2026-07-06): ghép 2
  lần OCR độc lập trên cùng 1 file dễ sai lệch ngầm, thà tính lại từ đầu. Để làm được điều này,
  `lib/export/markdown-tables.ts` (`parseStatementsFromMarkdown`) được sửa thêm 1 mốc chặn ở "Thuyết
  minh" cho mục "Lưu chuyển tiền tệ" (mục cuối, trước đây mặc định chạy tới hết văn bản - đúng khi đầu
  vào chỉ có phạm vi trước Thuyết minh, nhưng SAI khi đầu vào là toàn văn).
- `lib/export/validate-statements.ts` - kiểm tra cục bộ (không gọi AI) trên bảng đã cấu trúc hoá, theo
  nguyên tắc **fail-closed**: không kiểm tra được thì báo là lỗi, không được im lặng bỏ qua.
  - Tổng cộng tài sản = Tổng cộng nguồn vốn (theo mã số 100/200/270, 300/400/440).
  - Tổng các mục con cấp 2 (nhận diện qua mã số **và** ký hiệu La Mã ở cột STT hoặc tiền tố trong tên
    chỉ tiêu - không chỉ dựa "mã số chia hết cho 10", vì vài dòng chi tiết thường cũng tình cờ chia hết
    cho 10, vd mã 320/420) khớp với dòng tổng của nhóm.
  - Lợi nhuận gộp = Doanh thu thuần - Giá vốn hàng bán (dò theo tên, có fallback theo mã số 10 nếu tài
    liệu viết tắt "DT thuần" thay vì "Doanh thu thuần").
  - Lợi nhuận sau thuế = Lợi nhuận trước thuế - Chi phí thuế TNDN (hiện hành + hoãn lại, cộng dồn 2 dòng
    chi tiết nếu tách riêng - ưu tiên dòng tổng đã cộng sẵn nếu báo cáo có in).
- `lib/export/excel.ts` - ghi 3 bảng ra 1 file `.xlsx`, mỗi bảng 1 sheet (chi tiết TỪNG báo cáo). Mỗi
  sheet có thêm 1 cột "% thay đổi" cuối bảng (so cột kỳ này/kỳ trước của chính bảng đó) - riêng KQKD chỉ
  so theo cặp cột Quý, không tính với Lũy kế từ đầu năm (yêu cầu user 2026-07-13).
- `lib/export/pdf.ts` (`writeReportPdf`) - xuất PDF text sạch (không phải ảnh scan, chọn/copy/highlight
  được), gồm 3 bảng + toàn văn báo cáo (chi tiết TỪNG báo cáo).
- `lib/export/pdf-shared.ts` - phần "vẽ bảng PDF" thuần tuý (font, `PdfWriter`, `computeColumnLayout`,
  `drawTableRow`...) tách ra từ `pdf.ts` để dùng chung với `summary-pdf.ts`.
- `lib/export/output-filename.ts` (`buildOutputFilename`) - đặt tên file xuất theo đúng quy ước user
  chốt (2026-07-06): `{Mã CK}_{2 số cuối năm}{hậu tố kỳ}_BCTC{hậu tố loại}` (VD `HSG_26Q2_BCTC_HN`,
  `HSG_26Q2_BCTC_M`, hoặc không hậu tố loại nếu "Chung") - dùng cho cả tên file lưu cục bộ lẫn
  `Content-Disposition` trả về trình duyệt.
- `lib/ai/mistral-chat.ts` - client Mistral chat completions (khác `mistral-ocr.ts` - dùng để "suy luận"
  trên text, không phải OCR) - cho bước duyệt trang tìm nguồn riêng (`lib/custom-source.ts`).
- `lib/ai/qwen.ts` - client Qwen (qua OpenRouter) - **KHÔNG còn dùng cho bước trích 3 bảng nữa** (đã
  chuyển sang Mistral OCR). Giữ lại dự phòng cho bước lọc theo tiêu chí (`lib/content-filter.ts`) sau
  này nếu cần AI đọc/đánh giá nội dung - `OPENROUTER_API_KEY` đang bị comment trong `.env`, bỏ comment +
  điền lại key thật khi cần dùng.
- `lib/ai/claude.ts` - client Claude, viết sẵn nhưng chưa dùng ở đâu (dự phòng).
- `lib/pipeline.ts` - orchestrator dùng chung cho cả CLI (`scripts/run-fetch.ts`) và GitHub Actions
  (`.github/workflows/fetch-bctc.yml`); `runFetchPipeline(options)` nhận `{term|quarter+year, onlyMissing,
  reportLimit}` - CHỈ trích 3 bảng + tính % + phân loại cho MỌI báo cáo, ghi `data/latest-fetch.json` -
  KHÔNG còn tự OCR toàn văn/ghi `.xlsx`/`.clean.pdf` ở bước này nữa (dời sang lúc user bấm "Xuất", xem
  `app/api/report-file`); `addCustomReport`/`writeCustomSourceCheck` để `lib/custom-source.ts` ghi thêm.
- `.github/workflows/fetch-bctc.yml` - **CHẠY THẬT PIPELINE** trên GitHub Actions runner (không giới hạn
  vài giây như Vercel serverless) - nhận input qua `workflow_dispatch` (`mode: term|custom` + các tham
  số tương ứng), chạy `npx tsx scripts/run-fetch.ts`, rồi commit `data/latest-fetch.json` bằng
  `stefanzweifel/git-auto-commit-action@v5` - cú push đó tự khiến Vercel deploy lại (Git integration mặc
  định). Theo ĐÚNG khung `.github/workflows/news-digest.yml` của 3 project cũ cùng tác giả
  (`loc_tin`/`Loc_Tin_Mistral`/`loc_tin_qwen`) - đã xác nhận qua đọc code + git log thật là mô hình này
  chạy đúng trong thực tế.
- `app/api/trigger-fetch`, `app/api/custom-source` - KHÔNG còn chạy pipeline trực tiếp - chỉ
  `POST .../actions/workflows/fetch-bctc.yml/dispatches` (dùng PAT `GITHUB_DISPATCH_TOKEN`, raw `fetch`,
  không Octokit) để kích hoạt workflow trên, theo đúng `trigger-digest`/route tương tự của loc_tin.
- `app/FetchControls.tsx` - dropdown chọn kỳ (lấy trực tiếp từ `app/api/report-terms`, KHÔNG tự sinh) +
  lựa chọn "Từ lần tải cuối" (đúng Quý vừa qua - CHỈ tải bù báo cáo CHƯA CÓ trong kết quả đã tích luỹ
  của kỳ đó, so khớp qua `reportIdentityKey`, KHÔNG còn lọc theo thời gian như trước 2026-07-20 - tránh bỏ
  sót báo cáo xuất hiện trước lần tải cuối nhưng chưa từng tải được, vd do timeout Mistral hoặc lần đó chỉ
  chọn tay 1 phần - xem `onlyMissing` ở `lib/pipeline.ts`) hoặc "số BCTC gần nhất" (kỳ khác), nút "Tải BCTC"
  - polling `app/api/fetch-status` (đổi `generatedAt` = xong, tự reload).
- `app/CustomSourceForm.tsx` - nút "Thêm nguồn riêng" -> input link + Mã CK + Sàn GD (HoSE/HNX/UPCoM/Khác)
  + Quý/Năm + Loại BCTC (Hợp nhất/Riêng lẻ/Chung, tất cả bắt buộc, xem sửa 2026-07-29 ở mục
  `lib/custom-source.ts` trên) + Enter ->
  dispatch (không trả kết quả ngay nữa) -> polling `app/api/fetch-status`, đối chiếu
  `lastCustomSourceCheck.requestId` (tự sinh lúc gửi) để phân biệt "chưa xong" với "xong nhưng không
  thấy" (hiện "Chưa có").
- `app/ReportsSummaryTable.tsx` - bảng STT/Mã CK/Sàn giao dịch/Tên tài liệu/Ngày cập nhật/Tên công
  ty/Loại BCTC/cột % động (rỗng cho tới khi `lib/analysis.ts` có tiêu chí thật) + 2 nút Excel/PDF mỗi
  dòng, LUÔN bật (không còn kiểm tra file có sẵn hay không - xem `app/api/report-file` dưới).
- `app/api/report-file` - viết lại hoàn toàn, xuất theo tên `lib/export/output-filename.ts`, 2 nhánh
  KHÁC NHAU tuỳ `kind` (chốt lại 2026-07-06 sau khi user chỉnh):
  - `kind=excel` - dùng THẲNG `report.statements` đã OCR sẵn lúc "Tải BCTC" (`lib/pipeline.ts`) - KHÔNG
    tải lại file gốc, KHÔNG gọi AI gì thêm (Excel không có toàn văn nên không có rủi ro "ghép 2 lần OCR").
  - `kind=pdf` - CẦN cả bảng lẫn toàn văn ra từ CÙNG 1 nguồn nên **tải LẠI file gốc** từ `report.fileUrl`
    (Vietstock/nguồn riêng đều host lâu dài) rồi OCR TOÀN VĂN TỪ ĐẦU (`lib/export/full-document.ts` cho
    PDF, đọc lại qua mammoth/word-extractor cho DOCX/DOC - vẫn không AI) - KHÔNG dùng `report.statements`
    cũ, tránh ghép 2 kết quả OCR độc lập làm 1.
  - Cả 2 đều lưu thêm 1 bản vào đĩa server (`EXPORT_SAVE_DIR`, mặc định `data/exports/`) TRƯỚC khi trả
    response - **lưu ý quan trọng**: đây KHÔNG PHẢI cách đưa file "vào máy người dùng" trên Vercel - máy
    chạy server (Vercel) và máy người dùng là 2 máy KHÁC NHAU, web app không có cách nào ghi file thẳng
    vào 1 thư mục tuỳ ý trên máy người dùng (giới hạn bảo mật trình duyệt, không phải hạn chế của code).
    Đường DUY NHẤT file "vào máy người dùng" là qua `Content-Disposition: attachment` + trình duyệt tự
    tải (đã có sẵn, luôn hoạt động cả local lẫn Vercel) - mặc định lưu vào thư mục Downloads của trình
    duyệt, đổi được trong cài đặt trình duyệt. Bước ghi đĩa server chỉ thực sự "vào máy người dùng" khi
    server VÀ trình duyệt là CÙNG 1 máy (`npm run dev` local) - set `EXPORT_SAVE_DIR` trong `.env` để đổi
    thư mục này sang đường dẫn tuỳ ý (VD `D:\Temporary FS`) khi chạy local. Trên Vercel, bước này ghi vào
    `/tmp` rồi mất ngay (đĩa ngoài `/tmp` read-only) - KHÔNG ảnh hưởng gì tới việc tải qua trình duyệt.

## Chạy

```bash
npm install
npm run dev        # mở http://localhost:3000
# hoặc
npm run fetch       # chạy thẳng từ terminal, không cần mở web (luôn lấy "quý vừa qua", không giới hạn)
```

Biến môi trường (`.env` cho local; xem mục dispatch dưới để biết biến nào cần set ở đâu khi deploy):

- `MISTRAL_API_KEY` - key riêng của Mistral (KHÔNG qua OpenRouter) - bắt buộc cho bước trích 3 bảng PDF,
  OCR toàn văn lúc xuất (`lib/export/full-document.ts`), và duyệt trang tìm nguồn riêng
  (`lib/ai/mistral-chat.ts`).
- `MISTRAL_OCR_MODEL` - mặc định `mistral-ocr-latest`.
- `MISTRAL_CHAT_MODEL` - mặc định `mistral-large-latest` (dùng cho `lib/custom-source.ts`).
- `GITHUB_DISPATCH_TOKEN` - PAT GitHub (scope `Actions: Read and write` + `Contents: Read and write`,
  giới hạn đúng repo) - dùng để `app/api/trigger-fetch`/`app/api/custom-source` kích hoạt
  `.github/workflows/fetch-bctc.yml`. KHÔNG cần cho `npm run dev`/`npm run fetch` local (chỉ dùng khi
  chạy qua web thật) - **chỉ set trên Vercel**, KHÔNG set trong `.env`/GitHub repo secrets (chiều gọi
  ngược lại: Vercel gọi GitHub, không phải GitHub gọi Vercel).
  Từ 30/12/2026 phải cấp thêm repo `Loc_Tin_Deepseek`: Watchlist đọc/ghi danh mục chung ở đó (`app/api/watchlist`).
- `EXPORT_SAVE_DIR` - tuỳ chọn, đổi thư mục lưu bản sao cục bộ của `app/api/report-file` (mặc định
  `data/exports/` trong project) - CHỈ có ý nghĩa khi chạy `npm run dev` local (xem giải thích ở
  `app/api/report-file` phía trên) - VD set `D:\Temporary FS` để file xuất ra nằm thẳng ở đó.
- `OPENROUTER_API_KEY` - đang comment, dự phòng cho bước lọc theo tiêu chí sau này (xem trên).
- `QWEN_MODEL` - dự phòng, đi cùng `OPENROUTER_API_KEY`.
- `CLAUDE_API_KEY` / `CLAUDE_MODEL` - dự phòng, chưa dùng.

Lưu ý: `npm run dev` (Next.js) tự nạp `.env`, nhưng `npm run fetch` (chạy thẳng bằng `tsx`) không tự
nạp - `scripts/run-fetch.ts` đã tự gọi `process.loadEnvFile('.env')` để bù việc này.

`next.config.js` có `experimental.serverComponentsExternalPackages` đánh dấu `pdf-parse`/`pdfjs-dist`
(và các package đọc file mới: `mammoth`, `word-extractor`, `adm-zip`, `node-unrar-js`, `tesseract.js`)
là package ngoài - THIẾU dòng này thì MỌI route API đụng tới `lib/pipeline.ts` sẽ lỗi 500 ngay
("Object.defineProperty called on non-object", do Next cố bundle `pdfjs-dist` qua webpack trong route
handler) - đã gặp và fix thật khi test lại giao diện lần này (2026-07-05).

## Triển khai lên web (Vercel) - ĐÃ CHỌN HƯỚNG, đang deploy tại `hoangxin/Loc_BCTC_Mistral`

**Đã chọn: dispatch GitHub Actions** (biến thể của "hướng 1" đã bàn trước đây - worker rời, nhưng dùng
GitHub Actions runner có sẵn thay vì phải tự vận hành máy/server riêng) - đúng theo mô hình 3 project cũ
cùng tác giả (`loc_tin`, `Loc_Tin_Mistral`, `loc_tin_qwen`) đã dùng thật:

1. **"Tải BCTC" / "Thêm nguồn riêng"** (nặng, hàng chục báo cáo/lần) - web (Vercel) chỉ dispatch
   `.github/workflows/fetch-bctc.yml`, pipeline thật chạy trên GitHub Actions runner (tối đa 60 phút,
   không giới hạn vài giây như serverless), rồi commit `data/fetch-status/` lại `main` (từ 2026-10-25
   không còn là 1 file `data/latest-fetch.json` nữa, xem `lib/status-store.ts`) - cú push đó
   tự khiến Vercel deploy lại. Web polling `generatedAt`/`lastCustomSourceCheck` rồi reload. **KHÔNG cần
   Vercel Blob/S3** - chỉ 1 file JSON nhẹ được commit, không phải file PDF/Excel. Cùng lúc, mỗi báo cáo
   OCR thành công cũng ghi kèm markdown thô vào `data/ocr-markdown/<MÃ>__<kỳ>.md` (`lib/ocr-markdown-store.ts`,
   GHI ĐÈ theo mã+kỳ+phạm vi nên không phình theo lịch sử) và commit cùng bước trên - để debug/điều tra
   sau này (vd 1 báo cáo live có bảng rỗng bất thường) không cần OCR thật lại lần 2.
2. **"Xuất Excel/PDF"** (nhẹ, xử lý ĐÚNG 1 báo cáo) - chạy THẲNG trong 1 API route Vercel bình thường
   (`app/api/report-file`), KHÔNG cần dispatch - tải lại file gốc từ `fileUrl` + OCR toàn văn ngay lúc đó
   (Mistral đủ nhanh cho serverless, đúng "hướng 3" đã bàn trước đây, nhưng áp dụng cho xuất-từng-báo-cáo
   thay vì cho cả pipeline hàng loạt).

Việc cần làm 1 lần (không tự động hoá được, cần đăng nhập tài khoản/tạo token):
- Tạo GitHub PAT (fine-grained, scope `Actions: Read and write` + `Contents: Read and write`, giới hạn
  đúng repo) → set làm biến môi trường **Vercel** `GITHUB_DISPATCH_TOKEN`.
- Set secret **GitHub repo** (Settings → Secrets and variables → Actions): `MISTRAL_API_KEY` (bắt buộc,
  workflow cần để OCR 3 bảng), `MISTRAL_OCR_MODEL`/`MISTRAL_CHAT_MODEL` (tuỳ chọn).
- `MISTRAL_API_KEY` set trên **Vercel** (mục biến môi trường ở trên) vẫn cần riêng - dùng cho
  `app/api/report-file` (OCR toàn văn lúc xuất, chạy trên Vercel) - 2 nơi set KHÁC NHAU, cùng 1 giá trị.

### Hạn mức deployment - lý do web có thể KHÔNG cập nhật dù Actions báo thành công

Sự cố 2026-10-29: GitHub Actions chạy xong, 43 báo cáo Q3/2026 đã nằm trong repo (commit `72a3033`),
nhưng web vẫn hiện số liệu hôm trước. Nguyên nhân: **Vercel từ chối build**, trạng thái trên chính commit
đó ghi `failure - "Deployment rate limited — retry in 24 hours"`. Vì dữ liệu được đọc từ đĩa trong bản
build đã deploy (`readStatus()`, route `force-dynamic`), không deploy lại thì web đứng nguyên số cũ.

Ba ràng buộc cần nhớ:

- **Mọi nhánh đều tốn deployment, không riêng `main`.** Vercel mặc định build MỌI nhánh thành bản
  Preview. Nhánh `user-marks` (nơi `app/api/report-marks` lưu đánh dấu) bị chặn riêng bằng
  `git.deploymentEnabled` trong `vercel.json`, và file này phải có mặt trên **CẢ** `main` lẫn
  `user-marks` vì Vercel đọc `vercel.json` của chính commit được push.
- **Repo đang nối với 2 project Vercel** (`loc-bctc-mistral` và `loc_bctc_mistral`, tạo ngày 7/7/2026
  cách nhau 30 phút), nên mỗi commit tốn 2 deployment. Xoá bớt 1 project thì giảm nửa.
- **Hạn mức là cửa sổ trượt 24 giờ, không phải mốc reset.** Suất nhả dần khi deployment cũ hết hạn, và
  suất vừa nhả bị cú push kế tiếp ăn ngay - nên khi đang chạm trần, một đợt commit dày đặc sẽ liên tục
  cướp chỗ của lần deploy thật.

Chẩn đoán khi web không cập nhật (không cần token Vercel):

```bash
# Vercel nói gì về commit đó? Bị hạn mức từ chối thì CÓ status failure.
gh api repos/hoangxin/Loc_BCTC_Mistral/commits/<sha>/statuses \
  --jq '.[] | "\(.context) | \(.state) | \(.description)"'

# Deployment thật sự được tạo, kèm tên project và Production/Preview.
gh api "repos/hoangxin/Loc_BCTC_Mistral/deployments?per_page=20" \
  --jq '.[] | "\(.created_at) \(.sha[0:7]) \(.environment)"'
```

Phân biệt 2 trường hợp dễ nhầm: commit bị **hạn mức** từ chối vẫn CÓ status `failure`; commit bị
`vercel.json` chặn thì **không có status nào** vì Vercel không xét tới. Nút "Redeploy" trên dashboard
dựng lại ĐÚNG commit của bản deployment đó, không phải HEAD mới nhất - muốn đưa commit mới lên phải
push mới hoặc gọi Deploy Hook của nhánh.

`lib/report-source.ts` giải nén RAR qua `node-unrar-js` (WASM) bằng đường dẫn `process.cwd()` tới
`node_modules` (tránh webpack/`@vercel/nft` cố bundle file `.wasm`) - chạy trên GitHub Actions runner
(luôn có `node_modules` từ `npm ci`) nên vẫn ổn, nhưng CHƯA kiểm chứng nếu sau này chuyển RAR-handling
sang chạy trực tiếp trên Vercel serverless.
