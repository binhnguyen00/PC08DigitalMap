import { IAreaItem, IRouteItem } from "@/interfaces";
import { DATA_FILES } from "virtual:data-manifest";

// Dữ liệu nằm trên R2, Worker phục vụ qua /data/*. Dev: Vite đọc thư mục data/ local.
export const DATA_BASE_URL: string = import.meta.env.VITE_DATA_BASE_URL || "/data";

async function fetchData<T = any>(path: string, label: string): Promise<T> {
  const url = `${DATA_BASE_URL}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${label} (${res.status} ${url})`);
  }
  return res.json();
}

export const SATELLITE_MAP_STYLE = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  sources: {
    satellite: {
      type: "raster",
      tiles: [
        "https://mt0.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&scale=4&apistyle=s.t%3A0%7Cs.e%3Al%7Cp.v%3Aoff%2Cs.t%3A1%7Cp.v%3Aoff%2Cs.t%3A2%7Cp.v%3Aoff%2Cs.t%3A4%7Cp.v%3Aoff%2Cs.t%3A3%7Cs.e%3Al%7Cp.v%3Aon%2Cs.t%3A0%7Cp.s%3A-100",
        "https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&scale=4&apistyle=s.t%3A0%7Cs.e%3Al%7Cp.v%3Aoff%2Cs.t%3A1%7Cp.v%3Aoff%2Cs.t%3A2%7Cp.v%3Aoff%2Cs.t%3A4%7Cp.v%3Aoff%2Cs.t%3A3%7Cs.e%3Al%7Cp.v%3Aon%2Cs.t%3A0%7Cp.s%3A-100",
        "https://mt2.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&scale=4&apistyle=s.t%3A0%7Cs.e%3Al%7Cp.v%3Aoff%2Cs.t%3A1%7Cp.v%3Aoff%2Cs.t%3A2%7Cp.v%3Aoff%2Cs.t%3A4%7Cp.v%3Aoff%2Cs.t%3A3%7Cs.e%3Al%7Cp.v%3Aon%2Cs.t%3A0%7Cp.s%3A-100",
        "https://mt3.google.com/vt/lyrs=m&x={x}&y={y}&z={z}&scale=4&apistyle=s.t%3A0%7Cs.e%3Al%7Cp.v%3Aoff%2Cs.t%3A1%7Cp.v%3Aoff%2Cs.t%3A2%7Cp.v%3Aoff%2Cs.t%3A4%7Cp.v%3Aoff%2Cs.t%3A3%7Cs.e%3Al%7Cp.v%3Aon%2Cs.t%3A0%7Cp.s%3A-100",
      ],
      tileSize: 256,
      maxzoom: 22,
    },
  },
  layers: [
    {
      id: "satellite-tiles",
      type: "raster",
      source: "satellite",
      minzoom: 0,
      maxzoom: 22,
      paint: {
        "raster-saturation": -1,
      },
    },
  ],
} as const;


const SATELLITE_IMAGERY_TILES = [0, 1, 2, 3].map((server) => `https://mt${server}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}&hl=vi&scale=2`);

export const SATELLITE_IMAGERY_STYLE = {
  version: 8,
  glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
  sources: {
    imagery: {
      type: "raster",
      tiles: SATELLITE_IMAGERY_TILES,
      tileSize: 256,
      maxzoom: 22,
    },
  },
  layers: [{ id: "imagery-tiles", type: "raster", source: "imagery" }],
} as const;

const DEFAULT_BASEMAP_STYLES = { light: SATELLITE_MAP_STYLE as any, dark: SATELLITE_MAP_STYLE as any };
const SATELLITE_BASEMAP_STYLES = { light: SATELLITE_IMAGERY_STYLE as any, dark: SATELLITE_IMAGERY_STYLE as any };

export function getBasemapStyles(basemap: "default" | "satellite") {
  return basemap === "satellite" ? SATELLITE_BASEMAP_STYLES : DEFAULT_BASEMAP_STYLES;
}

