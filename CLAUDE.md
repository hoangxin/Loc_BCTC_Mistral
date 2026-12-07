# Quy tắc bắt buộc khi làm việc trên Loc_BCTC_Mistral

## Trước khi gọi Mistral OCR thật (tốn phí)

Sự cố 2026-07-14: tự dựng lại vòng lặp OCR trong 1 script rời thay vì tái
dùng hàm production, chọn nhầm endpoint (sync thay vì batch) dựa trên 1
comment đã lỗi thời thay vì grep code thật, gây tốn phí OCR thật mà không
lấy được dữ liệu dùng được. Để không lặp lại:

1. **Không bao giờ tự viết lại vòng lặp gọi OCR** (chọn sync/batch, tự lặp
   probe theo trang) trong 1 script rời. Luôn tái dùng thẳng hàm production
   đang export sẵn (`extractFinancialStatementsWithOcrProbe` trong
   `lib/export/financial-statements.ts`, hoặc hàm cấp cao hơn
   `extractReportContent` trong `lib/report-extract.ts`) cho MỌI script re-fetch
   1 báo cáo cụ thể. Việc này tự động đảm bảo dùng đúng endpoint/logic y hệt
   production, loại bỏ hẳn lớp lỗi "chọn nhầm client OCR".
2. **Không bao giờ kết luận 1 hàm/đường code "đang dùng" hay "chưa dùng"
   trong production chỉ từ 1 dòng comment.** Comment mô tả trạng thái đó rất
   dễ lỗi thời khi code đổi sau đó mà không ai cập nhật lại comment. Luôn
   `grep` toàn bộ codebase tìm nơi THẬT SỰ import/gọi hàm đó trước khi hành
   động dựa trên kết luận này.
3. **Trước MỌI lần gọi OCR thật** (không chỉ lần đầu của cả nhiệm vụ): nói rõ
   chi phí dự kiến (số trang) và xin xác nhận - kể cả khi nhiệm vụ tổng thể
   đã được duyệt trước đó, nếu cơ chế gọi cụ thể thay đổi (vd đổi từ sync
   sang batch) hoặc đã phát sinh chi phí ngoài dự kiến, phải dừng lại hỏi lại,
   không tự ý tiếp tục.
4. **Lưu output thô ra đĩa NGAY sau mỗi lần gọi OCR thành công**, trước khi
   parse/xử lý tiếp - nếu bước sau lỗi, không cần gọi OCR lại (xem
   `feedback_never_reocr_when_cache_exists` trong bộ nhớ).
5. **Nếu gặp hiện tượng không giải thích được** (vd dữ liệu/job lạ không khớp
   với những gì mình vừa gọi): dừng lại hỏi người dùng ngay, không tiếp tục
   suy đoán/thử thêm lệnh gọi API thật để tự kiểm chứng giả thuyết.

## Cache kết quả (data/fetch-status/)

Từ 2026-10-25 cache KHÔNG còn là 1 file `data/latest-fetch.json` mà tách thành
`data/fetch-status/index.json` (phần dùng chung) + mỗi kỳ 1 file
`data/fetch-status/<năm>-<kỳ>.json` — xem `lib/status-store.ts`. Lý do: file đơn
đã 52MB, vượt mức GitHub khuyến nghị, và mỗi lần chạy fetch commit lại TOÀN BỘ
file nên repo phình hàng chục MB mỗi lần. Luôn đọc/ghi qua `readStatus()` /
`writeStatus()`, đừng mở thẳng file.

Cache là dữ liệu đã tính sẵn 1 lần, KHÔNG tự cập nhật khi
code đổi. Sau khi sửa code ở tầng validate/analysis (không đụng tới cách đọc
markdown), chạy `scripts/resync-cache.ts` để đồng bộ `warnings`/`analysis`
mà không cần OCR lại - xem comment đầu file đó. Nếu sửa ở tầng PARSER (cách
đọc bảng từ markdown), resync không đủ - cache cũ vẫn giữ dữ liệu parse sai,
cần re-fetch thật cho báo cáo bị ảnh hưởng (xin xác nhận trước, xem mục trên).

## Bắt buộc: chạy regression toàn corpus TRƯỚC khi push thay đổi parser/analysis

