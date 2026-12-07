# Sửa và xoá camera: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người đã đăng nhập sửa được tên, toạ độ và xoá được camera trong sidebar phải của trang Camera.

**Architecture:** Client tải `cameras.geojson` kèm ETag, sửa hoặc xoá một camera rồi `PUT` cả file với `If-Match`. Worker xác minh Cloudflare Access, sao lưu bản cũ và ghi R2 có điều kiện. Dev dùng plugin Vite ghi vào `data/`.

**Tech Stack:** React 19, Ant Design 6, Vite 5, Vitest 2, Cloudflare Worker + R2 + Access, `jose` (mới, xác minh JWT).

**Spec:** [2026-12-07-sua-du-lieu-truc-tiep-design.md](../specs/2026-12-07-sua-du-lieu-truc-tiep-design.md)

## Global Constraints

- Chỉ sửa tên, toạ độ và xoá camera có sẵn; không kéo thả, không thêm. Ngoại lệ: đoạn toạ độ trong `description` đổi theo.
- Chỉ ghi key `Camera/cameras.geojson`; tối đa 10 MB; thử lại tối đa 3 lần khi gặp 412.
- Theo `.agents/CLAUDE.md`: pnpm, Tailwind, `React.use<Hook>`, alias `@/`, `cn()`, tên biến đầy đủ, hạn chế comment.
- Giữ định dạng file: `JSON.stringify(collection, null, 2)`.
- Commit trên nhánh `haiphong`. Không push, deploy hay ghi R2 production khi chưa được người dùng đồng ý.

## Review Focus

1. Toạ độ từ sự kiện click MapLibre có thể bị làm tròn: giá trị gốc (sửa và xoá) phải lấy từ `data` theo ID, nếu không sẽ báo xung đột giả (Task 4).
2. Phiên hết hạn khi đang nhập: giữ form, mời đăng nhập ở tab mới (Task 2, 4). Nhiều camera trùng toạ độ (4283 điểm, 3999 vị trí): hộp xoá phải ghi tên, ID, hướng (Task 4).
3. Chỉ đổi tên: không được đụng toạ độ hay `description` (Task 2).
4. ETag bị Cloudflare đổi thành `W/"..."`: vẫn lưu được (Task 1).
5. `returnTo` trỏ ra ngoài, như `//evil.com` hay `/\evil.com`: về `/cameras` (Task 1).

## File Structure

| File | Trách nhiệm |
|---|---|
| `worker/access.ts` (mới) | Xác minh JWT, trả email |
| `worker/api.ts` (mới) | `/api/me`, `/api/login`, `PUT /api/data/*` |
| `worker/index.ts` | Định tuyến, đọc `/data/*` |
| `src/libs/cameraEdit.ts` (mới) | Sửa, xoá, lưu, thử lại |
| `src/components/CameraDetailSidebar.tsx` (mới) | Sidebar thông tin, form, nút xoá |
| `src/pages/CameraPage.tsx` | Zoom, mở sidebar, cập nhật state |
| `vite.config.ts` | API dev |
| `scripts/upload-data.sh`, `scripts/download-cameras.sh` (mới) | Đồng bộ R2 |

Test đặt cạnh file nguồn: `*.test.ts`.

---

### Task 1: Worker ghi dữ liệu có xác thực

**Files:** Create `worker/access.ts`, `worker/api.ts`, `worker/api.test.ts`, `worker/access.test.ts`. Modify `worker/index.ts`, `wrangler.toml`, `package.json`.

**Interfaces, Produces:**
- `getEditorEmail(request: Request, env: Env, keys?: JWTVerifyGetKey): Promise<string | null>`
- `handleApi(request: Request, env: Env, getEmail?: typeof getEditorEmail): Promise<Response>`
- `normalizeEtag(value: string): string` bỏ `W/` và dấu ngoặc kép.
- `Env` thêm `ACCESS_TEAM_DOMAIN?: string`, `ACCESS_AUD?: string`.
- HTTP: `GET /api/me` → 200 `{ email }` hoặc 401. `GET /api/login?returnTo=` → 302. `PUT /api/data/Camera/cameras.geojson` → 200 `{ etag }`, hoặc 401/403/404/412/413/428/500.

- [ ] **Step 1:** `pnpm add jose`. Viết test trong `worker/api.test.ts` với R2 giả lưu trong `Map` (có `get`, `put`; `put` trả `null` khi `onlyIf.etagMatches` lệch):