export function getCityBoundaryPaint(basemap: "default" | "satellite") {
  return {
    "line-color": basemap === "satellite" ? "#ffffff" : "#1d4ed8",
    "line-width": 2,
    "line-opacity": 1,
  };
}

const baseName = (path: string) => (path.split("/").pop() || "").replace(/\.geojson$/i, "");
const filesIn = (folder: string) => DATA_FILES.filter((path) => path.startsWith(`${folder}/`) && path.endsWith(".geojson"));
const dataUrl = (path: string) => `${DATA_BASE_URL}/${path.split("/").map(encodeURIComponent).join("/")}`;

const DIA_BAN_PATHS = filesIn("DiaBan");
const TUYEN_DUONG_PATHS = filesIn("TuyenDuong");
const TUYEN_SONG_PATHS = filesIn("TuyenSong");

const uniqueSortedNames = (paths: string[]) =>
  Array.from(new Set(paths.map(baseName))).sort((a, b) => a.localeCompare(b, "vi"));

export const AREA_FILES = uniqueSortedNames(DIA_BAN_PATHS);

export const DIA_BAN_FILES = AREA_FILES;

export const AREA_TEAM_MAP: Record<string, string> = Object.fromEntries(
  DIA_BAN_PATHS.map((path) => {
    const parts = path.split("/");
    return [baseName(path), parts.length > 2 ? parts[parts.length - 2] : ""];
  })
);

export const ROUTE_FILES = uniqueSortedNames(TUYEN_DUONG_PATHS);

function findPath(folder: "DiaBan" | "TuyenDuong", name: string): string {
  const paths = folder === "DiaBan" ? DIA_BAN_PATHS : TUYEN_DUONG_PATHS;
  const target = name.normalize("NFC");
  return paths.find((path) => baseName(path) === target) || `${folder}/${name}.geojson`;
}

export function fetchGeoJson(folder: "DiaBan" | "TuyenDuong", name: string): Promise<any> {
  return fetchData(findPath(folder, name), `GeoJSON ${folder}/${name}`);
}

export function fetchCamerasGeoJson(): Promise<any> {
  return fetchData("Camera/cameras.geojson", "GeoJSON cameras");
}

export const CAMERA_SURVEY_DOT2_FILE = "DS. camera.xlsx";