Mọi thay đổi trong `lib/export/markdown-tables.ts`, `lib/export/statement-shared.ts`,
`lib/export/validate-statements.ts` hay `lib/analysis.ts` đều có thể làm sai
hàng trăm báo cáo khác mà không ai thấy. Trước khi push:

1. Lấy bản `data/ocr-markdown` + `data/fetch-status/` đang chạy thật
   (tarball repo trên GitHub là đủ, không cần OCR lại).
2. Chạy `scripts/_debug-corpus-regression-2026-10-20.ts <thư-mục-đó>` - script
   parse lại toàn bộ ~1.200 markdown bằng parser hiện tại rồi so với cache.
3. **Luôn chạy 2 lần: một lần với code GỐC (chưa sửa) để lấy baseline.** Không
   có baseline thì không phân biệt được "lỗi sẵn có" với "lỗi mình vừa gây ra" -
   ART/MIG/QHD lệch sẵn so với cache, rất dễ bị đổ oan cho thay đổi mới.
4. Mở từng báo cáo có LNST đổi, đối chiếu với markdown gốc. Đừng cho rằng
   "ít dòng hơn = tệ hơn": phần lớn là rác bị loại đúng. Ngược lại, một con số
   nhìn hợp lý vẫn có thể SAI (bảng giải trình ghi bằng TRIỆU đồng).
5. Nếu một thay đổi làm đổi kết quả của hàng trăm báo cáo mà không kiểm chứng
   nổi, BỎ nó đi - ghi lại dưới dạng comment đã thử + lý do bỏ (xem
   `findLnstCongTyMe` trong `lib/analysis.ts`).

## Mọi request HTTP ra ngoài đi qua lib/http.ts

User-Agent, header trình duyệt và retry lỗi tạm thời được định nghĩa DUY NHẤT
ở `lib/http.ts`. Sự cố 2026-10-20 (6 báo cáo Q3/2026 lỗi 404 liên tiếp): bản
sửa UA ngày 2026-07-31 chỉ áp vào `lib/vietstock-reports.ts`, bỏ quên
`lib/download.ts` và `lib/custom-source.ts` - 2 file vẫn gửi UA ngắn
`'Mozilla/5.0'` và bị Cloudflare của static2.vietstock.vn chặn. Khi sửa bất
cứ thứ gì liên quan tới cách gọi mạng, sửa ở `lib/http.ts` chứ không sửa tại
chỗ, và `grep` lại toàn repo xem còn chỗ nào tự đặt header/retry riêng không.

## Thông tư 99/2025 + 43/2026: LUÔN nhận CẢ 2 tên, không phân nhánh theo thông tư

Từ năm tài chính bắt đầu từ/sau 01/01/2026:
- **TT 99/2025/TT-BTC** (ban hành 27/10/2025) thay TT 200/2014 cho BCTC RIÊNG
  (mẫu B01-DN, B02-DN, B03-DN, B09-DN; giữa niên độ: B01a/B02a/B03a đầy đủ,
  B01b/B02b/B03b tóm lược). Không áp dụng cho ngân hàng/CTCK/bảo hiểm.
- **TT 43/2026/TT-BTC** (ban hành 20/04/2026) sửa TT 202/2014 cho BCTC HỢP NHẤT
  (mẫu B01-DN/HN, B02-DN/HN, B03-DN/HN).

Bảng đổi tên (khoản 3-10 Điều 2 TT43 + mẫu Phụ lục IV TT99):

| TT 200/2014 | TT 99/2025 + TT 43/2026 |
|---|---|
| Bảng cân đối kế toán | Báo cáo tình hình tài chính |
| Chi phí trả trước ngắn/dài hạn (151/261) | Chi phí chờ phân bổ ngắn/dài hạn (161/271) |
| Doanh thu chưa thực hiện ngắn/dài hạn (318/336) | Doanh thu chờ phân bổ ngắn/dài hạn (319/337) — **riêng BCTC HỢP NHẤT vẫn giữ tên cũ** (khoản 11 Điều 2 TT43) |
| Thặng dư vốn cổ phần (412) | Thặng dư vốn (412) |
| Cổ phiếu quỹ (415) | Cổ phiếu mua lại của chính mình (415) |
| Dự phòng đầu tư tài chính dài hạn (254) | Dự phòng tổn thất đầu tư vào đơn vị khác dài hạn (264) |
| Chi phí lãi vay (KQKD 24) | Chi phí đi vay (24) |
| Tiền chi trả lãi vay (LCTT 04); Tiền lãi vay đã trả (14) | Chi phí đi vay đã trả (04/14) |
| Tiền chi nộp thuế TNDN (LCTT 05) | Thuế thu nhập doanh nghiệp đã nộp (05) |
| Tăng, giảm chi phí trả trước (LCTT 12) | Tăng, giảm chi phí chờ phân bổ (12) |
| Phải thu/Phải trả theo tiến độ **kế hoạch** hợp đồng xây dựng | ... theo tiến độ hợp đồng xây dựng |