| Test | Kết quả |
|---|---|
| PUT, email null | 401, không gọi `put` |
| PUT, `Origin` thiếu hoặc khác origin của URL | 403 |
| PUT key `BenBai/benbai.geojson` | 404 |
| PUT thiếu `If-Match` | 428 |
| PUT body 10 MB + 1 byte | 413 |
| PUT `If-Match` lệch | 412, không có bản `_history` |
| Bản sao lưu `put` ném lỗi | 500, file camera giữ nguyên |
| File đổi sau khi sao lưu (`put` cuối trả null) | 412 |
| PUT đúng với `W/"e1"` khi ETag là `e1` | 200; có một bản `_history/Camera/cameras.geojson/` chứa nội dung cũ, `customMetadata.email` đúng |
| `returnTo` = `//evil.com`, `/\evil.com`, `https://evil.com` | `Location` là `/cameras` |
| `returnTo=/cameras` đã đăng nhập; chưa đăng nhập | 302 `/cameras`; 401 |
| `GET /data/_history/x.geojson` qua `worker/index.ts` | 404 |
| `GET /data/Camera/cameras.geojson` | `cache-control: no-cache`, không gọi `caches.default` |

- [ ] **Step 2:** Viết `worker/access.test.ts`, tạo khoá bằng `generateKeyPair("RS256")` và `createLocalJWKSet`: token đúng → email; sai chữ ký, sai audience, sai issuer, hết hạn, thiếu header, thiếu `ACCESS_AUD` hoặc `ACCESS_TEAM_DOMAIN` → `null`.
- [ ] **Step 3:** Chạy `pnpm test`. Mong đợi: FAIL vì chưa có module.
- [ ] **Step 4:** Viết `getEditorEmail`: header `Cf-Access-Jwt-Assertion`, `jwtVerify` với issuer `https://${ACCESS_TEAM_DOMAIN}`, audience `ACCESS_AUD`, `algorithms: ["RS256"]`, JWKS tại `<issuer>/cdn-cgi/access/certs`.
- [ ] **Step 5:** Viết `handleApi`. Thứ tự PUT: 401 → 403 → 404 → 428 → 413 → so ETag (412) → sao lưu → `put` có `onlyIf: { etagMatches }`. Không parse JSON. Key sao lưu: `_history/<key>/<ISO time>__<etag>.geojson`. Mọi phản hồi `/api` có `cache-control: no-store`.
- [ ] **Step 6:** Nối vào `worker/index.ts`: `/api/*` gọi `handleApi`; chặn key bắt đầu `_history/`; file camera bỏ qua cache edge. `wrangler.toml`: `run_worker_first = ["/data/*", "/api/*"]`.
- [ ] **Step 7:** `pnpm test` PASS; `pnpm dlx wrangler deploy --dry-run` build được (cần chạy `pnpm build` trước). Commit `feat: add authenticated camera write API`.

### Task 2: Logic lưu phía client

**Files:** Create `src/libs/cameraEdit.ts`, `src/libs/cameraEdit.test.ts`. Modify `vite.config.ts` nếu Vitest không nhận alias `@`.

**Interfaces, Consumes:** HTTP của Task 1; `DATA_BASE_URL` từ `@/libs/data`.

**Interfaces, Produces:**
```ts
export interface ICameraValues { name: string; longitude: number; latitude: number }
export type CameraCollection = GeoJSON.FeatureCollection<GeoJSON.Point, Record<string, any>>;
export class CameraConflictError extends Error {}
export class UnauthenticatedError extends Error {}
export function getCameraValues(collection: CameraCollection, id: number): ICameraValues | null;
export function applyCameraEdit(collection: CameraCollection, id: number, original: ICameraValues, next: ICameraValues): CameraCollection;
export function removeCamera(collection: CameraCollection, id: number, original: ICameraValues): CameraCollection;
export function saveCamera(id: number, original: ICameraValues, next: ICameraValues): Promise<CameraCollection>;
export function deleteCamera(id: number, original: ICameraValues): Promise<CameraCollection>;
export function getEditor(): Promise<string | null>;
export const LOGIN_URL = "/api/login?returnTo=/cameras";
```

- [ ] **Step 1:** Viết test (giả lập `fetch`):

