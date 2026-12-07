import json
import os
import re
import sys
import openpyxl

"""
Merge a new camera survey xlsx (batch 3) into data/Camera/cameras.xlsx + cameras.geojson.
Existing cameras are kept (batch "Đợt 2" unless already tagged). New cameras whose coordinates
already exist are updated in place and tagged "Đợt 3"; the rest are appended.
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
features = collection["features"]
for feature in features:
  feature["properties"].setdefault("batch", "Đợt 2")
by_coordinates = {}
for feature in features:
  by_coordinates.setdefault(tuple(round(value, 6) for value in feature["geometry"]["coordinates"]), []).append(feature)
next_identifier = max(feature["properties"]["id"] for feature in features) + 1

book = openpyxl.load_workbook(xlsx_path)
sheet = book.active
batch_column = 12
sheet.cell(row=1, column=batch_column, value="Đợt")
row_by_coordinates = {}
for row_index in range(2, sheet.max_row + 1):
  match = re.fullmatch(coordinate_pattern, clean(sheet.cell(row=row_index, column=4).value))
  if match:
    row_by_coordinates.setdefault((round(float(match.group(2)), 6), round(float(match.group(1)), 6)), []).append(row_index)

updated = 0
tagged_rows = set()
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
  key = (round(longitude, 6), round(latitude, 6))
  candidates = by_coordinates.get(key, [])
  feature = next((candidate for candidate in candidates if candidate["properties"]["batch"] != batch_name), None)
  if feature:
    identifier = feature["properties"]["id"]
    feature["properties"].update({
      "name": location, "direction": direction, "type": camera_type, "network": network,
      "power": power, "note": note, "description": description, "batch": batch_name,
    })
    updated += 1
  else:
    identifier = next_identifier
    next_identifier += 1
    feature = {
      "type": "Feature",
      "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
      "properties": {
        "id": identifier, "name": location, "direction": direction, "oldSystem": "", "batch": batch_name,
        "type": camera_type, "network": network, "power": power, "note": note, "description": description,
      },
    }
    features.append(feature)
    by_coordinates.setdefault(key, []).append(feature)
    appended += 1
  row_index = next((candidate for candidate in row_by_coordinates.get(key, []) if candidate not in tagged_rows), None)
  if row_index:
    for column, value in ((2, unit), (3, location), (5, direction), (7, camera_type), (8, network), (9, power), (10, note), (11, description)):
      sheet.cell(row=row_index, column=column, value=value)
  else:
    sheet.append([identifier, unit, location, coordinate_text, direction, "", camera_type, network, power, note, description])
    row_index = sheet.max_row
  tagged_rows.add(row_index)
  sheet.cell(row=row_index, column=batch_column, value=batch_name)

for row_index in range(2, sheet.max_row + 1):
  if not sheet.cell(row=row_index, column=batch_column).value:
    sheet.cell(row=row_index, column=batch_column, value="Đợt 2")

book.save(xlsx_path)
with open(geojson_path, "w", encoding="utf-8") as file:
  json.dump(collection, file, ensure_ascii=False, indent=2)

print(f"Total {len(features)} cameras. Updated {updated}, appended {appended}. Skipped {len(skipped)} without valid coordinates: {skipped}")
