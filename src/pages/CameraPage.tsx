import { App, Button, Divider, Input, Segmented, Spin, Typography } from "antd";
import { CctvIcon, ClipboardListIcon, FileSpreadsheetIcon, LandmarkIcon, RouteIcon } from "@animateicons/react/lucide";
import { CopyIcon, MapPinnedIcon, Search } from "lucide-react";
import React from "react";

import { CAMERA_SIDEBAR_WIDTH, CameraDetailSidebar, getModalContainer, ISelectedCamera } from "@/components/CameraDetailSidebar";
import {
  Map,
  MapControls,
  MapFullscreenTitle,
  MapGeoJSON,
  MapMarker,
  MapPopup,
  MapRef,
  MarkerContent,
  useMap,
} from "@/components/map";
import {
  BasemapSection,
  LayerToggle,
  MapSidebarLayout,
  SidebarCount,
  SidebarSearchResults,
  SidebarSection,
} from "@/components/MapSidebar";
import {
  CAMERA_SURVEY_DOT2_FILE,
  fetchCamerasGeoJson,
  fetchCameraSurveyDot2File,
  fetchHaiphongGeoJson,
  fetchHeadquarters,
  fetchObjectGroupGeoJson,
  getBasemapStyles,
  getCityBoundaryPaint,
  IHeadquarter,
  MAP_OBJECT_GROUPS,
} from "@/libs/data";
import { CameraCollection, getCameraValues } from "@/libs/cameraEdit";
import { exportCamerasToExcel, saveBlob } from "@/libs/cameraExport";
import { useMapSidebarStore } from "@/stores/mapSidebar";

import {
  DownOutlined,
  EnvironmentOutlined,
  UpOutlined,
} from "@ant-design/icons";
import { cn } from "@/libs/tailwind";
import {
  CAMERA_CLUSTER_PROPERTIES,
  CAMERA_TYPE_COLORS,
  CAMERA_TYPE_ORDER,
  CLUSTER_IMAGE_EXPRESSION,
  registerClusterImageHandler,
} from "@/libs/cameraCluster";
import { computeSpreadCoordinates } from "@/libs/cameraSpread";

// Đợt 2 giữ bảng màu cũ; Đợt 3 (Phương án 2) dùng 4 loại AI / Quan sát / Tốc độ / PTZ.
const DOT2_TYPE_COLORS: Record<string, string> = {
  "tốc độ": "#ef4444",
  "AI": "#3b82f6",
  "giám sát": "#10b981",
};

const DOT3_TYPE_LABELS: Record<string, string> = {
  "AI": "Camera AI phạt nguội",
  "Quan sát": "Camera quan sát cố định",
  "Tốc độ": "Camera tốc độ",
  "PTZ": "Camera PTZ",
};

const DEFAULT_COLOR = "#f59e0b";

const CAMERA_ZOOM = 16;
const SHOW_LEGEND = false;
const SEARCH_LIMIT = 50;

// Camera nằm trong bán kính này quanh tuyến đường thì được coi là camera của tuyến.
const METERS_PER_DEGREE = 111320;

type Ring = [number, number][];
type PolygonIndex = { bbox: [number, number, number, number]; polygon: Ring[] };

function isPointInRing([x, y]: [number, number], ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Tách mọi Polygon/MultiPolygon thành danh sách polygon kèm bbox để lọc nhanh. */
function buildPolygonIndex(geojson: GeoJSON.FeatureCollection): PolygonIndex[] {
  const index: PolygonIndex[] = [];
  for (const feature of geojson.features) {
    const geom = feature.geometry;
    const polygons: Ring[][] =
      geom?.type === "Polygon"
        ? [geom.coordinates as Ring[]]
        : geom?.type === "MultiPolygon"
          ? (geom.coordinates as Ring[][])
          : [];
    for (const polygon of polygons) {
      if (!polygon[0]?.length) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [x, y] of polygon[0]) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      index.push({ bbox: [minX, minY, maxX, maxY], polygon });
    }
  }
  return index;
}

function isPointInPolygonIndex(point: [number, number], index: PolygonIndex[]): boolean {
  const [x, y] = point;
  return index.some(({ bbox, polygon }) => {
    if (x < bbox[0] || y < bbox[1] || x > bbox[2] || y > bbox[3]) return false;
    if (!isPointInRing(point, polygon[0])) return false;
    return !polygon.slice(1).some((hole) => isPointInRing(point, hole));
  });
}

type RouteSegment = { minX: number; minY: number; maxX: number; maxY: number; a: [number, number]; b: [number, number] };

function buildRouteSegments(geojson: GeoJSON.FeatureCollection): RouteSegment[] {
  const segments: RouteSegment[] = [];
  for (const feature of geojson.features) {
    const geom = feature.geometry;
    const lines: [number, number][][] =
      geom?.type === "LineString"
        ? [geom.coordinates as [number, number][]]
        : geom?.type === "MultiLineString"
          ? (geom.coordinates as [number, number][][])
          : [];
    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const a = line[i];
        const b = line[i + 1];
        segments.push({
          minX: Math.min(a[0], b[0]),
          minY: Math.min(a[1], b[1]),
          maxX: Math.max(a[0], b[0]),
          maxY: Math.max(a[1], b[1]),
          a,
          b,
        });
      }
    }
  }
  return segments;
}

function isPointNearRoute([x, y]: [number, number], segments: RouteSegment[], maxMeters: number): boolean {
  const lngScale = Math.cos((y * Math.PI) / 180) * METERS_PER_DEGREE;
  const marginX = maxMeters / lngScale;
  const marginY = maxMeters / METERS_PER_DEGREE;
  for (const segment of segments) {
    if (x < segment.minX - marginX || x > segment.maxX + marginX) continue;
    if (y < segment.minY - marginY || y > segment.maxY + marginY) continue;
    const ax = (segment.a[0] - x) * lngScale;
    const ay = (segment.a[1] - y) * METERS_PER_DEGREE;
    const bx = (segment.b[0] - x) * lngScale;
    const by = (segment.b[1] - y) * METERS_PER_DEGREE;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const ratio = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared));
    if (Math.hypot(ax + ratio * dx, ay + ratio * dy) <= maxMeters) return true;
  }
  return false;
}

