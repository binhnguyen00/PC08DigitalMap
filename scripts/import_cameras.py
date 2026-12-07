import json
import os
import re
import sys
import openpyxl

"""
Import new camera survey xlsx -> data/cameras.xlsx + data/cameras.geojson
Usage: python import_cameras.py <path-to-new-xlsx>
"""

script_dir = os.path.dirname(os.path.abspath(__file__))
data_dir = os.path.join(script_dir, "..", "data", "Camera")
source = openpyxl.load_workbook(sys.argv[1], data_only=True).active

output_book = openpyxl.Workbook()
output_sheet = output_book.active
output_sheet.title = "Sheet1"
output_sheet.append(["STT", "Trụ Sở", "Điểm lắp đặt", "Toạ độ", "Hướng", "Đợt", "Loại", "Cáp quang/ Mạng", "Điện/ Tủ điện", "Ghi chú", "Mô tả"])

features = []
skipped = []

def clean(value):
  return "" if value is None else str(value).strip()

for row in source.iter_rows(min_row=2, values_only=True):
  number, batch, ward, unit, location, coordinates, direction, camera_type, network, power, note = [clean(value) for value in row[:11]]
  match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?:°\s*N)?\s*,\s*(\d+(?:\.\d+)?)\s*(?:°\s*E)?", coordinates)
  if not match:
    skipped.append((number, location))
    continue
  latitude, longitude = float(match.group(1)), float(match.group(2))
  coordinate_text = f"{latitude}, {longitude}"
  description = f"Vị trí: {location}, {ward}; Toạ độ: {coordinate_text}; Hướng: {direction}; Cáp quang: {network}; Điện: {power}; Ghi chú: {note}"
  identifier = len(features) + 1
  output_sheet.append([identifier, unit, location, coordinate_text, direction, batch, camera_type, network, power, note, description])
  features.append({
    "type": "Feature",
    "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
    "properties": {
      "id": identifier,
      "name": location,
      "direction": direction,
      "oldSystem": "",
      "batch": batch,
      "type": camera_type,
      "network": network,
      "power": power,
      "note": note,
      "description": description,
    },
  })

output_book.save(os.path.join(data_dir, "cameras.xlsx"))
with open(os.path.join(data_dir, "cameras.geojson"), "w", encoding="utf-8") as file:
  json.dump({"type": "FeatureCollection", "features": features}, file, ensure_ascii=False, indent=2)

print(f"Imported {len(features)} cameras. Skipped {len(skipped)} without valid coordinates: {skipped}")