| Test | Kết quả |
|---|---|
| Đổi tên và toạ độ | Chỉ camera đó đổi; tên được trim; collection đầu vào không bị sửa |
| Chỉ đổi tên | `geometry` và `description` giữ nguyên |
| `description` có `Toạ độ: 20.763557, 106.739679;` | Thay bằng vĩ độ, kinh độ mới, phần khác giữ nguyên |
| `description` có `Toạ độ lat: 20.739963; Toạ độ lon: 106.657281` | Thay cả hai số |
| `description` định dạng khác | Giữ nguyên |
| Camera trên server khác `original`, không tồn tại, hoặc có hai điểm trùng ID | `CameraConflictError`, không PUT |
| 412 rồi 200, camera khác bị sửa | Lưu được, giữ chỉnh sửa của người kia |
| 412 rồi bản mới có camera này bị đổi | `CameraConflictError` |
| `deleteCamera` thành công | Body PUT thiếu đúng camera đó, còn lại giữ nguyên |
| `deleteCamera` gặp 412, camera đó vừa bị sửa | `CameraConflictError`, không xoá |
| `deleteCamera` gặp 412, camera khác vừa bị sửa | Xoá được, giữ chỉnh sửa kia |
| 412 liên tục | Đúng 4 lần PUT (lần đầu và 3 lần thử lại) rồi `CameraConflictError` |
| PUT trả 401 hoặc `opaqueredirect` | `UnauthenticatedError` |
| PUT trả 500, hoặc GET không có ETag | `Error` thường |
| `getEditor` gặp 401 hoặc `opaqueredirect` | `null` |

- [ ] **Step 2:** `pnpm test src/libs/cameraEdit.test.ts`. Mong đợi: FAIL.
- [ ] **Step 3:** Viết module. GET dùng `cache: "no-store"`; gọi `/api` dùng `redirect: "manual"` vì Access chuyển hướng sang tên miền khác khi hết phiên. `saveCamera` và `deleteCamera` dùng chung vòng thử lại. So sánh với `original` chỉ xét tên và toạ độ.
- [ ] **Step 4:** Test PASS, `pnpm exec tsc --noEmit` sạch. Commit `feat: add camera edit client`.

### Task 3: API dev và dọn ID trùng

**Files:** Modify `vite.config.ts`, `data/Camera/cameras.geojson`.

**Interfaces, Produces:** Cùng HTTP với Task 1, không đăng nhập và không sao lưu; `/api/me` trả `{ email: "dev@local" }`.

- [ ] **Step 1:** Bốn ID trùng là 1194 đến 1197. Giữ ID ở bản ghi xuất hiện trước; các bản ghi sau (chỉ số mảng 1197, 1198, 1199, 1200) nhận ID 4280, 4281, 4282, 4283.
- [ ] **Step 2:** Kiểm tra: `node -e 'const f=JSON.parse(require("fs").readFileSync("data/Camera/cameras.geojson")).features;console.log(f.length,new Set(f.map(x=>x.properties.id)).size)'` in `4283 4283`; `git diff --stat` chỉ có 4 dòng đổi.
- [ ] **Step 3:** Trong `configureServer`, thêm ETag (SHA-1 nội dung) và `no-cache` cho file camera; thêm `/api/me`, `/api/login`, `PUT /api/data/Camera/cameras.geojson` (428, 412, 413 như Task 1).
- [ ] **Step 4:** Chạy `pnpm dev`, dùng `curl`: GET lấy ETag; PUT lại đúng nội dung → 200; PUT ETag sai → 412; PUT key khác → 404. `git diff` không đổi thêm. Commit `feat: support camera edits in dev and fix duplicate ids`.

### Task 4: Sidebar camera

**Files:** Create `src/components/CameraDetailSidebar.tsx`. Modify `src/components/index.ts`, `src/pages/CameraPage.tsx` (`handleCameraSelect` dòng 424, popup camera dòng 926-1019, chú giải), `src/components/map.tsx` nếu cần dời `MapControls`.

**Interfaces, Consumes:** `getCameraValues`, `saveCamera`, `deleteCamera`, `getEditor`, `LOGIN_URL`, hai lớp lỗi từ Task 2.

**Interfaces, Produces:**
```ts
CameraDetailSidebar({ camera, original, onDirtyChange, onClose, onSaved, onDeleted }: {
  camera: { properties: Record<string, any>; coordinates: [number, number] } | null; // null = đóng
  original: ICameraValues | null;
  onDirtyChange: (isDirty: boolean) => void;
  onClose: () => void;
  onSaved: (id: number, collection: CameraCollection) => void;
  onDeleted: (id: number, collection: CameraCollection) => void;
})
```

