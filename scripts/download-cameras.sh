#!/usr/bin/env bash
# Tải Camera/cameras.geojson đang dùng trên R2 về data/ local.
set -euo pipefail

cd "$(dirname "$0")/.."
TEMP_FILE="$(mktemp)"
trap 'rm -f "$TEMP_FILE"' EXIT

npx --yes wrangler r2 object get "pc08-digital-data/Camera/cameras.geojson" --file "$TEMP_FILE" --remote
node -e 'const data = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); if (!Array.isArray(data.features)) throw new Error("Không phải GeoJSON");' "$TEMP_FILE"
cp "$TEMP_FILE" data/Camera/cameras.geojson
echo "✓ Đã tải data/Camera/cameras.geojson"
