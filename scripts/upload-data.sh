#!/usr/bin/env bash
# Upload toàn bộ file .json/.geojson trong data/ (bỏ qua thư mục bak/) và file DS. camera.xlsx lên R2 bucket pc08-digital-data.
# Yêu cầu: đã `npx wrangler login`, hoặc đặt CLOUDFLARE_API_TOKEN (quyền R2 Edit).
# Bỏ qua Camera/cameras.geojson vì file này được sửa online. Muốn ghi đè: thêm --overwrite-cameras.
set -euo pipefail

OVERWRITE_CAMERAS=false
[[ "${1:-}" == "--overwrite-cameras" ]] && OVERWRITE_CAMERAS=true

BUCKET="pc08-digital-data"
PROJECT_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PROJECT_ROOT"

if ! npx --yes wrangler whoami 2>/dev/null | grep -qi "associated with the email\|account id"; then
  echo "✘ Chưa đăng nhập Cloudflare. Chạy: npx wrangler login  (hoặc export CLOUDFLARE_API_TOKEN=...)" >&2
  exit 1
fi

count=0
while IFS= read -r -d '' f; do
  key="${f#data/}"
  if [[ "$key" == "Camera/cameras.geojson" && "$OVERWRITE_CAMERAS" == false ]]; then
    echo "⏭ Bỏ qua $key (sửa online)"
    continue
  fi
  echo "→ $key"
  npx --yes wrangler r2 object put "$BUCKET/$key" --file "$f" \
    --content-type "application/json; charset=utf-8" --remote </dev/null
  count=$((count + 1))
done < <(find data -type d -name bak -prune -o -type f \( -name "*.geojson" -o -name "*.json" \) -print0)

# File danh sách camera khảo sát đợt 2: người dùng tải nguyên bản từ trang Camera.
CAMERA_DOT2_FILE="data/Camera/DS. camera.xlsx"
echo "→ ${CAMERA_DOT2_FILE#data/}"
npx --yes wrangler r2 object put "$BUCKET/${CAMERA_DOT2_FILE#data/}" --file "$CAMERA_DOT2_FILE" \
  --content-type "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" --remote </dev/null
count=$((count + 1))

echo "✓ Đã upload $count file."