function ringAreaCentroid(ring: Ring): { area: number; center: [number, number] } {
  let area = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x0, y0] = ring[j];
    const [x1, y1] = ring[i];
    const cross = x0 * y1 - x1 * y0;
    area += cross;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  area /= 2;
  if (Math.abs(area) < 1e-12) return { area: 0, center: ring[0] };
  return { area: Math.abs(area), center: [cx / (6 * area), cy / (6 * area)] };
}

/** Mỗi feature (vd. một phường/xã, kể cả nhiều đảo) → đúng 1 điểm đặt nhãn, ở tâm phần lớn nhất. */
function buildLabelPoints(geojson: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection<GeoJSON.Point> {
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  for (const feature of geojson.features) {
    const geom = feature.geometry;
    const polygons: Ring[][] =
      geom?.type === "Polygon" ? [geom.coordinates as Ring[]] : geom?.type === "MultiPolygon" ? (geom.coordinates as Ring[][]) : [];
    let best: { area: number; center: [number, number]; polygon: Ring[] } | null = null;
    for (const polygon of polygons) {
      if (!polygon[0]?.length) continue;
      const result = ringAreaCentroid(polygon[0]);
      if (!best || result.area > best.area) best = { ...result, polygon };
    }
    if (!best) continue;
    // Tâm của hình lõm có thể rơi ra ngoài → dùng một đỉnh của polygon thay thế.
    const index = [{ bbox: [-Infinity, -Infinity, Infinity, Infinity] as [number, number, number, number], polygon: best.polygon }];
    const center = isPointInPolygonIndex(best.center, index) ? best.center : best.polygon[0][0];
    features.push({ type: "Feature", properties: { label: feature.properties?.label ?? "" }, geometry: { type: "Point", coordinates: center } });
  }
  return { type: "FeatureCollection", features };
}

type SurveyMode = "dot2" | "dot3";
const DEFAULT_DOT3_GROUP_IDS = MAP_OBJECT_GROUPS.map((group) => group.id);

/** Vị trí lắp đặt camera đợt 3, suy từ trường `group`: nhóm không phải đường sắt/thuỷ là đường bộ. */
const CAMERA_LOCATIONS = [
  { id: "duong-bo", label: "Camera trên đường bộ" },
  { id: "duong-sat", label: "Camera trên đường sắt" },
  { id: "duong-thuy", label: "Camera trên đường thuỷ" },
];

function getCameraLocation(group: unknown): string {
  if (group === "Đường sắt") return "duong-sat";
  if (group === "Bến thủy nội địa") return "duong-thuy";
  return "duong-bo";
}

function getGeoJSONBounds(geojson: any): [[number, number], [number, number]] | null {
  if (!geojson) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;

  const traverseCoordinates = (coords: any) => {
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      const [lng, lat] = coords;
      if (lng < minLng) minLng = lng;
      if (maxLng < lng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (maxLat < lat) maxLat = lat;
    } else if (Array.isArray(coords)) {
      for (const c of coords) {
        traverseCoordinates(c);
      }
    }
  };

  const features = geojson.type === "FeatureCollection" ? geojson.features : [geojson];
  for (const f of features) {
    if (f.geometry && f.geometry.coordinates) {
      traverseCoordinates(f.geometry.coordinates);
    }
  }

  if (minLng === Infinity || minLat === Infinity) return null;
  return [[minLng, minLat], [maxLng, maxLat]];
}

function CameraMapLayers({
  geojson,
  typeColors,
  clustered,
  onCameraClick,
}: {
  geojson: any;
  typeColors: Record<string, string>;
  clustered: boolean;
  onCameraClick: (camera: any) => void;
}) {
  const { map, isLoaded } = useMap();
  const clusteredRef = React.useRef<boolean | null>(null);

  React.useEffect(() => {
    if (!isLoaded) return;
    if (!map) return;
    if (!geojson) return;

    const sourceId = "cameras-source";
    const layerId = "cameras-layer";
    const clusterLayerId = "cameras-cluster-layer";

    registerClusterImageHandler(map);

    // Bật/tắt gom cụm phải tạo lại source.
    if (map.getSource(sourceId) && clusteredRef.current !== clustered) {
      if (map.getLayer(clusterLayerId)) map.removeLayer(clusterLayerId);
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      map.removeSource(sourceId);
    }
    clusteredRef.current = clustered;

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, clustered
        ? {
            type: "geojson",
            data: geojson,
            promoteId: "id",
            cluster: true,
            clusterMaxZoom: 13,
            clusterRadius: 45,
            clusterProperties: CAMERA_CLUSTER_PROPERTIES as any,
          }
        : {
            type: "geojson",
            data: geojson,
            generateId: true,
          });
    } else {
      (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
    }

    if (clustered && !map.getLayer(clusterLayerId)) {
      map.addLayer({
        id: clusterLayerId,
        type: "symbol",
        source: sourceId,
        filter: ["has", "point_count"],
        layout: {
          "icon-image": CLUSTER_IMAGE_EXPRESSION as any,
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
        },
      });
    }

    const colorExpression = [
      "match",
      ["get", "type"],
      ...Object.entries(typeColors).flat(),
      DEFAULT_COLOR,
    ] as any;

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: "circle",
        source: sourceId,
        filter: ["!", ["has", "point_count"]],
        paint: {
          // Rê chuột vào camera → phóng to để biết đang trỏ vào điểm nào.
          "circle-radius": [
            "interpolate", ["linear"], ["zoom"],
            10, ["case", ["boolean", ["feature-state", "hover"], false], 6, 3.5],
            15, ["case", ["boolean", ["feature-state", "hover"], false], 8, 5.5],
            18, ["case", ["boolean", ["feature-state", "hover"], false], 10, 7],
            20, ["case", ["boolean", ["feature-state", "hover"], false], 11, 8],
          ],
          "circle-color": colorExpression,
          "circle-stroke-width": ["case", ["boolean", ["feature-state", "hover"], false], 2, 1],
          // Toạ độ gần đúng (chưa khảo sát chính xác) → viền vàng.
          "circle-stroke-color": ["case", ["boolean", ["get", "approximate"], false], "#facc15", "#ffffff"],
        },
      });
    } else {
      map.setPaintProperty(layerId, "circle-color", colorExpression);
    }

    const clickHandler = (e: any) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        onCameraClick({
          properties: feature.properties,
          coordinates: feature.geometry.coordinates,
        });
      }
    };

    const clusterClickHandler = async (e: any) => {
      const feature = e.features?.[0];
      if (!feature) return;
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource;
      const expansionZoom = await source.getClusterExpansionZoom(feature.properties.cluster_id);
      map.easeTo({ center: feature.geometry.coordinates, zoom: Math.min(expansionZoom, 14), duration: 600 });
    };

    let hoveredId: string | number | undefined;
    const setHovered = (id: string | number | undefined) => {
      if (id === hoveredId) return;
      if (hoveredId !== undefined && map.getSource(sourceId)) map.setFeatureState({ source: sourceId, id: hoveredId }, { hover: false });
      hoveredId = id;
      if (id !== undefined) map.setFeatureState({ source: sourceId, id }, { hover: true });
    };

    const mouseMoveHandler = (e: maplibregl.MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      setHovered(e.features?.[0]?.id);
    };

    const mouseLeaveHandler = () => {
      map.getCanvas().style.cursor = "";
      setHovered(undefined);
    };

    const clusterEnterHandler = () => {
      map.getCanvas().style.cursor = "pointer";
    };

    const clusterLeaveHandler = () => {
      map.getCanvas().style.cursor = "";
    };

    map.on("click", layerId, clickHandler);
    map.on("mousemove", layerId, mouseMoveHandler);
    map.on("mouseleave", layerId, mouseLeaveHandler);
    map.on("click", clusterLayerId, clusterClickHandler);
    map.on("mouseenter", clusterLayerId, clusterEnterHandler);
    map.on("mouseleave", clusterLayerId, clusterLeaveHandler);

    return () => {
      try {
        if (map && map.getStyle()) {
          map.off("click", layerId, clickHandler);
          map.off("mousemove", layerId, mouseMoveHandler);
          map.off("mouseleave", layerId, mouseLeaveHandler);
          map.off("click", clusterLayerId, clusterClickHandler);
          map.off("mouseenter", clusterLayerId, clusterEnterHandler);
          map.off("mouseleave", clusterLayerId, clusterLeaveHandler);
          setHovered(undefined);
        }
      } catch (error) {
        // Ignore errors if map or style is already removed
      }
    };
  }, [map, isLoaded, geojson, typeColors, clustered, onCameraClick]);

  return null;
}

