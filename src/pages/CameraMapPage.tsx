import { Badge, ConfigProvider, Input, Select, Spin, Switch, Typography } from "antd";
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
  AREA_FILES,
  DIA_BAN_NAME_MAP,
  fetchCamerasGeoJson,
  fetchGeoJson,
  fetchHaiphongGeoJson,
  fetchHeadquarters,
  IHeadquarter,
  SATELLITE_MAP_STYLE,
} from "@/libs/cdn";
import { cn } from "@/libs/tailwind";
import {
  CAMERA_CLUSTER_PROPERTIES,
  CAMERA_TYPE_COLORS,
  CAMERA_TYPE_ORDER,
  CLUSTER_IMAGE_EXPRESSION,
  registerClusterImageHandler,
} from "@/libs/cameraCluster";

import {
  EnvironmentOutlined,
  SearchOutlined
} from "@ant-design/icons";

const TYPE_COLORS = CAMERA_TYPE_COLORS;

const TYPE_LABELS: Record<string, string> = {
  "AI": "Camera AI phạt nguội",
  "Quan sát": "Camera quan sát cố định",
  "Tốc độ": "Camera tốc độ",
  "PTZ": "Camera PTZ",
};

const TYPE_ORDER = CAMERA_TYPE_ORDER;

const DEFAULT_COLOR = "#f59e0b";
const HQ_COLOR = "#a855f7";

function isPointInRing(point: [number, number], ring: [number, number][]): boolean {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function isPointInPolygon(point: [number, number], polygonCoords: [number, number][][]): boolean {
  if (!polygonCoords || polygonCoords.length === 0) return false;
  if (!isPointInRing(point, polygonCoords[0])) return false;
  for (let i = 1; i < polygonCoords.length; i++) {
    if (isPointInRing(point, polygonCoords[i])) return false;
  }
  return true;
}

function isPointInMultiPolygon(point: [number, number], multiPolygonCoords: [number, number][][][]): boolean {
  if (!multiPolygonCoords) return false;
  for (const polygonCoords of multiPolygonCoords) {
    if (isPointInPolygon(point, polygonCoords)) return true;
  }
  return false;
}

function isPointInGeoJSON(point: [number, number], geojson: any): boolean {
  if (!geojson || !point) return false;
  const features = geojson.type === "FeatureCollection" ? geojson.features : [geojson];
  for (const feature of features) {
    const geom = feature.geometry;
    if (!geom) continue;
    if (geom.type === "Polygon") {
      if (isPointInPolygon(point, geom.coordinates)) return true;
    } else if (geom.type === "MultiPolygon") {
      if (isPointInMultiPolygon(point, geom.coordinates)) return true;
    }
  }
  return false;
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
    const clusterLayerId = "cameras-cluster-layer";

    registerClusterImageHandler(map);

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: geojson,
        cluster: true,
        clusterMaxZoom: 13,
        clusterRadius: 45,
        clusterProperties: CAMERA_CLUSTER_PROPERTIES as any,
      });
    } else {
      (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
    }

    if (!map.getLayer(clusterLayerId)) {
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

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: "circle",
        source: sourceId,
        filter: ["!", ["has", "point_count"]],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 4, 15, 6],
          "circle-color": [
            "match",
            ["get", "type"],
            "AI",
            TYPE_COLORS["AI"],
            "Quan sát",
            TYPE_COLORS["Quan sát"],
            "Tốc độ",
            TYPE_COLORS["Tốc độ"],
            "PTZ",
            TYPE_COLORS["PTZ"],
            DEFAULT_COLOR,
          ],
          "circle-stroke-width": ["case", ["get", "approximate"], 2, 1],
          "circle-stroke-color": ["case", ["get", "approximate"], "#facc15", "#ffffff"],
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

    const clusterClickHandler = async (e: any) => {
      const feature = e.features?.[0];
      if (!feature) return;
      const source = map.getSource(sourceId) as maplibregl.GeoJSONSource;
      const expansionZoom = await source.getClusterExpansionZoom(feature.properties.cluster_id);
      map.easeTo({
        center: feature.geometry.coordinates,
        zoom: Math.min(expansionZoom, 14),
        duration: 600,
      });
    };

    map.on("click", layerId, clickHandler);
    map.on("mouseenter", layerId, mouseEnterHandler);
    map.on("mouseleave", layerId, mouseLeaveHandler);
    map.on("click", clusterLayerId, clusterClickHandler);
    map.on("mouseenter", clusterLayerId, mouseEnterHandler);
    map.on("mouseleave", clusterLayerId, mouseLeaveHandler);

    return () => {
      try {
        if (map && map.getStyle() && map.getLayer(layerId)) {
          map.off("click", layerId, clickHandler);
          map.off("mouseenter", layerId, mouseEnterHandler);
          map.off("mouseleave", layerId, mouseLeaveHandler);
          map.off("click", clusterLayerId, clusterClickHandler);
          map.off("mouseenter", clusterLayerId, mouseEnterHandler);
          map.off("mouseleave", clusterLayerId, mouseLeaveHandler);
        }
      } catch (error) {
        // Ignore errors if map or style is already removed
      }
    };
  }, [map, isLoaded, geojson, onCameraClick]);

  return null;
}

