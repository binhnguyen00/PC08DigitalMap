import json
import os
import re
import sys
import openpyxl

"""
Thay toàn bộ camera "Đợt 3" bằng danh sách Phương án 2 (sheet "Chi tiet vi tri").
Camera Đợt 2 giữ nguyên. Chạy lại nhiều lần vẫn an toàn.
Usage: python scripts/import_pa2_dot3.py [đường_dẫn_xlsx_PA2]
"""

BATCH_NAME = "Đợt 3"
SHEET_NAME = "Chi tiet vi tri"

script_dir = os.path.dirname(os.path.abspath(__file__))
data_dir = os.path.join(script_dir, "..", "data", "Camera")
geojson_path = os.path.join(data_dir, "cameras.geojson")
xlsx_path = os.path.join(data_dir, "cameras.xlsx")
source_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(script_dir, "data", "cameras_pa2.xlsx")


def clean(value):
  return "" if value is None else str(value).strip()


with open(geojson_path, "r", encoding="utf-8") as file:
  collection = json.load(file)
for feature in collection["features"]:
  feature["properties"].setdefault("batch", "Đợt 2")
collection["features"] = [feature for feature in collection["features"] if feature["properties"]["batch"] != BATCH_NAME]
features = collection["features"]
next_identifier = max(feature["properties"]["id"] for feature in features) + 1

book = openpyxl.load_workbook(xlsx_path)
sheet = book.active
batch_column = 12
for row_index in range(sheet.max_row, 1, -1):
  if sheet.cell(row=row_index, column=batch_column).value == BATCH_NAME:
    sheet.delete_rows(row_index)

appended = 0
skipped = []
source_rows = list(openpyxl.load_workbook(source_path, data_only=True)[SHEET_NAME].iter_rows(min_row=2, values_only=True))
for row in source_rows:
  if row[0] is None:
    continue
  number, group, camera_type, survey_type, shared_pole, name, coordinates_text, direction, ward, admin_level, note = [clean(value) for value in row[:11]]
  numbers = re.findall(r"-?\d+\.\d+", coordinates_text)
  if len(numbers) < 2:
    skipped.append(number)
    continue
  latitude, longitude = float(numbers[0]), float(numbers[1])
  approximate = "gần đúng" in coordinates_text
  coordinate_text = f"{latitude}, {longitude}"
  description = f"Vị trí: {name}, {ward}; Toạ độ: {coordinate_text}; Hướng: {direction}; Ghi chú: {note}"
  features.append({
    "type": "Feature",
    "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
    "properties": {
      "id": next_identifier,
      "name": name,
      "direction": direction,
      "batch": BATCH_NAME,
      "type": camera_type,
      "group": group,
      "ward": ward,
      "adminLevel": admin_level,
      "sharedPole": shared_pole,
      "surveyType": survey_type,
      "approximate": approximate,
      "note": note,
      "description": description,
    },
  })
  sheet.append([next_identifier, ward, name, coordinate_text, direction, "", camera_type, "", "", note, description, BATCH_NAME])
  next_identifier += 1
  appended += 1

book.save(xlsx_path)
with open(geojson_path, "w", encoding="utf-8") as file:
  json.dump(collection, file, ensure_ascii=False, indent=2)

print(f"Tổng {len(features)} camera. Đã thêm {appended} camera {BATCH_NAME} (PA2). Bỏ qua {len(skipped)} dòng thiếu toạ độ: {skipped}")