/** File danh sách camera khảo sát đợt 2, gửi nguyên bản cho người dùng. */
export async function fetchCameraSurveyDot2File(): Promise<Blob> {
  const url = dataUrl(`Camera/${CAMERA_SURVEY_DOT2_FILE}`);
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${CAMERA_SURVEY_DOT2_FILE} (${res.status} ${url})`);
  }
  return res.blob();
}

export function fetchBenBaiGeoJson(): Promise<any> {
  return fetchData("BenBai/benbai.geojson", "GeoJSON bến bãi");
}

export function fetchHaiphongGeoJson(): Promise<any> {
  return fetchData("Common/haiphong.geojson", "GeoJSON Hải Phòng");
}

/**
 * Nhóm đối tượng hiển thị trên bản đồ (ô "Đối tượng hiển thị").
 * Thêm nhóm mới = thêm một phần tử, ví dụ:
 *   { id: "duong-ql", label: "Đường QL", folder: "TuyenDuong", geometry: "line",
 *     color: "#FC4C02", match: (name) => name.startsWith("QL") },
 */
export interface IMapObjectGroup {
  id: string;
  label: string;
  /** Thư mục trong data/ (và trên R2). */
  folder: string;
  geometry: "area" | "line";
  color: string;
  /** Lọc file theo tên (không có .geojson). Bỏ trống = lấy cả thư mục. */
  match?: (name: string) => boolean;
}

export const MAP_OBJECT_GROUPS: IMapObjectGroup[] = [
  { id: "phuongxa-loai1", label: "Phường/xã loại 1", folder: "PhuongXa", geometry: "area", color: "#6d28d9" },
  { id: "duong-quoc-lo", label: "Đường quốc lộ", folder: "TuyenDuong", geometry: "line", color: "#dc2626", match: (name) => /^QL\d/i.test(name) },
  { id: "duong-lien-tinh", label: "Đường liên tỉnh", folder: "TuyenDuong", geometry: "line", color: "#0891b2", match: (name) => /^ĐT\d/i.test(name.normalize("NFC")) },
];

/** Tải toàn bộ file của một nhóm đối tượng và gộp thành một FeatureCollection. */
export async function fetchObjectGroupGeoJson(group: IMapObjectGroup): Promise<GeoJSON.FeatureCollection> {
  const paths = filesIn(group.folder).filter((path) => !group.match || group.match(baseName(path)));
  const results = await Promise.allSettled(
    paths.map((path) => fetchData<GeoJSON.FeatureCollection>(path, `${group.label} ${path}`))
  );
  const features: GeoJSON.Feature[] = [];
  results.forEach((result, index) => {
    if (result.status === "rejected") {
      console.error(`Failed to fetch ${group.label} GeoJSON for ${paths[index]}`, result.reason);
      return;
    }
    const fileName = baseName(paths[index]);
    const collection = result.value;
    const items: GeoJSON.Feature[] =
      collection.type === "FeatureCollection" ? collection.features || [] : [collection as unknown as GeoJSON.Feature];
    for (const feature of items) {
      if (!feature?.geometry) continue;
      const props = feature.properties || {};
      features.push({
        ...feature,
        properties: {
          ...props,
          label: props.ten_xa || props.ten_tuyen || props.name || fileName,
          sourceFile: fileName,
        },
      });
    }
  });
  return { type: "FeatureCollection", features };
}

export interface IHeadquarter {
  id: number;
  name: string;
  lng: number;
  lat: number;
}

export function fetchHeadquarters(): Promise<IHeadquarter[]> {
  return fetchData("Common/headquarters.json", "headquarters data");
}

export function getAreaList(): IAreaItem[] {
  return DIA_BAN_PATHS.map((path) => ({
    id: baseName(path),
    name: baseName(path),
    filename: path.split("/").pop() || "",
    url: dataUrl(path),
    type: "Area",
  }));
}

export function getRouteList(): IRouteItem[] {
  return TUYEN_DUONG_PATHS.map((path) => ({
    id: baseName(path),
    name: baseName(path),
    filename: path.split("/").pop() || "",
    url: dataUrl(path),
    type: "Route",
  }));
}

/**
 * Suy ra mã đơn vị quản lý từ tên thư mục trong data/TuyenSong/:
 *   "Đội CSGT Số 1"        → "ĐT1"
 *   "Trạm CSĐT Bạch Đằng"  → "Bạch Đằng"
 *   tên khác               → giữ nguyên tên thư mục
 */
export function resolveRiverTeam(folderName: string): string {
  const name = folderName.normalize("NFC").trim();
  if (!name) return "Chưa gán đơn vị";

  const teamNumber = name.match(/(?:số|so|đt|doi|đội)\s*(\d+)(?!\d)/i);
  if (teamNumber) return `ĐT${Number(teamNumber[1])}`;

  const station = name.match(/^trạm\s+\S+\s+(.+)$/i);
  if (station) return station[1].trim();

  return name;
}

export async function fetchTuyenSongGeoJson(): Promise<any> {
  const allFeatures: any[] = [];
  const entries = TUYEN_SONG_PATHS;

  await Promise.all(
    entries.map(async (path) => {
      const pathParts = path.split("/");
      const rawFileName = pathParts.pop() || "";
      const riverName = rawFileName.replace(/\.geojson$/i, "");
      const folderName = pathParts.pop() || "";
      const managementTeam = resolveRiverTeam(folderName);

      const defaultDisplayName = /^(sông|kênh|lạch|ngòi|suối|cửa)\s/i.test(riverName)
        ? riverName
        : `Sông ${riverName}`;

      let rawData: any = null;
      try {
        rawData = await fetchData(path, `TuyenSong ${path}`);
      } catch (error) {
        console.error(`Failed to fetch TuyenSong GeoJSON for ${path}`, error);
      }

      if (!rawData) return;

      if (rawData.type === "FeatureCollection" && Array.isArray(rawData.features)) {
        for (const feature of rawData.features) {
          if (!feature?.geometry) continue;
          allFeatures.push({
            type: "Feature",
            id: feature.id || `${managementTeam}-${riverName}-${allFeatures.length}`,
            properties: {
              ...feature.properties,
              name: feature.properties?.name || feature.properties?.ten_song || defaultDisplayName,
              riverName,
              managementTeam,
              managementUnit: folderName,
            },
            geometry: feature.geometry,
          });
        }
        return;
      }

      if (rawData.type === "Feature" && rawData.geometry) {
        allFeatures.push({
          type: "Feature",
          id: rawData.id || `${managementTeam}-${riverName}-${allFeatures.length}`,
          properties: {
            ...rawData.properties,
            name: rawData.properties?.name || rawData.properties?.ten_song || defaultDisplayName,
            riverName,
            managementTeam,
            managementUnit: folderName,
          },
          geometry: rawData.geometry,
        });
        return;
      }

      if (Array.isArray(rawData.elements)) {
        const nodeMap = new Map<number, [number, number]>();
        for (const element of rawData.elements) {
          if (element.type === "node" && typeof element.lon === "number" && typeof element.lat === "number") {
            nodeMap.set(element.id, [element.lon, element.lat]);
          }
        }

        for (const element of rawData.elements) {
          if (element.type === "way") {
            let coordinates: [number, number][] = [];
            if (Array.isArray(element.geometry)) {
              coordinates = element.geometry
                .filter((point: any) => point && typeof point.lon === "number" && typeof point.lat === "number")
                .map((point: any) => [point.lon, point.lat] as [number, number]);
            } else if (Array.isArray(element.nodes)) {
              coordinates = element.nodes
                .map((nodeId: number) => nodeMap.get(nodeId))
                .filter((coordinate: [number, number] | undefined): coordinate is [number, number] => Boolean(coordinate));
            }

            if (coordinates.length >= 2) {
              allFeatures.push({
                type: "Feature",
                id: element.id || `${managementTeam}-${riverName}-${allFeatures.length}`,
                properties: {
                  ...element.tags,
                  id: element.id,
                  name: element.tags?.name || defaultDisplayName,
                  riverName,
                  managementTeam,
                  managementUnit: folderName,
                },
                geometry: {
                  type: "LineString",
                  coordinates,
                },
              });
            }
          } else if (element.type === "relation" && Array.isArray(element.members)) {
            const multiLineCoordinates: [number, number][][] = [];
            for (const member of element.members) {
              if (Array.isArray(member.geometry)) {
                const lineCoordinates = member.geometry
                  .filter((point: any) => point && typeof point.lon === "number" && typeof point.lat === "number")
                  .map((point: any) => [point.lon, point.lat] as [number, number]);
                if (lineCoordinates.length >= 2) {
                  multiLineCoordinates.push(lineCoordinates);
                }
              }
            }
            if (multiLineCoordinates.length > 0) {
              allFeatures.push({
                type: "Feature",
                id: element.id || `${managementTeam}-${riverName}-${allFeatures.length}`,
                properties: {
                  ...element.tags,
                  id: element.id,
                  name: element.tags?.name || defaultDisplayName,
                  riverName,
                  managementTeam,
                  managementUnit: folderName,
                },
                geometry: {
                  type: "MultiLineString",
                  coordinates: multiLineCoordinates,
                },
              });
            }
          }
        }
      }
    })
  );

  return {
    type: "FeatureCollection",
    features: allFeatures,
  };
}