Thêm mới: **Tài sản sinh học ngắn hạn (150)** + **dài hạn (230)**; **Phải trả cổ
tức, lợi nhuận (313)**; tách **Thuế và các khoản phải nộp NN** thành ngắn hạn
(314) + dài hạn (333); **Lãi/lỗ của hoạt động bán, thanh lý BĐS đầu tư (KQKD
21)**. Bỏ: Phải thu về cho vay ngắn/dài hạn (gộp vào Đầu tư nắm giữ đến ngày đáo
hạn), Quỹ hỗ trợ sắp xếp doanh nghiệp (419), Nguồn vốn đầu tư XDCB (422), nhóm
Nguồn kinh phí và quỹ khác (430), và cấp trung gian "I. Vốn chủ sở hữu" (410).
Mã số dịch chuyển hàng loạt (TỔNG CỘNG TÀI SẢN 270 -> **280**) - đây là lý do
code KHÔNG được tra theo mã số, xem mục dưới.

Công thức KQKD khác nhau giữa riêng và hợp nhất:
- Riêng (B02-DN): `30 = 20 + 21 + 22 - (23 + 25 + 26)`
- Hợp nhất (B02-DN/HN): `30 = 20 + 21 + (22 - 23) - (25 + 26) + 27`, trong đó
  **mã 27 "Phần lãi hoặc lỗ trong công ty liên doanh, liên kết"** (TT202 cũ là
  mã 24) chỉ có ở BCTC hợp nhất.

**QUY TẮC BẮT BUỘC: mọi marker/finder phải nhận CẢ tên cũ LẪN tên mới cùng lúc.
KHÔNG được phát hiện "báo cáo này theo thông tư nào" rồi phân nhánh.** Đo trên
2.011 file `data/ocr-markdown`: 827 báo cáo có CẢ "Chi phí lãi vay" lẫn "Chi phí
đi vay"; 686 có cả "Thặng dư vốn cổ phần" lẫn "Thặng dư vốn"; 551 có cả "Bảng
cân đối kế toán" lẫn "Báo cáo tình hình tài chính" (Masan dùng cả 2 trong cùng
bộ báo cáo); AGP ghi ngắn hạn tên cũ + dài hạn tên mới trong CÙNG 1 bảng; FRT
ghi tên cũ ở KQKD nhưng tên mới ở LCTT. Trộn tên là chuyện BÌNH THƯỜNG.

Ngoài ra doanh nghiệp còn viết sai/khác ban mẫu rất nhiều: dòng mã 27 có **172
cách viết khác nhau** trên corpus. Khi cần nới marker, luôn đo an toàn trước
bằng cách liệt kê KHÔNG GIỚI HẠN mọi nhãn chứa từ khoá đó trong corpus để chắc
không có dòng khác nghĩa bị khớp (xem
`scripts/_debug-tt99-safety-2026-12-07.ts`), và khoanh dòng gây lệch bằng
`scripts/_debug-tt99-culprit-2026-12-07.ts` (so khớp mức lệch với giá trị từng
dòng) thay vì đoán.

## Không dùng số thứ tự/mã số để phân loại dòng BCTC

Luôn phân loại dòng theo TÊN chỉ tiêu + quy tắc kế toán (Thông tư), không bao
giờ dùng STT/mã số/vị trí trong bảng để quyết định 1 dòng LÀ gì hay cấp mấy.
Xem `feedback_no_numbering_classification` trong bộ nhớ để biết chi tiết và
lý do.
