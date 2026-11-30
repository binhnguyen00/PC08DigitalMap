#!/usr/bin/env bash
# Upload toàn bộ file .json/.geojson trong data/ (bỏ qua thư mục bak/) lên R2 bucket pc08-digital-data.
# Yêu cầu: đã `npx wrangler login`, hoặc đặt CLOUDFLARE_API_TOKEN (quyền R2 Edit).
set -euo pipefail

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
  echo "→ $key"
  npx --yes wrangler r2 object put "$BUCKET/$key" --file "$f" \
    --content-type "application/json; charset=utf-8" --remote </dev/null
  count=$((count + 1))
done < <(find data -type d -name bak -prune -o -type f \( -name "*.geojson" -o -name "*.json" \) -print0)

echo "✓ Đã upload $count file."