const formatCoordinates = (lat: number, lng: number) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

/** Chuột phải lên bản đồ → menu sao chép toạ độ tại điểm đó. */
function MapContextMenu() {
  const { map } = useMap();
  const { message } = App.useApp();
  const [menu, setMenu] = React.useState<{ x: number; y: number; lat: number; lng: number } | null>(null);

  React.useEffect(() => {
    if (!map) return;
    const open = (e: maplibregl.MapMouseEvent) => {
      e.preventDefault();
      setMenu({ x: e.point.x, y: e.point.y, lat: e.lngLat.lat, lng: e.lngLat.lng });
    };
    const close = () => setMenu(null);
    map.on("contextmenu", open);
    map.on("movestart", close);
    map.on("click", close);
    return () => {
      map.off("contextmenu", open);
      map.off("movestart", close);
      map.off("click", close);
    };
  }, [map]);

  React.useEffect(() => {
    if (!menu) return;
    const onKeyDown = (event: KeyboardEvent) => event.key === "Escape" && setMenu(null);
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest("[data-map-context-menu]")) setMenu(null);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menu]);

  if (!menu || !map) return null;

  const text = formatCoordinates(menu.lat, menu.lng);
  const container = map.getContainer();
  // Giữ menu trong khung bản đồ khi chuột phải sát mép phải/dưới.
  const left = Math.min(menu.x, container.clientWidth - 232);
  const top = Math.min(menu.y, container.clientHeight - 100);

  const copy = () => {
    navigator.clipboard
      .writeText(text)
      .then(() => message.success(`Đã sao chép toạ độ ${text}`))
      .catch(() => message.error("Trình duyệt không cho phép sao chép"));
    setMenu(null);
  };

  const itemClass =
    "flex w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-2.5 py-2 text-left text-sm text-slate-700 hover:bg-slate-100 focus-visible:bg-slate-100 focus-visible:outline-none";

  return (
    <div
      data-map-context-menu
      role="menu"
      className="absolute z-50 w-56 rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
      style={{ left: Math.max(0, left), top: Math.max(0, top) }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <button type="button" role="menuitem" autoFocus className={itemClass} onClick={copy}>
        <CopyIcon size={15} className="shrink-0 text-slate-500" />
        <span className="flex min-w-0 flex-col">
          <span>Sao chép toạ độ</span>
          <span className="text-xs tabular-nums text-slate-500">{text}</span>
        </span>
      </button>
      <button
        type="button"
        role="menuitem"
        className={itemClass}
        onClick={() => {
          window.open(`https://www.google.com/maps?q=${menu.lat},${menu.lng}`, "_blank", "noopener,noreferrer");
          setMenu(null);
        }}
      >
        <MapPinnedIcon size={15} className="shrink-0 text-slate-500" />
        Mở trong Google Maps
      </button>
    </div>
  );
}