- [ ] **Step 1: Zoom.** `handleCameraSelect` gọi `flyTo({ center, zoom: 16, duration: 1000, padding: { right: 380 } })`; màn hình nhỏ dùng padding 0. Đóng sidebar thì trả padding về 0. Toạ độ và properties lấy từ `data` theo ID.
- [ ] **Step 2: Khung sidebar.** Ant `Drawer` `placement="right"`, rộng `Math.min(380, window.innerWidth - 48)`, `mask={false}`, `getContainer={false}`, đặt trong `Map` để còn thấy khi toàn màn hình. Giữ marker vàng, bỏ popup camera. Dời chú giải và `MapControls` sang trái 380px khi sidebar mở trên màn hình lớn. Sidebar không được lọt vào ảnh xuất bản đồ.
- [ ] **Step 3: Nội dung.** `Form` dọc 3 ô; `Descriptions` một cột cho các trường chỉ xem theo thứ tự trong spec, trống thì "-"; link Google Maps. Form đặt lại khi đổi `camera.properties.id`.
- [ ] **Step 4: Quyền.** `getEditor()` khi mở sidebar. `null`: khoá ô, hiện "Đăng nhập để chỉnh sửa" trỏ `LOGIN_URL`. Có email: hiện Xoá, Huỷ, Lưu.
- [ ] **Step 5: Lưu.** Ràng buộc theo spec, tên chỉ có khoảng trắng là lỗi. Huỷ, Lưu chỉ bật khi có thay đổi; khoá mọi nút khi đang gửi. `onSaved`: `setData(collection)`; nếu vẫn chọn camera đó thì cập nhật và `flyTo`; báo "Đã lưu camera".
- [ ] **Step 6: Xoá.** `modal.confirm` từ `App.useApp()`: tiêu đề "Xoá camera này?", nội dung gồm tên, ID, hướng và "Camera sẽ bị xoá khỏi bản đồ của mọi người dùng."; nút "Xoá" màu đỏ, "Huỷ", `autoFocusButton: "cancel"`, hiện trong phần tử toàn màn hình nếu có. `onDeleted`: `setData(collection)`, đóng sidebar, báo "Đã xoá camera".
- [ ] **Step 7: Chưa lưu.** Đóng sidebar hoặc chọn camera khác khi form đã đổi: hỏi "Bỏ các thay đổi chưa lưu?" ("Bỏ thay đổi" / "Tiếp tục sửa").
- [ ] **Step 8: Lỗi**, sidebar luôn giữ nội dung:
  - `CameraConflictError`: "Camera này vừa được người khác thay đổi. Hãy tải lại dữ liệu rồi thử lại."
  - `UnauthenticatedError`: "Phiên đăng nhập đã hết hạn." kèm link `LOGIN_URL` mở tab mới.
  - Lỗi khác: "Thao tác thất bại, vui lòng thử lại."
- [ ] **Step 9:** `pnpm exec tsc --noEmit`, `pnpm test`, `pnpm build` đều đạt.
- [ ] **Step 10:** Kiểm tra trên `pnpm dev`: bấm điểm (zoom, sidebar trượt, camera không bị che); chọn từ tìm kiếm; toàn màn hình; màn hình rộng 375px; xuất ảnh; lưu tên, toạ độ rồi tải lại trang; tên trống; vĩ độ 91; xoá rồi Huỷ; xoá thật (tổng số giảm 1); đóng khi chưa lưu; hai tab cùng sửa, và một tab sửa một tab xoá; mất mạng khi lưu. Hoàn tác dữ liệu thử, rồi commit `feat: add camera sidebar with edit and delete`.

### Task 5: Script đồng bộ R2

**Files:** Modify `scripts/upload-data.sh`. Create `scripts/download-cameras.sh`.

- [ ] **Step 1:** `upload-data.sh` bỏ qua `data/Camera/cameras.geojson` và in thông báo, trừ khi có `--overwrite-cameras`.
- [ ] **Step 2:** `download-cameras.sh`: `wrangler r2 object get pc08-digital-data/Camera/cameras.geojson --remote` vào file tạm, kiểm tra JSON hợp lệ rồi mới thay file local.
- [ ] **Step 3:** `bash -n` cả hai; đặt `npx` giả đầu `PATH`, chạy upload có và không có cờ, kiểm tra danh sách key. Commit `chore: protect online camera edits from bulk upload`.

### Task 6: Đưa lên production (cần người dùng)

- [ ] **Step 1 (người dùng):** Tạo ứng dụng Cloudflare Access (self-hosted) cho `<tên miền>/api/*`, policy Allow theo email được sửa; gửi team domain và AUD. Cần tên miền đặt được Access theo đường dẫn.
- [ ] **Step 2:** Điền `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` vào `[vars]` của `wrangler.toml`.
- [ ] **Step 3:** Chạy `download-cameras.sh`, so với bản trong git. Khác nhau thì dừng và hỏi người dùng; giống bản trước Task 3 thì dùng lại bản đã sửa ID.
- [ ] **Step 4 (xin đồng ý):** Đẩy file camera đã sửa ID lên R2, rồi `pnpm build` và deploy.
- [ ] **Step 5:** Kiểm tra: ẩn danh xem được bản đồ, `curl -X PUT` bị chặn; đăng nhập sửa một tên, tải lại thấy ngay, R2 có bản `_history`; sửa lại tên cũ. Không xoá thử trên production.
