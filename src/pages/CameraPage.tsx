import { App, Badge, Button, Checkbox, Divider, Input, Segmented, Spin, Typography } from "antd";
import { CctvIcon, ClipboardListIcon, FileSpreadsheetIcon, LandmarkIcon, SearchIcon } from "@animateicons/react/lucide";
import React from "react";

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
  LayerLabel,
  MapSidebarLayout,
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
import { exportCamerasToExcel, saveBlob } from "@/libs/cameraExport";
import { useMapSidebarStore } from "@/stores/mapSidebar";

import {
  DownOutlined,
  EnvironmentOutlined,
  UpOutlined,
} from "@ant-design/icons";
import { cn } from "@/libs/tailwind";

const TYPE_COLORS: Record<string, string> = {
  "tốc độ": "#ef4444",
  "AI": "#3b82f6",
  "giám sát": "#10b981",
};

const DEFAULT_COLOR = "#f59e0b";

const LEGEND_BADGE_STYLE: React.CSSProperties = {
  backgroundColor: "rgba(255,255,255,0.15)",
  color: "#f1f5f9",
  boxShadow: "none",
  border: "1px solid rgba(255,255,255,0.1)",
  fontSize: "10px",
  height: "18px",
  lineHeight: "16px",
  minWidth: "24px",
};
// Camera nằm trong bán kính này quanh tuyến đường thì được coi là camera của tuyến.
const ROUTE_BUFFER_METERS = 200;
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

/** Trụ sở công an của từng phường/xã, lấy từ trường tru_so_cong_an ("vĩ độ, kinh độ"). */
function buildPoliceHeadquarters(geojson: GeoJSON.FeatureCollection): IHeadquarter[] {
  return geojson.features.flatMap((feature, index) => {
    const props = feature.properties ?? {};
    const [lat, lng] = String(props.tru_so_cong_an ?? "").split(",").map((part) => Number.parseFloat(part));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const name = `Công an ${String(props.loai ?? "").toLowerCase()} ${props.label}`;
    return [{ id: index, name, lat, lng }];
  });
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
  onCameraClick,
}: {
  geojson: any;
  onCameraClick: (camera: any) => void;
}) {
  const { map, isLoaded } = useMap();

  React.useEffect(() => {
    if (!isLoaded) return;
    if (!map) return;
    if (!geojson) return;

    const sourceId = "cameras-source";
    const layerId = "cameras-layer";

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: geojson,
        generateId: true,
      });
    } else {
      (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
    }

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: "circle",
        source: sourceId,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 3.5, 15, 4],
          "circle-color": [
            "match",
            ["get", "type"],
            "tốc độ",
            TYPE_COLORS["tốc độ"],
            "AI",
            TYPE_COLORS["AI"],
            "giám sát",
            TYPE_COLORS["giám sát"],
            DEFAULT_COLOR,
          ],
          "circle-stroke-width": 1,
          "circle-stroke-color": "#ffffff",
        },
      });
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

    const mouseEnterHandler = () => {
      map.getCanvas().style.cursor = "pointer";
    };

    const mouseLeaveHandler = () => {
      map.getCanvas().style.cursor = "";
    };

    map.on("click", layerId, clickHandler);
    map.on("mouseenter", layerId, mouseEnterHandler);
    map.on("mouseleave", layerId, mouseLeaveHandler);

    return () => {
      try {
        if (map && map.getStyle() && map.getLayer(layerId)) {
          map.off("click", layerId, clickHandler);
          map.off("mouseenter", layerId, mouseEnterHandler);
          map.off("mouseleave", layerId, mouseLeaveHandler);
        }
      } catch (error) {
        // Ignore errors if map or style is already removed
      }
    };
  }, [map, isLoaded, geojson, onCameraClick]);

  return null;
}

