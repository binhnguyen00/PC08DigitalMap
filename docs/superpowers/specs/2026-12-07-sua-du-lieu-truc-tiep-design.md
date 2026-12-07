# Thiết kế: Sửa và xoá camera trên giao diện

Trạng thái: đã duyệt 2026-12-07

## Mục đích

Người dùng yêu cầu: sửa dữ liệu ngay trên giao diện (hiện chỉ xem được), theo phương án ghi thẳng vào R2.
Các mục ghi "(đề xuất)" là lựa chọn của người thiết kế, chưa được xác nhận.

## Phạm vi

Người dùng đã chốt:
- Chỉ trang Bản đồ Camera được chỉnh sửa.
- Chỉ sửa **tên** và **toạ độ** của camera có sẵn.
- Xoá được camera, phải xác minh trước khi xoá.
- Bấm vào camera: bản đồ zoom gần lại, sidebar trượt vào từ bên phải, hiện đầy đủ thông tin.
- Không có thao tác kéo thả.

Không làm: thêm camera; sửa trường khác; sửa dữ liệu ở trang khác; phân quyền theo đội; màn hình khôi phục bản cũ.

Không được xảy ra: người chưa đăng nhập ghi được dữ liệu; hai người sửa làm mất dữ liệu của nhau; script upload ghi đè chỉnh sửa online.

## Phương án

- **A. Ghi thẳng R2 (đã chọn):** ít thay đổi, giữ cách đọc hiện tại; đổi lại mỗi lần lưu ghi cả file.
- B. D1: hợp nhiều người sửa; phải chuyển dữ liệu và viết lại phần đọc.
- C. Sửa trên máy nội bộ: nhanh, nhưng chỉ người có source code dùng được.

## Giao diện

- Bấm một camera (trên bản đồ hoặc trong kết quả tìm kiếm): bản đồ bay tới và zoom mức 16 (tối đa của trang), sidebar thay popup hiện tại. Trụ sở vẫn dùng popup.
- Sidebar rộng 380px, không che mờ bản đồ, hoạt động cả khi toàn màn hình; màn hình nhỏ thì chiếm gần hết chiều ngang. Camera nằm giữa phần bản đồ còn thấy; chú giải và nút điều khiển không bị che.
- Nội dung: ô Tên, Vĩ độ, Kinh độ sửa được; loại, hướng, HT. 33 camera cũ, mạng, điện/tủ, ghi chú, mô tả chỉ xem; link Google Maps.
- Cuối sidebar: Xoá bên trái; Huỷ, Lưu bên phải (chỉ bật khi có thay đổi). Chưa đăng nhập: mọi ô chỉ xem, thay bằng nút "Đăng nhập để chỉnh sửa".
- Xoá: hộp xác nhận ghi tên, ID, hướng của camera; nút mặc định là Huỷ (đề xuất).
- Đang có thay đổi chưa lưu mà đóng sidebar hoặc chọn camera khác: hỏi trước khi bỏ (đề xuất).
- Tên bắt buộc; vĩ độ từ -90 đến 90, kinh độ từ -180 đến 180. Lưu lỗi thì giữ nguyên nội dung đang nhập.
- Lưu xong: điểm chuyển tới toạ độ mới. Xoá xong: điểm biến mất, sidebar đóng.

## Lưu dữ liệu

`PUT /api/data/<key>`, chỉ nhận `Camera/cameras.geojson`.

1. Client tải bản mới nhất kèm ETag, sửa hoặc xoá một camera, gửi cả file kèm `If-Match`.
2. Worker kiểm tra đăng nhập, key, dung lượng (tối đa 10 MB); thiếu `If-Match` trả 428.
3. Worker sao bản hiện tại sang `_history/<key>/<thời gian>__<ETag>.geojson`, kèm email người sửa trong metadata. Sao lưu lỗi thì dừng.
4. Worker ghi bằng `put` có điều kiện `onlyIf.etagMatches`; lệch thì trả 412.
5. Gặp 412, client tải lại. Camera đang sửa chưa bị ai đổi: áp lại và thử tiếp, tối đa 3 lần. Đã bị đổi hoặc xoá: báo người dùng, không ghi đè.

Client ghép file thay vì Worker để Worker không phải parse JSON 3,3 MB, tránh giới hạn CPU của gói miễn phí.
Chuẩn hoá ETag (bỏ tiền tố `W/`) trước khi so sánh.
`/data/_history/*` luôn trả 404. File camera không dùng cache edge và trả `no-cache`, để lưu xong thấy ngay.

## Đăng nhập

- Cloudflare Access bảo vệ `/api/*`; trang xem giữ nguyên quyền truy cập hiện tại.
- `/api/login` sau khi qua Access chuyển về trang trước (chỉ đường dẫn nội bộ). `/api/me` trả email.
- Worker tự xác minh JWT của Access (chữ ký, audience, issuer, hạn). Thiếu cấu hình thì từ chối mọi lệnh ghi.
- `PUT` kiểm tra `Origin` cùng trang.
- Dev: plugin Vite có API tương đương, ghi vào `data/` local, không cần đăng nhập.

## Dữ liệu

- `cameras.geojson` có 4283 điểm nhưng chỉ 4279 ID khác nhau. Cấp ID mới cho các điểm trùng trước khi bật tính năng.
- Khi đổi toạ độ: cập nhật đoạn "Toạ độ: ..." trong `description` nếu có, để sidebar không hiện toạ độ cũ (đề xuất).
- Camera đã xoá chỉ lấy lại được thủ công từ bản `_history`.
- File tải "DS. camera.xlsx" là file tĩnh, không tự cập nhật.
- `upload-data.sh` mặc định bỏ qua `Camera/cameras.geojson`; cần cờ `--overwrite-cameras` mới ghi. Thêm script tải file này từ R2 về máy.

## Kiểm thử

Vitest: chưa đăng nhập, JWT sai, key ngoài danh sách, thiếu/lệch ETag, sao lưu lỗi, chặn `_history`; áp thay đổi, hai người sửa khác camera, hai người sửa cùng camera. Kiểm tra tay trên trang Camera.

## Người triển khai tự quyết

Cách chia module, câu chữ thông báo, bố cục chi tiết của form.
