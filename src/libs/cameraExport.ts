import { format } from "date-fns";
import type * as GeoJSON from "geojson";

import { AREA_TEAM_MAP, fetchObjectGroupGeoJson } from "@/libs/data";

const ROUTE_BUFFER_METERS = 200;
const METERS_PER_DEGREE = 111320;

type Position = [number, number];
type Ward = { name: string; kind: string; team: string; bbox: [number, number, number, number]; polygons: Position[][][] };
type RouteSegment = { routeName: string; start: Position; end: Position };

function isPointInRing([x, y]: Position, ring: Position[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToSegmentMeters([x, y]: Position, [x1, y1]: Position, [x2, y2]: Position) {
  const scaleX = Math.cos((y * Math.PI) / 180) * METERS_PER_DEGREE;
  const ax = (x1 - x) * scaleX;
  const ay = (y1 - y) * METERS_PER_DEGREE;
  const dx = (x2 - x) * scaleX - ax;
  const dy = (y2 - y) * METERS_PER_DEGREE - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared));
  return Math.hypot(ax + t * dx, ay + t * dy);
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Xuất danh sách camera kèm phường/xã chứa camera và tuyến đường trong bán kính ROUTE_BUFFER_METERS. */
export async function exportCamerasToExcel(cameras: GeoJSON.Feature[]) {
  const [XLSX, wardCollection, routeCollection] = await Promise.all([
    import("xlsx"),
    fetchObjectGroupGeoJson({ id: "dia-ban", label: "Địa bàn", folder: "DiaBan", geometry: "area", color: "" }),
    fetchObjectGroupGeoJson({ id: "tuyen-duong", label: "Tuyến đường", folder: "TuyenDuong", geometry: "line", color: "" }),
  ]);

  const wards: Ward[] = wardCollection.features.flatMap((feature) => {
    const geometry = feature.geometry;
    if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") return [];
    const polygons = (geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates) as Position[][][];
    const properties = feature.properties || {};
    const outerPoints = polygons.flatMap((polygon) => polygon[0]);
    const teamFolder = AREA_TEAM_MAP[properties.sourceFile] || "";
    return [
      {
        name: properties.ten_xa || properties.sourceFile,
        kind: properties.loai || "",
        team: teamFolder ? `Đội CSGT số ${teamFolder.replace(/\D/g, "")}` : "",
        bbox: [
          Math.min(...outerPoints.map((point) => point[0])),
          Math.min(...outerPoints.map((point) => point[1])),
          Math.max(...outerPoints.map((point) => point[0])),
          Math.max(...outerPoints.map((point) => point[1])),
        ],
        polygons,
      },
    ];
  });

  const routeSegments: RouteSegment[] = routeCollection.features.flatMap((feature) => {
    const geometry = feature.geometry;
    const lines = (
      geometry.type === "LineString" ? [geometry.coordinates] : geometry.type === "MultiLineString" ? geometry.coordinates : []
    ) as Position[][];
    const routeName = feature.properties?.sourceFile || "";
    return lines.flatMap((line) => line.slice(1).map((end, index) => ({ routeName, start: line[index], end })));
  });

  const rows = cameras.map((camera, index) => {
    const properties = camera.properties || {};
    const coordinates = camera.geometry?.type === "Point" ? camera.geometry.coordinates : undefined;
    const point = coordinates && Number.isFinite(coordinates[0]) && Number.isFinite(coordinates[1]) ? (coordinates as Position) : undefined;

    const ward = point
      ? wards.find(
          (wardItem) =>
            point[0] >= wardItem.bbox[0] &&
            point[0] <= wardItem.bbox[2] &&
            point[1] >= wardItem.bbox[1] &&
            point[1] <= wardItem.bbox[3] &&
            wardItem.polygons.some(
              ([outerRing, ...holes]) => isPointInRing(point, outerRing) && !holes.some((hole) => isPointInRing(point, hole))
            )
        )
      : undefined;

    const distanceByRoute: Record<string, number> = {};
    if (point) {
      for (const segment of routeSegments) {
        const distance = distanceToSegmentMeters(point, segment.start, segment.end);
        if (distance > ROUTE_BUFFER_METERS) continue;
        if (distanceByRoute[segment.routeName] === undefined || distance < distanceByRoute[segment.routeName]) {
          distanceByRoute[segment.routeName] = distance;
        }
      }
    }
    const nearbyRoutes = Object.entries(distanceByRoute).sort((first, second) => first[1] - second[1]);

    return {
      "STT": index + 1,
      "Tên camera": properties.name || "",
      "Loại": properties.type || "",
      "Vị trí": String(properties.description || "").match(/Vị trí:\s*([^;]*)/)?.[1]?.trim() || "",
      "Vĩ độ": point ? point[1] : "",
      "Kinh độ": point ? point[0] : "",
      "Phường/xã": ward ? `${ward.kind} ${ward.name}`.trim() : point ? "Ngoài địa bàn" : "Thiếu toạ độ",
      "Đội CSGT phụ trách": ward?.team || "",
      "Tuyến đường": nearbyRoutes[0]?.[0] || "",
      "Khoảng cách tới tuyến (m)": nearbyRoutes[0] ? Math.round(nearbyRoutes[0][1]) : "",
      "Các tuyến đường": nearbyRoutes.map(([routeName]) => routeName).join(", "),
      "Hướng camera": properties.direction || "",
      "Cáp quang/ mạng": properties.network || "",
      "Điện/ Tủ điện": properties.power || "",
      "Hệ thống cũ": properties.oldSystem || "",
      "Ghi chú": properties.note || "",
    };
  });

  const countBy = (key: "Tuyến đường" | "Phường/xã", emptyLabel: string) => {
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const value = row[key] || emptyLabel;
      counts[value] = (counts[value] || 0) + 1;
    }
    return Object.entries(counts)
      .sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0], "vi"))
      .map(([value, count]) => ({ [key]: value, "Số camera": count }));
  };

  const workbook = XLSX.utils.book_new();

  const listSheet = XLSX.utils.json_to_sheet(rows);
  listSheet["!cols"] = [6, 22, 10, 40, 11, 11, 24, 18, 14, 12, 20, 30, 24, 24, 14, 40].map((width) => ({ wch: width }));
  if (listSheet["!ref"]) listSheet["!autofilter"] = { ref: listSheet["!ref"] };
  XLSX.utils.book_append_sheet(workbook, listSheet, "Danh sách camera");

  const routeSheet = XLSX.utils.json_to_sheet(countBy("Tuyến đường", "(Không thuộc tuyến nào)"));
  routeSheet["!cols"] = [{ wch: 26 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(workbook, routeSheet, "Theo tuyến đường");

  const wardSheet = XLSX.utils.json_to_sheet(countBy("Phường/xã", "(Không xác định)"));
  wardSheet["!cols"] = [{ wch: 26 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(workbook, wardSheet, "Theo phường-xã");

  XLSX.writeFile(workbook, `danh_sach_camera_${format(new Date(), "yyyyMMdd_HHmm")}.xlsx`);
  return rows.length;
}