export function CameraMapPage() {
  const mapRef = React.useRef<MapRef>(null);
  const { basemap, showCityBoundary } = useMapSidebarStore();
  const { message, modal } = App.useApp();
  const [isExporting, setIsExporting] = React.useState(false);
  const [data, setData] = React.useState<CameraCollection | null>(null);
  const [haiphongBoundary, setHaiphongBoundary] = React.useState<any>(null);
  const [searchVal, setSearchVal] = React.useState("");
  const [selectedCameraId, setSelectedCameraId] = React.useState<number | null>(null);
  const selectedCameraIdRef = React.useRef(selectedCameraId);
  selectedCameraIdRef.current = selectedCameraId;
  const isCameraDirtyRef = React.useRef(false);
  const isCameraBusyRef = React.useRef(false);
  const [isFetching, setIsFetching] = React.useState(false);
  const [showHeadquarters, setShowHeadquarters] = React.useState(true);
  const [selectedHQ, setSelectedHQ] = React.useState<IHeadquarter | null>(null);
  const [headquarters, setHeadquarters] = React.useState<IHeadquarter[]>([]);
  const [hiddenTypes, setHiddenTypes] = React.useState<Set<string>>(new Set());
  const [hiddenLocations, setHiddenLocations] = React.useState<Set<string>>(new Set());
  const [surveyMode, setSurveyMode] = React.useState<SurveyMode>("dot2");
  // "Khảo sát đợt 3": các nhóm được tích chọn, kết quả camera là hợp của các nhóm.
  const [checkedGroupIds, setCheckedGroupIds] = React.useState<string[]>(DEFAULT_DOT3_GROUP_IDS);
  // Công tắc "Phường/xã loại 1" trong chú giải: chỉ vẽ địa giới, không lọc camera.
  const [showBoundary, setShowBoundary] = React.useState(false);
  const [groupGeojsonCache, setGroupGeojsonCache] = React.useState<Record<string, GeoJSON.FeatureCollection>>({});
  const [isLegendOpen, setIsLegendOpen] = React.useState(true);

  React.useEffect(() => {
    fetchCamerasGeoJson()
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        console.error("Failed to load cameras GeoJSON", err);
      });

    fetchHaiphongGeoJson()
      .then((res) => {
        setHaiphongBoundary(res);
      })
      .catch((err) => {
        console.error("Failed to load Hải Phòng boundary GeoJSON", err);
      });

    fetchHeadquarters()
      .then((res) => {
        setHeadquarters(res);
      })
      .catch((err) => {
        console.error("Failed to load headquarters", err);
      });
  }, []);

  const isDot3 = surveyMode === "dot3";
  const typeColors = isDot3 ? CAMERA_TYPE_COLORS : DOT2_TYPE_COLORS;
  const getTypeLabel = (type: string) => (isDot3 && DOT3_TYPE_LABELS[type]) || `Camera ${type}`;
  // Nhóm vùng dùng cho công tắc địa giới ở "Khảo sát đợt 2" (chỉ vẽ, không lọc camera).
  const boundaryGroup = MAP_OBJECT_GROUPS.find((group) => group.geometry === "area") ?? null;
  const activeGroups = React.useMemo(() => {
    if (isDot3) return MAP_OBJECT_GROUPS.filter((group) => checkedGroupIds.includes(group.id));
    return showBoundary && boundaryGroup ? [boundaryGroup] : [];
  }, [isDot3, checkedGroupIds, showBoundary, boundaryGroup]);
  const missingGroups = activeGroups.filter((group) => !groupGeojsonCache[group.id]);
  const isLoadingGroup = missingGroups.length > 0;

  React.useEffect(() => {
    if (missingGroups.length === 0) return;

    let cancelled = false;
    Promise.all(
      missingGroups.map((group) =>
        fetchObjectGroupGeoJson(group)
          .then((res) => [group.id, res] as const)
          .catch((err) => {
            console.error(`Failed to load object group ${group.label}`, err);
            return [group.id, { type: "FeatureCollection", features: [] } as GeoJSON.FeatureCollection] as const;
          })
      )
    ).then((entries) => {
      if (cancelled) return;
      setGroupGeojsonCache((previous) => ({ ...previous, ...Object.fromEntries(entries) }));
    });
    return () => {
      cancelled = true;
    };
  }, [missingGroups.map((group) => group.id).join("|")]);

  const loadedActiveGroups = activeGroups.filter((group) => groupGeojsonCache[group.id]);

  // Cả hai đợt khảo sát dùng chung danh sách 15 trụ sở của đợt 2.
  const visibleHeadquarters = headquarters;

  const handleSurveyModeChange = React.useCallback((mode: SurveyMode) => {
    setSurveyMode(mode);
    setSelectedHQ(null);
  }, []);

  // Lấy camera từ dữ liệu gốc: toạ độ trong sự kiện click của bản đồ bị làm tròn.
  const selectedCamera = React.useMemo<ISelectedCamera | null>(() => {
    const feature = data?.features.find((item) => item.properties.id === selectedCameraId);
    return feature
      ? { properties: feature.properties, coordinates: feature.geometry.coordinates as [number, number] }
      : null;
  }, [data, selectedCameraId]);
  const selectedCameraValues = React.useMemo(
    () => (data && selectedCameraId !== null ? getCameraValues(data, selectedCameraId) : null),
    [data, selectedCameraId]
  );

  const flyToCamera = React.useCallback((coordinates: [number, number]) => {
    mapRef.current?.flyTo({
      center: coordinates,
      zoom: CAMERA_ZOOM,
      duration: 1000,
      offset: window.innerWidth >= 1024 ? [-CAMERA_SIDEBAR_WIDTH / 2, 0] : [0, 0],
    });
  }, []);

  const confirmDiscard = React.useCallback((proceed: () => void) => {
    if (isCameraBusyRef.current) {
      message.info("Đang xử lý, vui lòng chờ");
      return;
    }
    if (!isCameraDirtyRef.current) return proceed();
    modal.confirm({
      title: "Bỏ các thay đổi chưa lưu?",
      okText: "Bỏ thay đổi",
      cancelText: "Tiếp tục sửa",
      getContainer: getModalContainer,
      onOk: () => {
        isCameraDirtyRef.current = false;
        proceed();
      },
    });
  }, [modal, message]);

  const handleCameraSelect = React.useCallback((camera: any) => {
    const open = () => {
      setSelectedCameraId(camera.properties.id);
      flyToCamera(camera.coordinates);
    };
    if (camera.properties.id === selectedCameraIdRef.current) return open();
    confirmDiscard(open);
  }, [confirmDiscard, flyToCamera]);

  const handleCameraClose = React.useCallback(() => confirmDiscard(() => setSelectedCameraId(null)), [confirmDiscard]);

  const handleCameraDirtyChange = React.useCallback((isDirty: boolean) => {
    isCameraDirtyRef.current = isDirty;
  }, []);

  const handleCameraBusyChange = React.useCallback((isBusy: boolean) => {
    isCameraBusyRef.current = isBusy;
  }, []);

  const handleCameraSaved = (id: number, collection: CameraCollection) => {
    setData(collection);
    const values = getCameraValues(collection, id);
    if (values && selectedCameraIdRef.current === id) flyToCamera([values.longitude, values.latitude]);
  };

  // Đợt 2: gửi nguyên file danh sách gốc. Đợt 3: xuất camera đang hiển thị kèm phường/xã và tuyến đường.
  const handleExportExcel = () => {
    setIsExporting(true);
    const exportPromise = isDot3
      ? exportCamerasToExcel(filteredGeojson?.features ?? []).then((count) => `Đã xuất ${count} camera`)
      : fetchCameraSurveyDot2File().then((blob) => {
          saveBlob(blob, CAMERA_SURVEY_DOT2_FILE);
          return `Đã tải ${CAMERA_SURVEY_DOT2_FILE}`;
        });
    exportPromise
      .then((successMessage) => message.success(successMessage))
      .catch((error) => {
        console.error("Failed to export cameras", error);
        message.error("Xuất danh sách camera thất bại");
      })
      .finally(() => setIsExporting(false));
  };

  const handleRefetch = React.useCallback(() => {
    setIsFetching(true);
    fetchCamerasGeoJson()
      .then((res) => {
        setData(res);
      })
      .catch((err) => {
        console.error("Failed to load cameras GeoJSON", err);
      })
      .finally(() => {
        setIsFetching(false);
      });
  }, []);

  // Mỗi file là một tuyến đường / một phường-xã → đếm theo số file, không theo số đoạn.
  const groupObjectCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const [groupId, geojson] of Object.entries(groupGeojsonCache)) {
      counts[groupId] = new Set(geojson.features.map((feature) => feature.properties?.sourceFile)).size;
    }
    return counts;
  }, [groupGeojsonCache]);

  const groupLabelPoints = React.useMemo(
    () =>
      loadedActiveGroups
        .filter((group) => group.geometry === "area")
        .map((group) => ({ group, points: buildLabelPoints(groupGeojsonCache[group.id]) })),
    [loadedActiveGroups.map((group) => group.id).join("|"), groupGeojsonCache]
  );

  // Lớp đối tượng tải về sau camera sẽ nằm đè lên → luôn đưa lớp camera lên trên cùng.
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const map = mapRef.current;
      if (map?.getLayer("cameras-cluster-layer")) map.moveLayer("cameras-cluster-layer");
      if (map?.getLayer("cameras-layer")) map.moveLayer("cameras-layer");
    });
    return () => cancelAnimationFrame(frame);
  }, [data, groupGeojsonCache, activeGroups, groupLabelPoints]);

  // Mỗi đợt khảo sát có dữ liệu riêng (properties.batch). Không có batch → đợt 2.
  const areaFilteredFeatures = React.useMemo(() => {
    const batch = isDot3 ? "Đợt 3" : "Đợt 2";
    return (data?.features ?? []).filter(
      (feature: any) =>
        (feature.properties?.batch ?? "Đợt 2") === batch &&
        !(isDot3 && hiddenLocations.has(getCameraLocation(feature.properties?.group)))
    );
  }, [data, isDot3, hiddenLocations]);

  const locationCounts = React.useMemo(() => {
    const counts: Record<string, number> = {};
    for (const feature of data?.features ?? []) {
      if (feature.properties?.batch !== "Đợt 3") continue;
      const location = getCameraLocation(feature.properties?.group);
      counts[location] = (counts[location] || 0) + 1;
    }
    return counts;
  }, [data]);

  // Toạ độ hiển thị của các camera trùng/sát nhau (tính trên toàn bộ dữ liệu để vị trí không đổi khi lọc).
  const spreadCoordinates = React.useMemo(
    () => (data ? computeSpreadCoordinates(data.features as any) : new globalThis.Map<string | number, [number, number]>()),
    [data]
  );

  const filteredGeojson = React.useMemo(() => {
    if (!data) return null;

    let features = areaFilteredFeatures;

    if (hiddenTypes.size > 0) {
      features = features.filter((f: any) => {
        const type = f.properties.type || "Khác";
        return !hiddenTypes.has(type);
      });
    }

    if (searchVal.trim()) {
      const lowerSearch = searchVal.toLowerCase();
      features = features.filter((f: any) => {
        const name = f.properties.name || "";
        const note = f.properties.note || "";
        const description = f.properties.description || "";
        return (
          name.toLowerCase().includes(lowerSearch) ||
          note.toLowerCase().includes(lowerSearch) ||
          description.toLowerCase().includes(lowerSearch)
        );
      });
    }

    return { ...data, features };
  }, [data, areaFilteredFeatures, searchVal, hiddenTypes]);

  // Bản dùng để vẽ lên bản đồ: thay toạ độ của camera bị chồng bằng toạ độ đã tách.
  const displayGeojson = React.useMemo(() => {
    if (!filteredGeojson) return null;
    return {
      ...filteredGeojson,
      features: filteredGeojson.features.map((f: any) => {
        const coordinates = spreadCoordinates.get(f.properties.id);
        return coordinates ? { ...f, geometry: { ...f.geometry, coordinates } } : f;
      }),
    };
  }, [filteredGeojson, spreadCoordinates]);

  const searchResults = React.useMemo(() => {
    if (!areaFilteredFeatures || !searchVal.trim()) return [];

    const lowerSearch = searchVal.toLowerCase();
    return areaFilteredFeatures
      .filter((f: any) => {
        const name = f.properties.name || "";
        const note = f.properties.note || "";
        const description = f.properties.description || "";
        return (
          name.toLowerCase().includes(lowerSearch) ||
          note.toLowerCase().includes(lowerSearch) ||
          description.toLowerCase().includes(lowerSearch)
        );
      })
      .slice(0, SEARCH_LIMIT)
      .map((f: any) => ({
        properties: f.properties,
        coordinates: f.geometry.coordinates,
      }));
  }, [areaFilteredFeatures, searchVal]);

  const stats = React.useMemo(() => {
    if (!areaFilteredFeatures) return [];

    const counts: Record<string, number> = {};
    for (const feature of areaFilteredFeatures) {
      const type = feature.properties.type || "Khác";
      counts[type] = (counts[type] || 0) + 1;
    }
    if (!isDot3) return Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const orderedTypes = [...CAMERA_TYPE_ORDER, ...Object.keys(counts).filter((type) => !CAMERA_TYPE_ORDER.includes(type))];
    return orderedTypes.filter((type) => counts[type]).map((type) => [type, counts[type]] as [string, number]);
  }, [areaFilteredFeatures, isDot3]);

  const visibleStats = stats.filter(([type]) => !hiddenTypes.has(type));

  const isSearching = searchVal.trim() !== "";
  const visibleCameraCount = filteredGeojson?.features?.length ?? 0;

  const sidebarHeader = (
    <Input
      allowClear
      size="large"
      prefix={<Search size={16} className="text-slate-400" />}
      value={searchVal}
      onChange={(event) => setSearchVal(event.target.value)}
      placeholder="Tìm camera theo tên, vị trí, ghi chú"
    />
  );

  // Đang tìm: kết quả chiếm toàn bộ sidebar, xoá ô tìm kiếm để quay lại các lớp.
  const sidebar = isSearching ? (
    <section className="flex flex-col gap-2">
      <Typography.Text type="secondary" className="text-xs">
        {searchResults.length === 0
          ? "Không có camera khớp trong đợt khảo sát đang xem"
          : searchResults.length === SEARCH_LIMIT
            ? `${SEARCH_LIMIT} kết quả đầu tiên, gõ thêm để thu hẹp`
            : `${searchResults.length} kết quả`}
      </Typography.Text>
      {searchResults.length > 0 && (
        <SidebarSearchResults
          scroll={false}
          items={searchResults.map((camera: any, index: number) => ({
            key: String(index),
            title: camera.properties.name,
            subtitle: camera.properties.type ? getTypeLabel(camera.properties.type) : undefined,
            color: typeColors[camera.properties.type] || DEFAULT_COLOR,
          }))}
          onSelect={(key) => handleCameraSelect(searchResults[Number(key)])}
        />
      )}
    </section>
  ) : (
    <>
      <SidebarSection
        icon={ClipboardListIcon}
        title="Đợt khảo sát"
        description={isDot3 ? "Chỉ hiển thị camera của đợt khảo sát 3" : undefined}
        extra={isDot3 && isLoadingGroup ? <Spin size="small" /> : undefined}
      >
        <Segmented<SurveyMode>
          block
          value={surveyMode}
          onChange={handleSurveyModeChange}
          options={[
            { value: "dot2", label: "Đợt 2" },
            { value: "dot3", label: "Đợt 3" },
          ]}
        />
        {isDot3 && (
          <div className="flex flex-col">
            {MAP_OBJECT_GROUPS.map((group) => (
              <LayerToggle
                key={group.id}
                checked={checkedGroupIds.includes(group.id)}
                onChange={(checked) =>
                  setCheckedGroupIds((previous) =>
                    checked ? [...previous, group.id] : previous.filter((id) => id !== group.id)
                  )
                }
                shape={group.geometry === "area" ? "outline" : "line"}
                color={group.color}
                label={group.label}
                count={groupGeojsonCache[group.id] ? groupObjectCounts[group.id] || 0 : undefined}
              />
            ))}
          </div>
        )}
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={CctvIcon} title="Camera" extra={<SidebarCount>{visibleCameraCount.toLocaleString("vi-VN")}</SidebarCount>}>
        <div className="flex flex-col">
          {stats.length === 0 && (
            <Typography.Text type="secondary" className="text-xs">
              Chưa có dữ liệu camera
            </Typography.Text>
          )}
          {stats.map(([type, count]) => (
            <LayerToggle
              key={type}
              checked={!hiddenTypes.has(type)}
              onChange={(checked) =>
                setHiddenTypes((previous) => {
                  const next = new Set(previous);
                  if (checked) next.delete(type);
                  else next.add(type);
                  return next;
                })
              }
              color={typeColors[type] || DEFAULT_COLOR}
              label={getTypeLabel(type)}
              count={count.toLocaleString("vi-VN")}
            />
          ))}
          <LayerToggle
            checked={showHeadquarters}
            onChange={setShowHeadquarters}
            color="#facc15"
            label="Trụ sở"
            count={visibleHeadquarters.length}
          />
        </div>
      </SidebarSection>

      {isDot3 && (
        <>
          <Divider className="m-0!" />

          <SidebarSection icon={RouteIcon} title="Vị trí lắp đặt">
            <div className="flex flex-col">
              {CAMERA_LOCATIONS.map((location) => (
                <LayerToggle
                  key={location.id}
                  checked={!hiddenLocations.has(location.id)}
                  onChange={(checked) =>
                    setHiddenLocations((previous) => {
                      const next = new Set(previous);
                      if (checked) next.delete(location.id);
                      else next.add(location.id);
                      return next;
                    })
                  }
                  label={location.label}
                  count={(locationCounts[location.id] || 0).toLocaleString("vi-VN")}
                />
              ))}
            </div>
          </SidebarSection>
        </>
      )}

      <Divider className="m-0!" />

      <SidebarSection icon={LandmarkIcon} title="Ranh giới">
        <div className="flex flex-col">
          <LayerToggle
            checked={showCityBoundary}
            onChange={(checked) => useMapSidebarStore.setState({ showCityBoundary: checked })}
            shape="outline"
            color="#64748b"
            label="Thành phố Hải Phòng"
          />
          {!isDot3 && boundaryGroup && (
            <LayerToggle
              checked={showBoundary}
              onChange={setShowBoundary}
              shape="outline"
              color={boundaryGroup.color}
              label={boundaryGroup.label}
            />
          )}
        </div>
      </SidebarSection>

      <Divider className="m-0!" />

      <BasemapSection />
    </>
  );

  const sidebarFooter = (
    <Button
      block
      color="green"
      variant="solid"
      icon={<FileSpreadsheetIcon size={16} />}
      loading={isExporting}
      disabled={isDot3 && !filteredGeojson?.features?.length}
      onClick={handleExportExcel}
    >
      Xuất danh sách camera (.xlsx)
    </Button>
  );

  return (
    <MapSidebarLayout header={sidebarHeader} sidebar={sidebar} footer={sidebarFooter}>
        {(!data || isFetching) && (
          <div className="absolute inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50">
            <Spin
              size="large"
              tip={<span className="text-white font-medium mt-2 block">Đang tải dữ liệu camera...</span>}
            />
          </div>
        )}

        <Map
          ref={mapRef}
          viewport={{
            center: [106.61860442940119, 20.848955740022355],
            zoom: 11,
          }}
          minZoom={1}
          maxZoom={20}
          styles={getBasemapStyles(basemap)}
        >
          <MapControls className={cn(selectedCamera && "lg:right-97!")} position="top-right" showFullscreen showExport showLocate />
          <MapFullscreenTitle subtitle="BẢN ĐỒ CAMERA" />

          {showCityBoundary && haiphongBoundary && (
            <MapGeoJSON id="haiphong-boundary" data={haiphongBoundary} fillPaint={false} linePaint={getCityBoundaryPaint(basemap)} />
          )}

          {loadedActiveGroups.map((boundaryGroup) => (
            <MapGeoJSON
              key={boundaryGroup.id}
              id={`object-group-${boundaryGroup.id}`}
              data={groupGeojsonCache[boundaryGroup.id]}
              promoteId={boundaryGroup.geometry === "area" ? "ma_xa" : undefined}
              interactive={boundaryGroup.geometry === "area"}
              fillPaint={
                boundaryGroup.geometry === "area"
                  ? { "fill-color": boundaryGroup.color, "fill-opacity": 0.28 }
                  : false
              }
              fillHoverPaint={{ "fill-opacity": 0.45 }}
              lineCasingPaint={
                boundaryGroup.geometry === "area"
                  ? {
                      "line-color": "#ffffff",
                      "line-width": ["interpolate", ["linear"], ["zoom"], 9, 3.5, 14, 6],
                      "line-opacity": 0.85,
                    }
                  : undefined
              }
              linePaint={
                boundaryGroup.geometry === "area"
                  ? {
                      "line-color": boundaryGroup.color,
                      "line-width": [
                        "interpolate", ["linear"], ["zoom"],
                        9, ["case", ["boolean", ["feature-state", "hover"], false], 3.5, 2.25],
                        14, ["case", ["boolean", ["feature-state", "hover"], false], 5, 3],
                      ],
                      "line-opacity": 1,
                    }
                  : {
                      "line-color": boundaryGroup.color,
                      "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2, 14, 5],
                      "line-opacity": 0.95,
                    }
              }
              {...(boundaryGroup.geometry === "line"
                ? {
                    labelProperty: "label",
                    symbolLayout: {
                      "text-font": ["Open Sans Regular"],
                      "text-size": ["interpolate", ["linear"], ["zoom"], 9, 10, 14, 14],
                      "text-transform": "uppercase",
                      "symbol-placement": "line",
                    },
                    symbolPaint: { "text-color": "#ffffff", "text-halo-color": "#0f172a", "text-halo-width": 1.5 },
                  }
                : {})}
            />
          ))}

          {groupLabelPoints.map(({ group, points }) => (
            <MapGeoJSON
              key={`${group.id}-labels`}
              id={`object-group-${group.id}-labels`}
              data={points}
              fillPaint={false}
              linePaint={false}
              labelProperty="label"
              symbolLayout={{
                "text-font": ["Open Sans Semibold"],
                "text-size": ["interpolate", ["linear"], ["zoom"], 9, 11, 14, 15],
                "text-transform": "uppercase",
              }}
              symbolPaint={{
                "text-color": "#000000",
                "text-halo-color": "#ffffff",
                "text-halo-width": 2,
              }}
            />
          ))}

          <CameraMapLayers
            geojson={displayGeojson}
            typeColors={typeColors}
            clustered={isDot3}
            onCameraClick={handleCameraSelect}
          />

          <MapContextMenu />

          {showHeadquarters && visibleHeadquarters.map((hq) => (
            <MapMarker
              key={`hq-${hq.id}`}
              longitude={hq.lng}
              latitude={hq.lat}
              onClick={(e) => {
                e.stopPropagation();
                confirmDiscard(() => {
                  setSelectedHQ(hq);
                  setSelectedCameraId(null);
                });
              }}
            >
              <MarkerContent className="z-30 pointer-events-auto">
                <div className="flex flex-col items-center justify-center cursor-pointer group" title={hq.name}>
                  <svg viewBox="0 0 24 24" className="w-6 h-6 transition-transform group-hover:scale-125">
                    <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill="#facc15" stroke="#78350f" strokeWidth="1.2" strokeLinejoin="round" />
                  </svg>
                  {!isDot3 && (
                    <span
                      className="mt-0.5 text-[9px] font-bold text-white whitespace-nowrap max-w-20 truncate"
                      style={{ textShadow: "-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000" }}
                    >
                      {hq.name}
                    </span>
                  )}
                </div>
              </MarkerContent>
            </MapMarker>
          ))}

          {showHeadquarters && selectedHQ && (
            <MapPopup
              longitude={selectedHQ.lng}
              latitude={selectedHQ.lat}
              onClose={() => setSelectedHQ(null)}
              closeButton
              closeOnClick={false}
              className="z-30 w-64 h-fit max-w-[90vw]"
              offset={16}
            >
              <div className="text-zinc-100 w-full flex flex-col gap-2">
                <div className="font-bold border-b border-white/10 pb-1.5 pr-4 flex items-center gap-1.5">
                  <svg viewBox="0 0 24 24" className="w-3 h-3 shrink-0">
                    <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill="#facc15" stroke="#f59e0b" strokeWidth="0.5" />
                  </svg>
                  <span className="text-xs sm:text-sm font-semibold truncate" title={selectedHQ.name}>
                    {selectedHQ.name}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 text-xs">
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-zinc-400">Loại</span>
                    <span className="font-semibold text-purple-300">Trụ sở</span>
                  </div>
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-zinc-400">Toạ độ</span>
                    <span className="font-medium text-zinc-200 text-right text-[10px]">
                      {selectedHQ.lat.toFixed(6)}, {selectedHQ.lng.toFixed(6)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2 pt-1.5 border-t border-white/10 mt-1">
                    <span className="text-zinc-400">Bản đồ</span>
                    <Typography.Link
                      href={`https://www.google.com/maps?q=${selectedHQ.lat},${selectedHQ.lng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-400! hover:text-blue-300! font-semibold inline-flex items-center gap-1 cursor-pointer text-xs"
                      onClick={(e) => { e.stopPropagation(); }}
                    >
                      <svg className="w-3.5 h-3.5 shrink-0 fill-[#EA4335]" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                        <path d="M12 2C8.13 2 5 5.13 5 9C5 14.25 12 22 12 22C12 22 19 14.25 19 9C19 5.13 15.87 2 12 2ZM12 11.5C10.62 11.5 9.5 10.38 9.5 9C9.5 7.62 10.62 6.5 12 6.5C13.38 6.5 14.5 7.62 14.5 9C14.5 10.38 13.38 11.5 12 11.5Z" />
                      </svg>
                      <span className="text-xs">Google Maps</span>
                    </Typography.Link>
                  </div>
                </div>
              </div>
            </MapPopup>
          )}

          {selectedCamera && (
            <MapMarker
              key={`selected-camera-${selectedCamera.properties.id}`}
              longitude={(spreadCoordinates.get(selectedCamera.properties.id) ?? selectedCamera.coordinates)[0]}
              latitude={(spreadCoordinates.get(selectedCamera.properties.id) ?? selectedCamera.coordinates)[1]}
              onClick={(e) => {
                e.stopPropagation();
              }}
            >
              <MarkerContent className="z-40 pointer-events-auto">
                <div
                  className="flex flex-col items-center justify-center cursor-pointer group"
                  onClick={(e) => {
                    e.stopPropagation();
                    window.open(
                      `https://www.google.com/maps?q=${selectedCamera.coordinates[1]},${selectedCamera.coordinates[0]}`,
                      "_blank",
                      "noopener,noreferrer"
                    );
                  }}
                  title="Mở Google Maps"
                >
                  <span className="relative flex h-5 w-5 justify-center items-center">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-yellow-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-5 w-5 bg-yellow-500 border-2 border-white shadow-md items-center justify-center">
                      <EnvironmentOutlined className="text-white text-[10px]" />
                    </span>
                  </span>
                  <span className="mt-1 text-[10px] font-bold text-slate-100 drop-shadow-[0_1.5px_2px_rgba(0,0,0,0.95)] whitespace-nowrap bg-black/60 backdrop-blur-sm px-1.5 py-0.5 rounded border border-white/10 transition-colors group-hover:bg-black/80">
                    {selectedCamera.properties.name}
                  </span>
                </div>
              </MarkerContent>
            </MapMarker>
          )}

          <CameraDetailSidebar
            camera={selectedCamera}
            original={selectedCameraValues}
            onClose={handleCameraClose}
            onDirtyChange={handleCameraDirtyChange}
            onBusyChange={handleCameraBusyChange}
            onReload={handleRefetch}
            onSaved={handleCameraSaved}
            onDeleted={(_id, collection) => {
              isCameraDirtyRef.current = false;
              setData(collection);
            }}
          />

          {/* Legend Panel at bottom-right (đang ẩn: đổi SHOW_LEGEND thành true để hiện lại) */}
          {SHOW_LEGEND && <div
            data-export-overlay="legend"
            data-legend-collapsed={!isLegendOpen}
            className={cn(
              "absolute bottom-4 right-4 z-20 rounded-lg border border-white/10 bg-slate-950/85 backdrop-blur-sm text-slate-200 select-none transition-all duration-300",
              selectedCamera && "lg:right-99",
              isLegendOpen ? "w-72" : "w-auto cursor-pointer hover:bg-slate-900"
            )}
            onClick={!isLegendOpen ? () => setIsLegendOpen(true) : undefined}
          >
            <div className={cn("flex items-center justify-between gap-3 px-3 py-2", isLegendOpen && "border-b border-white/10")}>
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Chú giải</span>
              <div className="flex items-center gap-2">
                {isLegendOpen && (
                  <span className="text-[11px] text-slate-400">
                    <span className="font-semibold text-slate-100 tabular-nums">{(filteredGeojson?.features?.length || 0).toLocaleString("vi-VN")}</span> camera
                  </span>
                )}
                <button
                  type="button"
                  data-legend-toggle="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    setIsLegendOpen((previous) => !previous);
                  }}
                  className="text-slate-400 hover:text-white p-0.5 rounded cursor-pointer"
                  title={isLegendOpen ? "Thu gọn" : "Mở rộng"}
                >
                  {isLegendOpen ? <DownOutlined className="text-[10px]" /> : <UpOutlined className="text-[10px]" />}
                </button>
              </div>
            </div>

            {isLegendOpen && (
              <>
                <div className="flex flex-col py-1">
                  {visibleStats.map(([type, count]) => (
                    <div key={type} className="flex items-center gap-2.5 px-3 py-1">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white"
                        style={{ backgroundColor: typeColors[type] || DEFAULT_COLOR }}
                      />
                      <span className="flex-1 text-xs truncate">{getTypeLabel(type)}</span>
                      <span className="text-xs tabular-nums text-slate-400">{count.toLocaleString("vi-VN")}</span>
                    </div>
                  ))}

                  {showHeadquarters && (
                    <div className="flex items-center gap-2.5 px-3 py-1">
                      <svg viewBox="0 0 24 24" className="w-3 h-3 shrink-0 -mx-px">
                        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill="#facc15" stroke="#78350f" strokeWidth="1.2" strokeLinejoin="round" />
                      </svg>
                      <span className="flex-1 text-xs truncate">Trụ sở</span>
                      <span className="text-xs tabular-nums text-slate-400">{visibleHeadquarters.length}</span>
                    </div>
                  )}

                  {activeGroups.map((group) => (
                    <div key={group.id} className="flex items-center gap-2.5 px-3 py-1">
                      <span
                        className={cn("w-2.5 h-2.5 shrink-0", group.geometry === "area" ? "rounded-sm border-2 border-dashed" : "rounded-full")}
                        style={group.geometry === "area" ? { borderColor: group.color } : { backgroundColor: group.color }}
                      />
                      <span className="flex-1 text-xs truncate">{group.label}</span>
                      <span className="text-xs tabular-nums text-slate-400">{groupGeojsonCache[group.id] ? groupObjectCounts[group.id] || 0 : "…"}</span>
                    </div>
                  ))}
                </div>

                {isDot3 && (
                  <div className="flex flex-col gap-1.5 px-3 py-2 border-t border-white/10">
                    <div className="flex items-center gap-2.5">
                      <svg viewBox="0 0 20 20" className="w-4 h-4 shrink-0 -mx-0.5">
                        <circle cx="10" cy="10" r="9.5" fill="#ffffff" />
                        <circle cx="10" cy="10" r="7.5" fill="none" stroke={CAMERA_TYPE_COLORS["Quan sát"]} strokeWidth="3" />
                        <circle cx="10" cy="10" r="7.5" fill="none" stroke={CAMERA_TYPE_COLORS["AI"]} strokeWidth="3" strokeDasharray="14 33.1" transform="rotate(-90 10 10)" />
                        <circle cx="10" cy="10" r="7.5" fill="none" stroke={CAMERA_TYPE_COLORS["PTZ"]} strokeWidth="3" strokeDasharray="5 42.1" strokeDashoffset="-14" transform="rotate(-90 10 10)" />
                      </svg>
                      <span className="text-[11px] leading-snug text-slate-400">Cụm camera: số ở giữa là tổng, vòng màu theo tỷ lệ từng loại</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>}
        </Map>
    </MapSidebarLayout>
  );
}