export function CameraMapPage() {
  const mapRef = React.useRef<MapRef>(null);
  const { basemap, showCityBoundary } = useMapSidebarStore();
  const { message } = App.useApp();
  const [isExporting, setIsExporting] = React.useState(false);
  const [data, setData] = React.useState<any>(null);
  const [haiphongBoundary, setHaiphongBoundary] = React.useState<any>(null);
  const [searchVal, setSearchVal] = React.useState("");
  const [selectedCamera, setSelectedCamera] = React.useState<any>(null);
  const [isFetching, setIsFetching] = React.useState(false);
  const [showHeadquarters, setShowHeadquarters] = React.useState(true);
  const [selectedHQ, setSelectedHQ] = React.useState<IHeadquarter | null>(null);
  const [headquarters, setHeadquarters] = React.useState<IHeadquarter[]>([]);
  const [hiddenTypes, setHiddenTypes] = React.useState<Set<string>>(new Set());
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
  const checkedAreaGroup = isDot3
    ? loadedActiveGroups.find((group) => group.geometry === "area")
    : undefined;

  // "Khảo sát đợt 2": trụ sở chung. "Khảo sát đợt 3": trụ sở công an của phường/xã loại 1 (nếu được tích).
  const visibleHeadquarters = React.useMemo(() => {
    if (!isDot3) return headquarters;
    if (!checkedAreaGroup) return [];
    return buildPoliceHeadquarters(groupGeojsonCache[checkedAreaGroup.id]);
  }, [isDot3, checkedAreaGroup, groupGeojsonCache, headquarters]);

  const handleSurveyModeChange = React.useCallback((mode: SurveyMode) => {
    setSurveyMode(mode);
    setSelectedHQ(null);
  }, []);

  const handleCameraSelect = React.useCallback((camera: any) => {
    setSelectedCamera(camera);
    if (camera && mapRef.current) {
      mapRef.current.flyTo({
        center: camera.coordinates,
        zoom: 14,
        duration: 1000,
      });
    }
  }, []);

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

  const groupPolygonIndex = React.useMemo(() => {
    if (!isDot3) return null;
    const index = loadedActiveGroups
      .filter((group) => group.geometry === "area")
      .flatMap((group) => buildPolygonIndex(groupGeojsonCache[group.id]));
    return index.length > 0 ? index : null;
  }, [isDot3, loadedActiveGroups.map((group) => group.id).join("|"), groupGeojsonCache]);

  const groupRouteSegments = React.useMemo(() => {
    if (!isDot3) return null;
    const segments = loadedActiveGroups
      .filter((group) => group.geometry === "line")
      .flatMap((group) => buildRouteSegments(groupGeojsonCache[group.id]));
    return segments.length > 0 ? segments : null;
  }, [isDot3, loadedActiveGroups.map((group) => group.id).join("|"), groupGeojsonCache]);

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
      if (map?.getLayer("cameras-layer")) map.moveLayer("cameras-layer");
    });
    return () => cancelAnimationFrame(frame);
  }, [data, groupGeojsonCache, activeGroups, groupLabelPoints]);

  // "Khảo sát đợt 2": mọi camera.
  // "Khảo sát đợt 3": camera trong phường/xã được tích HOẶC cách tuyến đường được tích ≤ ROUTE_BUFFER_METERS.
  const areaFilteredFeatures = React.useMemo(() => {
    const features = data?.features ?? [];
    if (!isDot3) return features;
    if (!groupPolygonIndex && !groupRouteSegments) return [];
    return features.filter((feature: any) => {
      const coordinates = feature.geometry?.coordinates;
      if (!Array.isArray(coordinates)) return false;
      const point = coordinates as [number, number];
      if (groupPolygonIndex && isPointInPolygonIndex(point, groupPolygonIndex)) return true;
      return Boolean(groupRouteSegments && isPointNearRoute(point, groupRouteSegments, ROUTE_BUFFER_METERS));
    });
  }, [data, isDot3, groupPolygonIndex, groupRouteSegments]);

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
      .slice(0, 20)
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
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [areaFilteredFeatures]);

  const headquarterLabel = isDot3 ? "Trụ sở công an" : "Trụ sở";
  const canShowHeadquarters = !isDot3 || Boolean(checkedAreaGroup);
  const visibleStats = stats.filter(([type]) => !hiddenTypes.has(type));

  const sidebar = (
    <>
      <BasemapSection />

      <Divider className="m-0!" />

      <SidebarSection icon={ClipboardListIcon} title="Đợt khảo sát">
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
          <>
            <Checkbox.Group<string> className="flex flex-col gap-2" value={checkedGroupIds} onChange={setCheckedGroupIds}>
              {MAP_OBJECT_GROUPS.map((group) => (
                <Checkbox key={group.id} value={group.id}>
                  <LayerLabel
                    shape={group.geometry === "area" ? "outline" : "line"}
                    color={group.color}
                    label={group.label}
                  />
                </Checkbox>
              ))}
            </Checkbox.Group>
            {isLoadingGroup && <Spin size="small" />}
          </>
        )}
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={LandmarkIcon} title="Địa giới hành chính">
        <Checkbox
          checked={showCityBoundary}
          onChange={(event) => useMapSidebarStore.setState({ showCityBoundary: event.target.checked })}
        >
          Thành phố
        </Checkbox>
        {!isDot3 && boundaryGroup && (
          <Checkbox checked={showBoundary} onChange={(event) => setShowBoundary(event.target.checked)}>
            <LayerLabel
              shape="outline"
              color={boundaryGroup.color}
              label={boundaryGroup.label}
            />
          </Checkbox>
        )}
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={CctvIcon} title="Lớp dữ liệu">
        <Checkbox.Group<string>
          className="flex flex-col gap-2"
          value={stats.filter(([type]) => !hiddenTypes.has(type)).map(([type]) => type)}
          onChange={(values) => setHiddenTypes(new Set(stats.map(([type]) => type).filter((type) => !values.includes(type))))}
        >
          {stats.map(([type]) => (
            <Checkbox key={type} value={type}>
              <LayerLabel color={TYPE_COLORS[type] || DEFAULT_COLOR} label={`Camera ${type}`} />
            </Checkbox>
          ))}
        </Checkbox.Group>
        {canShowHeadquarters && (
          <Checkbox checked={showHeadquarters} onChange={(event) => setShowHeadquarters(event.target.checked)}>
            <LayerLabel color="#facc15" label={headquarterLabel} />
          </Checkbox>
        )}
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={SearchIcon} title="Tìm kiếm">
        <Input.Search
          allowClear
          value={searchVal}
          onChange={(event) => setSearchVal(event.target.value)}
          placeholder="Tên camera, vị trí, ghi chú..."
        />
        {searchVal.trim() && (
          <SidebarSearchResults
            items={searchResults.map((camera: any, index: number) => ({
              key: String(index),
              title: camera.properties.name,
              subtitle: camera.properties.type ? `Camera ${camera.properties.type}` : undefined,
              color: TYPE_COLORS[camera.properties.type] || DEFAULT_COLOR,
            }))}
            onSelect={(key) => handleCameraSelect(searchResults[Number(key)])}
          />
        )}
      </SidebarSection>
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
    <MapSidebarLayout sidebar={sidebar} footer={sidebarFooter}>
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
          maxZoom={16}
          styles={getBasemapStyles(basemap)}
        >
          <MapControls position="top-right" showFullscreen showExport showLocate />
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
            geojson={filteredGeojson}
            onCameraClick={handleCameraSelect}
          />

          {showHeadquarters && visibleHeadquarters.map((hq) => (
            <MapMarker
              key={`hq-${hq.id}`}
              longitude={hq.lng}
              latitude={hq.lat}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedHQ(hq);
                setSelectedCamera(null);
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
              longitude={selectedCamera.coordinates[0]}
              latitude={selectedCamera.coordinates[1]}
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

          {selectedCamera && (
            <MapPopup
              longitude={selectedCamera.coordinates[0]}
              latitude={selectedCamera.coordinates[1]}
              onClose={() => setSelectedCamera(null)}
              closeButton
              closeOnClick={false}
              className="z-30 w-120 h-fit max-w-[90vw]"
              offset={16}
            >
              <div className="text-zinc-100 w-full flex flex-col gap-2">
                <div className="font-bold border-b border-white/10 pb-1.5 pr-4 flex items-center gap-1.5">
                  <div
                    className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                    style={{
                      backgroundColor: TYPE_COLORS[selectedCamera.properties.type] || DEFAULT_COLOR,
                      boxShadow: `0 0 6px ${(TYPE_COLORS[selectedCamera.properties.type] || DEFAULT_COLOR)}80`,
                    }}
                  />
                  <span className="text-xs sm:text-sm font-semibold truncate" title={selectedCamera.properties.name}>
                    {selectedCamera.properties.name}
                  </span>
                </div>

                <div className="flex flex-col gap-2 text-xs max-h-100 overflow-y-auto pr-1">
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-zinc-400">Loại</span>
                    <Badge
                      status="default"
                      text={<span className="text-xs text-white! font-semibold">{selectedCamera.properties.type}</span>}
                      color={TYPE_COLORS[selectedCamera.properties.type] || DEFAULT_COLOR}
                    />
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Hướng</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.direction || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">HT. 33 camera cũ</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.oldSystem || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Mạng</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.network || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Điện/Tủ</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.power || "-"}</span>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-zinc-400">Ghi chú</span>
                    <span className="font-medium text-zinc-200 bg-white/5 p-2 rounded border border-white/5 text-xs leading-normal">
                      {selectedCamera.properties.note || "-"}
                    </span>
                  </div>

                  {selectedCamera.properties.description && (
                    <div className="flex flex-col gap-1">
                      <span className="text-zinc-400">Mô tả chi tiết</span>
                      <span className="font-medium text-zinc-300 bg-white/5 p-2 rounded border border-white/5 text-xs leading-relaxed wrap-break-word whitespace-pre-wrap max-h-36 overflow-y-auto">
                        {selectedCamera.properties.description}
                      </span>
                    </div>
                  )}

                  <div className="flex justify-between items-center gap-2 pt-1.5 border-t border-white/10 mt-1">
                    <span className="text-zinc-400">Bản đồ</span>
                    <Typography.Link
                      href={`https://www.google.com/maps?q=${selectedCamera.coordinates[1]},${selectedCamera.coordinates[0]}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-400! hover:text-blue-300! font-semibold inline-flex items-center gap-1 cursor-pointer text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <svg
                        className="w-3.5 h-3.5 shrink-0 fill-[#EA4335]"
                        viewBox="0 0 24 24"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <path d="M12 2C8.13 2 5 5.13 5 9C5 14.25 12 22 12 22C12 22 19 14.25 19 9C19 5.13 15.87 2 12 2ZM12 11.5C10.62 11.5 9.5 10.38 9.5 9C9.5 7.62 10.62 6.5 12 6.5C13.38 6.5 14.5 7.62 14.5 9C14.5 10.38 13.38 11.5 12 11.5Z" />
                      </svg>
                      <span className="text-xs">Google Maps</span>
                    </Typography.Link>
                  </div>
                </div>
              </div>
            </MapPopup>
          )}

          {/* Legend Panel at bottom-right */}
          <div
            data-export-overlay="legend"
            data-legend-collapsed={!isLegendOpen}
            className={cn(
              "absolute bottom-4 right-4 z-20 bg-black/50 text-white backdrop-blur-md border border-white/15 shadow-2xl rounded-xl text-xs font-sans leading-relaxed select-none transition-all duration-300",
              isLegendOpen ? "w-72 p-4" : "w-auto px-3 py-1.5 cursor-pointer hover:bg-black/75"
            )}
            onClick={!isLegendOpen ? () => setIsLegendOpen(true) : undefined}
          >
            <div
              className={cn(
                "flex items-center justify-between font-bold text-xs uppercase tracking-wider text-white",
                isLegendOpen && "border-b border-white/20 pb-1.5 mb-2.5"
              )}
            >
              <div className="flex items-center gap-1.5">
                <span>CHÚ GIẢI</span>
              </div>
              <button
                type="button"
                data-legend-toggle="true"
                onClick={(event) => {
                  event.stopPropagation();
                  setIsLegendOpen((previous) => !previous);
                }}
                className="text-slate-300 hover:text-white p-0.5 rounded transition-colors ml-2 cursor-pointer"
                title={isLegendOpen ? "Thu gọn" : "Mở rộng"}
              >
                {isLegendOpen ? <DownOutlined className="text-[10px]" /> : <UpOutlined className="text-[10px]" />}
              </button>
            </div>
            {isLegendOpen && (
              <div className="flex flex-col gap-2">
                {visibleStats.map(([type, count]) => (
                  <div key={type} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <div
                        className="w-3 h-3 rounded-full border border-white/40 shrink-0 shadow-sm"
                        style={{ backgroundColor: TYPE_COLORS[type] || DEFAULT_COLOR }}
                      />
                      <span className="text-[11px] font-medium truncate text-slate-100">{type}</span>
                    </div>
                    <Badge count={count} overflowCount={99999} style={LEGEND_BADGE_STYLE} />
                  </div>
                ))}

                {canShowHeadquarters && showHeadquarters && (
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <svg viewBox="0 0 24 24" className="w-3 h-3 shrink-0">
                        <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill="#facc15" stroke="#f59e0b" strokeWidth="0.5" />
                      </svg>
                      <span className="text-[11px] font-medium truncate text-slate-100">{headquarterLabel}</span>
                    </div>
                    <Badge count={visibleHeadquarters.length} showZero overflowCount={99999} style={LEGEND_BADGE_STYLE} />
                  </div>
                )}

                {activeGroups.map((group) => (
                  <div key={group.id} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <div
                        className={cn("w-3 h-3 shrink-0", group.geometry === "area" ? "rounded-sm border-2 border-dashed" : "rounded-full")}
                        style={group.geometry === "area" ? { borderColor: group.color } : { backgroundColor: group.color }}
                      />
                      <span className="text-[11px] font-medium truncate text-slate-100">{group.label}</span>
                    </div>
                    <Badge
                      count={groupGeojsonCache[group.id] ? groupObjectCounts[group.id] || 0 : "…"}
                      showZero
                      overflowCount={99999}
                      style={LEGEND_BADGE_STYLE}
                    />
                  </div>
                ))}

                <div className="flex items-center justify-between border-t border-white/10 pt-2 mt-1">
                  <div className="flex items-center gap-2 truncate">
                    <div className="w-3 h-3 rounded-full border border-white/40 shrink-0 shadow-sm bg-white/25" />
                    <span className="text-[11px] font-bold text-slate-100 truncate">Tổng số</span>
                  </div>
                  <Badge
                    count={filteredGeojson?.features?.length || 0}
                    showZero
                    overflowCount={99999}
                    style={{ ...LEGEND_BADGE_STYLE, backgroundColor: "rgba(255, 255, 255, 0.25)", fontWeight: "bold" }}
                  />
                </div>
              </div>
            )}
          </div>
        </Map>
    </MapSidebarLayout>
  );
}
