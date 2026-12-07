import json
import os
import re
import sys
import openpyxl

"""
Add a new camera survey xlsx as a separate batch to data/Camera/cameras.xlsx + cameras.geojson.
Existing cameras are kept untouched (batch "Đợt 2" unless already tagged).
Cameras already tagged with the same batch name are replaced, so re-running is safe.
Usage: python import_cameras.py <path-to-new-xlsx> [batch-name]
"""

script_dir = os.path.dirname(os.path.abspath(__file__))
data_dir = os.path.join(script_dir, "..", "data", "Camera")
geojson_path = os.path.join(data_dir, "cameras.geojson")
xlsx_path = os.path.join(data_dir, "cameras.xlsx")
batch_name = sys.argv[2] if len(sys.argv) > 2 else "Đợt 3"
coordinate_pattern = r"(\d+(?:\.\d+)?)\s*(?:°\s*N)?\s*,\s*(\d+(?:\.\d+)?)\s*(?:°\s*E)?"

def clean(value):
  return "" if value is None else str(value).strip()

with open(geojson_path, "r", encoding="utf-8") as file:
  collection = json.load(file)
for feature in collection["features"]:
  feature["properties"].setdefault("batch", "Đợt 2")
collection["features"] = [feature for feature in collection["features"] if feature["properties"]["batch"] != batch_name]
features = collection["features"]
next_identifier = max(feature["properties"]["id"] for feature in features) + 1

book = openpyxl.load_workbook(xlsx_path)
sheet = book.active
batch_column = 12
sheet.cell(row=1, column=batch_column, value="Đợt")
for row_index in range(sheet.max_row, 1, -1):
  if sheet.cell(row=row_index, column=batch_column).value == batch_name:
    sheet.delete_rows(row_index)
for row_index in range(2, sheet.max_row + 1):
  if not sheet.cell(row=row_index, column=batch_column).value:
    sheet.cell(row=row_index, column=batch_column, value="Đợt 2")

appended = 0
skipped = []
source = openpyxl.load_workbook(sys.argv[1], data_only=True).active
for row in source.iter_rows(min_row=2, values_only=True):
  number, group, ward, unit, location, coordinates, direction, camera_type, network, power, note = [clean(value) for value in row[:11]]
  match = re.fullmatch(coordinate_pattern, coordinates)
  if not match:
    skipped.append((number, location))
    continue
  latitude, longitude = float(match.group(1)), float(match.group(2))
  coordinate_text = f"{latitude}, {longitude}"
  description = f"Vị trí: {location}, {ward}; Toạ độ: {coordinate_text}; Hướng: {direction}; Cáp quang: {network}; Điện: {power}; Ghi chú: {note}"
  features.append({
    "type": "Feature",
    "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
    "properties": {
      "id": next_identifier, "name": location, "direction": direction, "oldSystem": "", "batch": batch_name,
      "type": camera_type, "network": network, "power": power, "note": note, "description": description,
    },
  })
  sheet.append([next_identifier, unit, location, coordinate_text, direction, "", camera_type, network, power, note, description, batch_name])
  next_identifier += 1
  appended += 1

book.save(xlsx_path)
with open(geojson_path, "w", encoding="utf-8") as file:
  json.dump(collection, file, ensure_ascii=False, indent=2)

print(f"Total {len(features)} cameras. Appended {appended} as {batch_name}. Skipped {len(skipped)} without valid coordinates: {skipped}")
