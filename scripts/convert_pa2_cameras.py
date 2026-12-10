import os
import re
import sys
import json
import openpyxl

"""
Chuyển sheet "Chi tiet vi tri" của file PA2 sang data/cameras.geojson.
Usage: python scripts/convert_pa2_cameras.py [đường_dẫn_xlsx]
"""

SHEET_NAME = "Chi tiet vi tri"


def main():
  script_dir = os.path.dirname(os.path.abspath(__file__))
  root_dir = os.path.dirname(script_dir)
  excel_path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(root_dir, "data", "cameras_pa2.xlsx")
  output_path = os.path.join(root_dir, "data", "cameras.geojson")

  workbook = openpyxl.load_workbook(excel_path, data_only=True)
  rows = list(workbook[SHEET_NAME].iter_rows(values_only=True))

  features = []
  skipped = []
  for row in rows[1:]:
    if row[0] is None:
      continue
    stt, group, camera_type, survey_type, shared_pole, name, coordinates_text, direction, ward, admin_level, note = row[:11]
    numbers = re.findall(r"-?\d+\.\d+", str(coordinates_text or ""))
    if len(numbers) < 2:
      skipped.append(stt)
      continue
    latitude, longitude = float(numbers[0]), float(numbers[1])
    approximate = "gần đúng" in str(coordinates_text)

    description_parts = [
      f"Nhóm vị trí: {group}" if group else None,
      f"Loại theo khảo sát: {survey_type}" if survey_type else None,
      f"Mã cột dùng chung: {shared_pole}" if shared_pole else None,
      f"Xã, phường: {ward}" if ward else None,
      f"Loại ĐVHC: {admin_level}" if admin_level else None,
      f"Toạ độ: {coordinates_text}",
    ]

    features.append({
      "type": "Feature",
      "geometry": {"type": "Point", "coordinates": [longitude, latitude]},
      "properties": {
        "id": int(stt),
        "name": str(name or "").strip(),
        "type": str(camera_type or "").strip(),
        "group": group or "",
        "surveyType": survey_type or "",
        "sharedPole": shared_pole or "",
        "direction": direction or "",
        "ward": ward or "",
        "adminLevel": admin_level or "",
        "note": note or "",
        "approximate": approximate,
        "description": "; ".join(part for part in description_parts if part),
      },
    })

  with open(output_path, "w", encoding="utf-8") as file:
    json.dump({"type": "FeatureCollection", "features": features}, file, ensure_ascii=False, indent=2)

  print(f"Đã ghi {len(features)} camera vào {output_path}")
  if skipped:
    print(f"Bỏ qua (không có toạ độ): STT {skipped}")


if __name__ == "__main__":
  main()
