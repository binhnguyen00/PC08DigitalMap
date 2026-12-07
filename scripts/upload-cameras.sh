#!/usr/bin/env bash
# Chỉ upload data/Camera/cameras.geojson lên R2 bucket pc08-digital-data (ghi đè bản online).
# Trước khi ghi đè, tải bản đang có trên R2 về data/Camera/cameras.r2-backup.geojson.
# Yêu cầu: đã `npx wrangler login`, hoặc đặt CLOUDFLARE_API_TOKEN (quyền R2 Edit).
set -euo pipefail

BUCKET="pc08-digital-data"
KEY="Camera/cameras.geojson"
cd "$(dirname "$0")/.."

echo "→ Backup bản R2 hiện tại"
npx --yes wrangler r2 object get "$BUCKET/$KEY" --file "data/Camera/cameras.r2-backup.geojson" --remote </dev/null

echo "→ Upload $KEY"
npx --yes wrangler r2 object put "$BUCKET/$KEY" --file "data/$KEY" \
  --content-type "application/json; charset=utf-8" --remote </dev/null
echo "✓ Xong. Backup: data/Camera/cameras.r2-backup.geojson"