const HQ_LABEL_MIN_ZOOM = 13;

function ZoomWatcher({ onZoomChange }: { onZoomChange: (zoom: number) => void }) {
  const { map, isLoaded } = useMap();

  React.useEffect(() => {
    if (!isLoaded) return;
    if (!map) return;
    const zoomHandler = () => onZoomChange(map.getZoom());
    zoomHandler();
    map.on("zoom", zoomHandler);
    return () => {
      map.off("zoom", zoomHandler);
    };
  }, [map, isLoaded, onZoomChange]);

  return null;
}

export function CameraMapPage() {
  const mapRef = React.useRef<MapRef>(null);
  const [data, setData] = React.useState<any>(null);
  const [haiphongBoundary, setHaiphongBoundary] = React.useState<any>(null);
  const [searchVal, setSearchVal] = React.useState("");
  const [selectedCamera, setSelectedCamera] = React.useState<any>(null);
  const [isFetching, setIsFetching] = React.useState(false);
  const [showHeadquarters, setShowHeadquarters] = React.useState(true);
  const [selectedHQ, setSelectedHQ] = React.useState<IHeadquarter | null>(null);
  const [headquarters, setHeadquarters] = React.useState<IHeadquarter[]>([]);
  const [hiddenTypes, setHiddenTypes] = React.useState<Set<string>>(new Set());
  const [selectedDiaBan, setSelectedDiaBan] = React.useState<string | null>(null);
  const [diaBanBoundary, setDiaBanBoundary] = React.useState<any>(null);
  const [isLoadingDiaBan, setIsLoadingDiaBan] = React.useState(false);
  const [showHqLabels, setShowHqLabels] = React.useState(false);

  const handleZoomChange = React.useCallback((zoom: number) => {
    setShowHqLabels(zoom >= HQ_LABEL_MIN_ZOOM);
  }, []);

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

  React.useEffect(() => {
    if (!selectedDiaBan) {
      setDiaBanBoundary(null);
      return;
    }

    setIsLoadingDiaBan(true);
    fetchGeoJson("DiaBan", selectedDiaBan)
      .then((res) => {
        setDiaBanBoundary(res);
        const bounds = getGeoJSONBounds(res);
        if (bounds && mapRef.current) {
          mapRef.current.fitBounds(bounds, { padding: 60, duration: 1000 });
        }
      })
      .catch((err) => {
        console.error(`Failed to load DiaBan GeoJSON for ${selectedDiaBan}`, err);
      })
      .finally(() => {
        setIsLoadingDiaBan(false);
      });
  }, [selectedDiaBan]);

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

  const areaFilteredFeatures = React.useMemo(() => {
    if (!data) return [];
    let features = data.features;
    if (selectedDiaBan && diaBanBoundary) {
      features = features.filter((f: any) => {
        if (!f.geometry || !f.geometry.coordinates) return false;
        return isPointInGeoJSON(f.geometry.coordinates as [number, number], diaBanBoundary);
      });
    }
    return features;
  }, [data, selectedDiaBan, diaBanBoundary]);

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
        const ward = f.properties.ward || "";
        const description = f.properties.description || "";
        return (
          name.toLowerCase().includes(lowerSearch) ||
          note.toLowerCase().includes(lowerSearch) ||
          ward.toLowerCase().includes(lowerSearch) ||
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
        const ward = f.properties.ward || "";
        const description = f.properties.description || "";
        return (
          name.toLowerCase().includes(lowerSearch) ||
          note.toLowerCase().includes(lowerSearch) ||
          ward.toLowerCase().includes(lowerSearch) ||
          description.toLowerCase().includes(lowerSearch)
        );
      })
      .slice(0, 5)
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
    const orderedTypes = [...TYPE_ORDER, ...Object.keys(counts).filter((type) => !TYPE_ORDER.includes(type))];
    return orderedTypes.map((type) => [type, counts[type] || 0] as [string, number]);
  }, [areaFilteredFeatures]);

  return (
    <div className="relative w-full h-[calc(100vh-64px)] flex overflow-hidden">
      <div className="flex-1 w-full h-full relative">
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
          styles={{
        light: SATELLITE_MAP_STYLE as any,
            dark: SATELLITE_MAP_STYLE as any,
          }}
        >
          <MapControls position="top-right" showFullscreen showExport />
          <MapFullscreenTitle subtitle="BẢN ĐỒ CAMERA" />

          {haiphongBoundary && (
            <MapGeoJSON
              id="haiphong-boundary"
              data={haiphongBoundary}
              fillPaint={false}
              linePaint={{
                "line-color": "#3b82f6",
                "line-width": 3,
                "line-opacity": 1,
              }}
            />
          )}

          {diaBanBoundary && (
            <MapGeoJSON
              id="selected-diaban-boundary"
              data={diaBanBoundary}
              fillPaint={{
                "fill-color": "#f59e0b",
                "fill-opacity": 0.18,
              }}
              linePaint={{
                "line-color": "#f59e0b",
                "line-width": 3,
                "line-opacity": 0.95,
              }}
            />
          )}

          <ZoomWatcher onZoomChange={handleZoomChange} />

          <CameraMapLayers
            geojson={filteredGeojson}
            onCameraClick={handleCameraSelect}
          />

          {showHeadquarters && headquarters.map((hq) => (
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
                  {showHqLabels && (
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

          {selectedHQ && (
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
                      text={<span className="text-xs text-white! font-semibold">{TYPE_LABELS[selectedCamera.properties.type] || selectedCamera.properties.type}</span>}
                      color={TYPE_COLORS[selectedCamera.properties.type] || DEFAULT_COLOR}
                    />
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Hướng</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.direction || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Nhóm vị trí</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.group || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Xã, phường</span>
                    <span className="font-medium text-zinc-100 text-right">
                      {selectedCamera.properties.ward || "-"}
                      {selectedCamera.properties.adminLevel ? ` (${selectedCamera.properties.adminLevel})` : ""}
                    </span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Mã cột dùng chung</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.sharedPole || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Loại theo khảo sát</span>
                    <span className="font-medium text-zinc-100 text-right">{selectedCamera.properties.surveyType || "-"}</span>
                  </div>

                  <div className="flex justify-between items-start gap-2">
                    <span className="text-zinc-400 shrink-0">Toạ độ</span>
                    <span className={cn("font-medium text-right", selectedCamera.properties.approximate ? "text-yellow-300" : "text-zinc-100")}>
                      {selectedCamera.coordinates[1].toFixed(5)}, {selectedCamera.coordinates[0].toFixed(5)}
                      {selectedCamera.properties.approximate ? " (gần đúng)" : ""}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="text-zinc-400">Ghi chú</span>
                    <span className="font-medium text-zinc-200 bg-white/5 p-2 rounded border border-white/5 text-xs leading-normal">
                      {selectedCamera.properties.note || "-"}
                    </span>
                  </div>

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

          <div className="absolute top-4 left-4 z-10 w-80 max-w-[calc(100vw-2rem)] flex flex-col gap-3">
            <div className="bg-black/50 backdrop-blur-md border border-white/15 shadow-2xl rounded-xl p-3 relative flex flex-col gap-2.5">
              <div className="flex flex-col gap-1">
                <div className="text-[11px] font-semibold text-slate-300">
                  ĐỊA BÀN QUẢN LÝ
                </div>
                <ConfigProvider
                  theme={{
                    token: {
                      colorText: "#ffffff",
                      colorTextPlaceholder: "#cbd5e1",
                      colorIcon: "#cbd5e1",
                      colorBgElevated: "#0f172a",
                      colorBgContainer: "transparent",
                    },
                  }}
                >
                  <div className="w-full bg-black/40! border border-white/10! hover:border-white/20! rounded-lg overflow-hidden flex items-center transition-colors">
                    <Select
                      allowClear
                      variant="borderless"
                      placeholder="Tất cả địa bàn (Hải Phòng)"
                      value={selectedDiaBan}
                      onChange={(val) => setSelectedDiaBan(val || null)}
                      loading={isLoadingDiaBan}
                      className="w-full text-xs text-white! [&_.ant-select-selector]:rounded-lg! [&_.ant-select-selection-item]:text-white! [&_.ant-select-selection-placeholder]:text-slate-300! [&_.ant-select-arrow]:text-slate-300! [&_.ant-select-clear]:text-slate-300!"
                      popupClassName="[&_.ant-select-item]:text-slate-200! [&_.ant-select-item-option-selected]:bg-blue-600/40! [&_.ant-select-item-option-selected]:text-white! [&_.ant-select-item-option-active]:bg-white/10! [&_.ant-select-item-option-active]:text-white! bg-slate-900/95! backdrop-blur-md! border! border-white/15!"
                      options={[
                        { value: "", label: "Tất cả địa bàn (Hải Phòng)" },
                        ...AREA_FILES.map((id) => ({
                          value: id,
                          label: DIA_BAN_NAME_MAP[id] || id,
                        })),
                      ]}
                    />
                  </div>
                </ConfigProvider>
              </div>

              <Input
                allowClear
                value={searchVal}
                onChange={(e) => {
                  setSearchVal(e.target.value);
                }}
                placeholder="Tìm kiếm camera..."
                className="bg-black/40! border-white/10! hover:border-white/20! focus:border-blue-500! text-white! text-xs py-1.5 px-3 rounded-lg [&_input]:text-white! [&_input::placeholder]:text-slate-300! [&_.ant-input-clear-icon]:text-slate-300!"
                prefix={<SearchOutlined className="text-slate-300 mr-1 text-[13px]" />}
              />

              {searchResults.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1 bg-black/75 backdrop-blur-lg border border-white/15 shadow-2xl rounded-xl overflow-hidden z-20 flex flex-col max-h-60 overflow-y-auto">
                  {searchResults.map((camera: any) => (
                    <div
                      key={`search-res-${camera.properties.id}`}
                      onClick={() => {
                        handleCameraSelect(camera);
                        setSearchVal("");
                      }}
                      className="px-3.5 py-2 hover:bg-white/10 cursor-pointer flex flex-col gap-0.5 border-b border-white/5 last:border-0 transition-colors"
                    >
                      <div className="text-slate-100 font-medium text-xs truncate">
                        {camera.properties.name}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: TYPE_COLORS[camera.properties.type] || DEFAULT_COLOR }}
                        />
                        <span className="text-slate-400 text-[10px] uppercase font-semibold">
                          {TYPE_LABELS[camera.properties.type] || camera.properties.type}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Legend Panel at bottom-right */}
          <div className="absolute bottom-4 right-4 z-20 bg-black/50 text-white backdrop-blur-md border border-white/15 shadow-2xl rounded-xl p-4 text-xs font-sans leading-relaxed w-72">
            <div className="font-bold text-xs uppercase tracking-wider text-white border-b border-white/20 pb-1.5 mb-2.5 flex items-center gap-1.5">
              <span className="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
              CHÚ GIẢI
            </div>
            <div className="flex flex-col gap-2">
              {stats.map(([type, count]) => {
                const color = TYPE_COLORS[type] || DEFAULT_COLOR;
                const visible = !hiddenTypes.has(type);
                return (
                  <div key={type} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate">
                      <div
                        className="w-3 h-3 rounded-full border border-white/40 shrink-0 shadow-sm transition-opacity"
                        style={{ backgroundColor: color, opacity: visible ? 1 : 0.3 }}
                      />
                      <span className={cn("text-[11px] font-medium truncate transition-opacity", visible ? "text-slate-100" : "text-slate-400")}>{TYPE_LABELS[type] || type}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        count={count}
                        overflowCount={99999}
                        style={{
                          backgroundColor: visible ? "rgba(255,255,255,0.15)" : "rgba(255,255,255,0.05)",
                          color: visible ? "#f1f5f9" : "#64748b",
                          boxShadow: "none",
                          border: "1px solid rgba(255,255,255,0.1)",
                          fontSize: "10px",
                          height: "18px",
                          lineHeight: "16px",
                          minWidth: "24px",
                        }}
                      />
                      <Switch
                        size="small"
                        checked={visible}
                        onChange={(checked) => {
                          setHiddenTypes((prev) => {
                            const next = new Set(prev);
                            if (checked) next.delete(type);
                            else next.add(type);
                            return next;
                          });
                        }}
                        style={{ backgroundColor: visible ? color : undefined }}
                      />
                    </div>
                  </div>
                );
              })}

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 truncate">
                  <svg viewBox="0 0 24 24" className="w-3 h-3 shrink-0" style={{ opacity: showHeadquarters ? 1 : 0.3 }}>
                    <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill="#facc15" stroke="#f59e0b" strokeWidth="0.5" />
                  </svg>
                  <span className={`text-[11px] font-medium truncate transition-opacity ${showHeadquarters ? "text-slate-100" : "text-slate-400"}`}>Trụ sở</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge
                    count={headquarters.length}
                    overflowCount={99999}
                    style={{
                      backgroundColor: showHeadquarters ? `${HQ_COLOR}33` : "rgba(255,255,255,0.05)",
                      color: showHeadquarters ? "#d8b4fe" : "#64748b",
                      boxShadow: "none",
                      border: `1px solid ${showHeadquarters ? HQ_COLOR + "66" : "rgba(255,255,255,0.1)"}`,
                      fontSize: "10px",
                      height: "18px",
                      lineHeight: "16px",
                      minWidth: "24px",
                    }}
                  />
                  <Switch
                    size="small"
                    checked={showHeadquarters}
                    onChange={setShowHeadquarters}
                    style={{ backgroundColor: showHeadquarters ? HQ_COLOR : undefined }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div
                  className="w-3 h-3 rounded-full shrink-0 shadow-sm"
                  style={{ background: `conic-gradient(${TYPE_COLORS["AI"]} 0 30%, ${TYPE_COLORS["Quan sát"]} 30% 80%, ${TYPE_COLORS["Tốc độ"]} 80% 90%, ${TYPE_COLORS["PTZ"]} 90% 100%)` }}
                />
                <span className="text-[11px] font-medium text-slate-300 truncate">Cụm điểm: màu theo tỷ lệ loại camera</span>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-2 mt-1">
                <div className="flex items-center gap-2 truncate">
                  <div className="w-3 h-3 rounded-full border border-white/40 shrink-0 shadow-sm bg-white/25" />
                  <span className="text-[11px] font-bold text-slate-100 truncate">Tổng số</span>
                </div>
                <Badge
                  count={areaFilteredFeatures?.length || 0}
                  overflowCount={99999}
                  style={{
                    backgroundColor: "rgba(255, 255, 255, 0.25)",
                    color: "#ffffff",
                    boxShadow: "none",
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                    fontSize: "10px",
                    fontWeight: "bold",
                    height: "18px",
                    lineHeight: "16px",
                    minWidth: "24px",
                  }}
                />
              </div>
            </div>
          </div>
        </Map>
      </div>
    </div>
  );
}
