// Xuất danh sách camera kèm tuyến đường (≤ ROUTE_BUFFER_METERS) và phường/xã chứa camera.
// Chạy: node scripts/export_cameras.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import XLSX from "xlsx";

const ROUTE_BUFFER_METERS = 200;
const METERS_PER_DEGREE = 111320;

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = path.join(rootDirectory, "data");
const outputPath = path.join(rootDirectory, "scripts", "output", "danh_sach_camera.xlsx");

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, "utf-8"));
const baseName = (filePath) => path.basename(filePath, ".geojson").normalize("NFC");

const cameras = readJson(path.join(dataDirectory, "Camera", "cameras.geojson")).features;

const wards = [];
for (const teamFolder of fs.readdirSync(path.join(dataDirectory, "DiaBan")).sort()) {
  const teamDirectory = path.join(dataDirectory, "DiaBan", teamFolder);
  if (!fs.statSync(teamDirectory).isDirectory()) continue;
  for (const fileName of fs.readdirSync(teamDirectory).filter((name) => name.endsWith(".geojson"))) {
    for (const feature of readJson(path.join(teamDirectory, fileName)).features) {
      const geometry = feature.geometry;
      const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      const properties = feature.properties || {};
      wards.push({
        name: properties.ten_xa || baseName(fileName),
        kind: properties.loai || "",
        team: `Đội CSGT số ${teamFolder.replace(/\D/g, "")}`,
        polygons,
      });
    }
  }
}

const routeDirectory = path.join(dataDirectory, "TuyenDuong");
const routeSegments = [];
for (const fileName of fs.readdirSync(routeDirectory).filter((name) => name.endsWith(".geojson"))) {
  const routeName = baseName(fileName);
  for (const feature of readJson(path.join(routeDirectory, fileName)).features) {
    const geometry = feature.geometry;
    if (!geometry) continue;
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.type === "MultiLineString" ? geometry.coordinates : [];
    for (const line of lines) {
      for (let index = 1; index < line.length; index++) {
        routeSegments.push({ routeName, start: line[index - 1], end: line[index] });
      }
    }
  }
}

const isPointInRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const findWard = (point) =>
  wards.find((ward) =>
    ward.polygons.some(([outerRing, ...holes]) => isPointInRing(point, outerRing) && !holes.some((hole) => isPointInRing(point, hole)))
  );

const distanceToSegmentMeters = ([x, y], [x1, y1], [x2, y2]) => {
  const scaleX = Math.cos((y * Math.PI) / 180) * METERS_PER_DEGREE;
  const ax = (x1 - x) * scaleX;
  const ay = (y1 - y) * METERS_PER_DEGREE;
  const bx = (x2 - x) * scaleX;
  const by = (y2 - y) * METERS_PER_DEGREE;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared));
  return Math.hypot(ax + t * dx, ay + t * dy);
};

const findNearbyRoutes = (point) => {
  const distanceByRoute = {};
  for (const segment of routeSegments) {
    const distance = distanceToSegmentMeters(point, segment.start, segment.end);
    if (distance > ROUTE_BUFFER_METERS) continue;
    if (distanceByRoute[segment.routeName] === undefined || distance < distanceByRoute[segment.routeName]) {
      distanceByRoute[segment.routeName] = distance;
    }
  }
  return Object.entries(distanceByRoute)
    .map(([routeName, distance]) => ({ routeName, distance }))
    .sort((first, second) => first.distance - second.distance);
};

const extractLocation = (description) => (description || "").match(/Vị trí:\s*([^;]*)/)?.[1]?.trim() || "";

const rows = cameras.map((camera, index) => {
  const properties = camera.properties || {};
  const point = camera.geometry?.coordinates;
  const hasPoint = Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]);
  const ward = hasPoint ? findWard(point) : undefined;
  const nearbyRoutes = hasPoint ? findNearbyRoutes(point) : [];

  return {
    "STT": index + 1,
    "Tên camera": properties.name || "",
    "Loại": properties.type || "",
    "Vị trí": extractLocation(properties.description),
    "Vĩ độ": hasPoint ? point[1] : "",
    "Kinh độ": hasPoint ? point[0] : "",
    "Phường/xã": ward ? `${ward.kind} ${ward.name}`.trim() : hasPoint ? "Ngoài địa bàn" : "Thiếu toạ độ",
    "Đội CSGT phụ trách": ward?.team || "",
    "Tuyến đường": nearbyRoutes[0]?.routeName || "",
    "Khoảng cách tới tuyến (m)": nearbyRoutes[0] ? Math.round(nearbyRoutes[0].distance) : "",
    [`Các tuyến trong ${ROUTE_BUFFER_METERS}m`]: nearbyRoutes.map((route) => route.routeName).join(", "),
    "Hướng camera": properties.direction || "",
    "Cáp quang/ mạng": properties.network || "",
    "Điện/ Tủ điện": properties.power || "",
    "Hệ thống cũ": properties.oldSystem || "",
    "Ghi chú": properties.note || "",
  };
});

const countBy = (key, label) => {
  const counts = {};
  for (const row of rows) {
    const value = row[key] || "(Không thuộc tuyến nào)";
    counts[value] = (counts[value] || 0) + 1;
  }
  return Object.entries(counts)
    .sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0], "vi"))
    .map(([value, count]) => ({ [label]: value, "Số camera": count }));
};

const workbook = XLSX.utils.book_new();
const listSheet = XLSX.utils.json_to_sheet(rows);
listSheet["!cols"] = [6, 22, 10, 40, 11, 11, 24, 18, 14, 12, 20, 30, 24, 24, 14, 40].map((width) => ({ wch: width }));
listSheet["!autofilter"] = { ref: listSheet["!ref"] };
XLSX.utils.book_append_sheet(workbook, listSheet, "Danh sách camera");

const routeSheet = XLSX.utils.json_to_sheet(countBy("Tuyến đường", "Tuyến đường"));
routeSheet["!cols"] = [{ wch: 26 }, { wch: 12 }];
XLSX.utils.book_append_sheet(workbook, routeSheet, "Theo tuyến đường");

const wardSheet = XLSX.utils.json_to_sheet(countBy("Phường/xã", "Phường/xã"));
wardSheet["!cols"] = [{ wch: 26 }, { wch: 12 }];
XLSX.utils.book_append_sheet(workbook, wardSheet, "Theo phường-xã");

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
XLSX.writeFile(workbook, outputPath);

const withRoute = rows.filter((row) => row["Tuyến đường"]).length;
const outside = rows.filter((row) => row["Phường/xã"] === "Ngoài địa bàn" || row["Phường/xã"] === "Thiếu toạ độ").length;
console.log(`Camera: ${rows.length} | Có tuyến đường: ${withRoute} | Không xác định phường/xã: ${outside}`);
console.log(`Đã lưu: ${outputPath}`);
