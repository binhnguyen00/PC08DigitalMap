import {
  Badge,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Divider,
  Flex,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from "antd";
import { AnchorIcon, LandmarkIcon, SearchIcon, UsersIcon, WaypointsIcon } from "@animateicons/react/lucide";
import React from "react";

import {
  Map,
  MapControls,
  MapFullscreenTitle,
  MapGeoJSON,
  MapMarker,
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
import { IBenBaiProperties } from "@/interfaces";
import {
  fetchBenBaiGeoJson,
  fetchHaiphongGeoJson,
  fetchTuyenSongGeoJson,
  getBasemapStyles,
  getCityBoundaryPaint,
} from "@/libs/data";
import { cn } from "@/libs/tailwind";
import { useMapSidebarStore } from "@/stores/mapSidebar";

import {
  DownOutlined,
  EnvironmentOutlined,
  ExportOutlined,
  PhoneOutlined,
  UpOutlined,
} from "@ant-design/icons";

interface ISelectedBenBai {
  properties: IBenBaiProperties;
  coordinates: [number, number];
}

const TEAMS = [
  { id: "Bạch Đằng", label: "Trạm CSĐT Bạch Đằng", color: "#a11d61" },
  { id: "ĐT1", label: "Đội CSĐT số 1 (ĐT1)", color: "#1b56a4" },
  { id: "ĐT2", label: "Đội CSĐT số 2 (ĐT2)", color: "#16764e" },
  { id: "Chưa gán đơn vị", label: "Chưa gán đơn vị", color: "#64748b" },
];

const RIVER_TEAMS = [
  { id: "Bạch Đằng", label: "Trạm CSĐT Bạch Đằng", color: "#a11d61" },
  { id: "ĐT1", label: "Đội CSĐT số 1", color: "#1b56a4" },
  { id: "ĐT2", label: "Đội CSĐT số 2", color: "#16764e" },
];

const DEFAULT_COLOR = "#64748b";

const TEAM_COLORS: Record<string, string> = Object.fromEntries(
  TEAMS.map((team) => [team.id, team.color])
);

const PERMIT_COLORS: Record<string, string> = {
  "Có phép": "#10b981",
  "Không phép": "#ef4444",
  "Hết phép": "#f59e0b",
  "Không xác định": "#94a3b8",
};

const PERMIT_STATUSES = [
  { id: "Có phép", label: "Có phép", color: PERMIT_COLORS["Có phép"] },
  { id: "Không phép", label: "Không phép", color: PERMIT_COLORS["Không phép"] },
  { id: "Hết phép", label: "Hết phép", color: PERMIT_COLORS["Hết phép"] },
  { id: "Không xác định", label: "Không xác định", color: PERMIT_COLORS["Không xác định"] },
];

const STATUS_COLORS: Record<string, string> = {
  "Đang hoạt động": "#10b981",
  "Dừng hoạt động": "#ef4444",
  "Không xác định": "#94a3b8",
};

function TuyenSongMapLayers({ geojson }: { geojson: any }) {
  const { map, isLoaded } = useMap();

  React.useEffect(() => {
    if (!isLoaded || !map || !geojson) return;

    const sourceId = "tuyensong-source";
    const casingLayerId = "tuyensong-casing-layer";
    const lineLayerId = "tuyensong-line-layer";
    const labelLayerId = "tuyensong-label-layer";
    const beforeLayerId = map.getLayer("benbai-layer") ? "benbai-layer" : undefined;

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: geojson,
        generateId: true,
      });
    } else {
      (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
    }

    const lineColorExpression = [
      "match",
      ["get", "managementTeam"],
      "Bạch Đằng",
      TEAM_COLORS["Bạch Đằng"],
      "ĐT1",
      TEAM_COLORS["ĐT1"],
      "ĐT2",
      TEAM_COLORS["ĐT2"],
      DEFAULT_COLOR,
    ];

    const casingWidthExpression = [
      "interpolate",
      ["linear"],
      ["zoom"],
      8,
      4.5,
      11,
      6.5,
      14,
      9,
    ];

    const lineWidthExpression = [
      "interpolate",
      ["linear"],
      ["zoom"],
      8,
      2.5,
      11,
      4,
      14,
      6,
    ];

    if (!map.getLayer(casingLayerId)) {
      map.addLayer(
        {
          id: casingLayerId,
          type: "line",
          source: sourceId,
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": "#ffffff",
            "line-width": casingWidthExpression as any,
            "line-opacity": 0.9,
          },
        },
        beforeLayerId
      );
    } else {
      map.setPaintProperty(casingLayerId, "line-width", casingWidthExpression);
    }

    if (!map.getLayer(lineLayerId)) {
      map.addLayer(
        {
          id: lineLayerId,
          type: "line",
          source: sourceId,
          layout: {
            "line-cap": "round",
            "line-join": "round",
          },
          paint: {
            "line-color": lineColorExpression as any,
            "line-width": lineWidthExpression as any,
            "line-opacity": 1,
          },
        },
        beforeLayerId
      );
    } else {
      map.setPaintProperty(lineLayerId, "line-color", lineColorExpression);
      map.setPaintProperty(lineLayerId, "line-width", lineWidthExpression);
    }

    if (!map.getLayer(labelLayerId)) {
      map.addLayer(
        {
          id: labelLayerId,
          type: "symbol",
          source: sourceId,
          layout: {
            "symbol-placement": "line",
            "text-field": ["coalesce", ["get", "name"], ""],
            "text-font": ["Open Sans Semibold"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 9, 10, 12, 12, 15, 14],
            "text-keep-upright": true,
            "text-max-angle": 45,
            "symbol-spacing": 280,
          },
          paint: {
            "text-color": lineColorExpression as any,
            "text-halo-color": "#ffffff",
            "text-halo-width": 2,
          },
        },
        beforeLayerId
      );
    } else {
      map.setPaintProperty(labelLayerId, "text-color", lineColorExpression);
    }
  }, [map, isLoaded, geojson]);

  return null;
}

function BenBaiMapLayers({
  geojson,
  onBenBaiClick,
}: {
  geojson: any;
  onBenBaiClick: (benBai: ISelectedBenBai) => void;
}) {
  const { map, isLoaded } = useMap();

  React.useEffect(() => {
    if (!isLoaded || !map || !geojson) return;

    const sourceId = "benbai-source";
    const layerId = "benbai-layer";

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: geojson,
        generateId: true,
      });
    } else {
      (map.getSource(sourceId) as maplibregl.GeoJSONSource).setData(geojson);
    }

    const circleColorExpression = [
      "match",
      ["get", "permitStatus"],
      "Có phép",
      PERMIT_COLORS["Có phép"],
      "Không phép",
      PERMIT_COLORS["Không phép"],
      "Hết phép",
      PERMIT_COLORS["Hết phép"],
      "Không xác định",
      PERMIT_COLORS["Không xác định"],
      DEFAULT_COLOR,
    ];

    if (!map.getLayer(layerId)) {
      map.addLayer({
        id: layerId,
        type: "circle",
        source: sourceId,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 4.5, 15, 7],
          "circle-color": circleColorExpression as any,
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ffffff",
        },
      });
    } else {
      map.setPaintProperty(layerId, "circle-color", circleColorExpression);
      map.setPaintProperty(layerId, "circle-radius", ["interpolate", ["linear"], ["zoom"], 10, 4.5, 15, 7]);
    }

    const clickHandler = (event: any) => {
      if (event.features && event.features.length > 0) {
        const feature = event.features[0];
        onBenBaiClick({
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
  }, [map, isLoaded, geojson, onBenBaiClick]);

  return null;
}

export function WaterwaysPage() {
  const mapRef = React.useRef<MapRef>(null);
  const { basemap, showCityBoundary } = useMapSidebarStore();
  const [data, setData] = React.useState<any>(null);
  const [tuyenSongData, setTuyenSongData] = React.useState<any>(null);
  const [haiphongBoundary, setHaiphongBoundary] = React.useState<any>(null);
  const [searchValue, setSearchValue] = React.useState("");
  const [selectedBenBai, setSelectedBenBai] = React.useState<ISelectedBenBai | null>(null);
  const [isModalOpen, setIsModalOpen] = React.useState(false);
  const [selectedTeam, setSelectedTeam] = React.useState<string | null>(null);
  const [hiddenPermitStatuses, setHiddenPermitStatuses] = React.useState<Set<string>>(new Set());
  const [hiddenRiverTeams, setHiddenRiverTeams] = React.useState<Set<string>>(new Set());
  const [isLegendOpen, setIsLegendOpen] = React.useState(true);

  React.useEffect(() => {
    fetchBenBaiGeoJson()
      .then((response) => {
        setData(response);
      })
      .catch((error) => {
        console.error("Failed to load BenBai GeoJSON", error);
      });

    fetchTuyenSongGeoJson()
      .then((response) => {
        setTuyenSongData(response);
      })
      .catch((error) => {
        console.error("Failed to load TuyenSong GeoJSON", error);
      });

    fetchHaiphongGeoJson()
      .then((response) => {
        setHaiphongBoundary(response);
      })
      .catch((error) => {
        console.error("Failed to load Hải Phòng boundary GeoJSON", error);
      });
  }, []);

  const handleBenBaiClick = React.useCallback((benBai: ISelectedBenBai) => {
    setSelectedBenBai(benBai);
    setIsModalOpen(true);
  }, []);

  const teamFilteredFeatures = React.useMemo(() => {
    if (!data) return [];
    if (!selectedTeam) return data.features;
    return data.features.filter((feature: any) => feature.properties.managementTeam === selectedTeam);
  }, [data, selectedTeam]);

  const filteredGeojson = React.useMemo(() => {
    if (!data) return null;
    let features = teamFilteredFeatures;
    if (hiddenPermitStatuses.size > 0) {
      features = features.filter((feature: any) => {
        const status = feature.properties.permitStatus || "Không xác định";
        return !hiddenPermitStatuses.has(status);
      });
    }
    return { ...data, features };
  }, [data, teamFilteredFeatures, hiddenPermitStatuses]);

  const filteredTuyenSongGeojson = React.useMemo(() => {
    if (!tuyenSongData) return null;
    const features = (tuyenSongData.features || []).filter((feature: any) => {
      const teamId = feature.properties?.managementTeam || "Chưa gán đơn vị";
      if (selectedTeam && teamId !== selectedTeam) return false;
      if (hiddenRiverTeams.has(teamId)) return false;
      return true;
    });
    return {
      ...tuyenSongData,
      features,
    };
  }, [tuyenSongData, selectedTeam, hiddenRiverTeams]);

  const riverTeamStats = React.useMemo(() => {
    const riverNamesByTeam: Record<string, Set<string>> = {};
    for (const feature of tuyenSongData?.features || []) {
      const teamId = feature.properties?.managementTeam || "Chưa gán đơn vị";
      if (selectedTeam && teamId !== selectedTeam) continue;
      if (!riverNamesByTeam[teamId]) {
        riverNamesByTeam[teamId] = new Set();
      }
      const riverKey = feature.properties?.riverName || feature.properties?.name || String(feature.id);
      riverNamesByTeam[teamId].add(riverKey);
    }

    return RIVER_TEAMS.filter((team) => !selectedTeam || team.id === selectedTeam).map((team) => ({
      ...team,
      count: riverNamesByTeam[team.id]?.size || 0,
    }));
  }, [tuyenSongData, selectedTeam]);

  const searchResults = React.useMemo(() => {
    if (!filteredGeojson || !searchValue.trim()) return [];

    const lowerSearch = searchValue.toLowerCase();
    return filteredGeojson.features
      .filter((feature: any) => {
        const properties = feature.properties;
        return [
          properties.name,
          properties.owner,
          properties.ownerPhone,
          properties.phone,
          properties.location,
          properties.permitNumber,
          properties.managementUnit,
        ].some((value) => (value || "").toLowerCase().includes(lowerSearch));
      })
      .slice(0, 20)
      .map((feature: any) => ({
        properties: feature.properties,
        coordinates: feature.geometry.coordinates,
      }));
  }, [filteredGeojson, searchValue]);

  const permitStats = React.useMemo(() => {
    const permitCounts: Record<string, number> = {};
    for (const feature of teamFilteredFeatures) {
      const status = feature.properties.permitStatus || "Không xác định";
      permitCounts[status] = (permitCounts[status] || 0) + 1;
    }
    return PERMIT_STATUSES.map((item) => ({
      ...item,
      count: permitCounts[item.id] || 0,
    })).filter((item) => item.count > 0);
  }, [teamFilteredFeatures]);

  const selectedColor = selectedBenBai
    ? PERMIT_COLORS[selectedBenBai.properties.permitStatus] || DEFAULT_COLOR
    : DEFAULT_COLOR;

  const selectedProperties = selectedBenBai?.properties;

  const visiblePermitStats = permitStats.filter((item) => !hiddenPermitStatuses.has(item.id));

  const selectSearchResult = (key: string) => {
    const benBai = searchResults.find((item: ISelectedBenBai) => String(item.properties.id) === key);
    if (!benBai) return;
    setSelectedBenBai(benBai);
    mapRef.current?.flyTo({ center: benBai.coordinates, zoom: 15, duration: 1000 });
  };

  const sidebar = (
    <>
      <BasemapSection />

      <Divider className="m-0!" />

      <SidebarSection icon={LandmarkIcon} title="Địa giới hành chính">
        <Checkbox
          checked={showCityBoundary}
          onChange={(event) => useMapSidebarStore.setState({ showCityBoundary: event.target.checked })}
        >
          Thành phố
        </Checkbox>
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={UsersIcon} title="Đơn vị quản lý">
        <Select
          allowClear
          className="w-full"
          placeholder="Tất cả đơn vị"
          value={selectedTeam}
          onChange={(value) => setSelectedTeam(value || null)}
          options={TEAMS.map((team) => ({
            value: team.id,
            label: <LayerLabel color={team.color} label={team.label} />,
          }))}
        />
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={AnchorIcon} title="Cảng, bến, bãi">
        <Checkbox.Group<string>
          className="flex flex-col gap-2"
          value={permitStats.filter((item) => !hiddenPermitStatuses.has(item.id)).map((item) => item.id)}
          onChange={(values) =>
            setHiddenPermitStatuses(new Set(PERMIT_STATUSES.map((item) => item.id).filter((id) => !values.includes(id))))
          }
        >
          {permitStats.map((item) => (
            <Checkbox key={item.id} value={item.id}>
              <LayerLabel color={item.color} label={item.label} />
            </Checkbox>
          ))}
        </Checkbox.Group>
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={WaypointsIcon} title="Tuyến sông">
        <Checkbox.Group<string>
          className="flex flex-col gap-2"
          value={riverTeamStats.filter((team) => !hiddenRiverTeams.has(team.id)).map((team) => team.id)}
          onChange={(values) =>
            setHiddenRiverTeams(new Set(RIVER_TEAMS.map((team) => team.id).filter((id) => !values.includes(id))))
          }
        >
          {riverTeamStats.map((team) => (
            <Checkbox key={team.id} value={team.id}>
              <LayerLabel shape="line" color={team.color} label={team.label} />
            </Checkbox>
          ))}
        </Checkbox.Group>
      </SidebarSection>

      <Divider className="m-0!" />

      <SidebarSection icon={SearchIcon} title="Tìm kiếm">
        <Input.Search
          allowClear
          value={searchValue}
          onChange={(event) => setSearchValue(event.target.value)}
          placeholder="Tên bến, chủ bến, SĐT, vị trí..."
        />
        {searchValue.trim() && (
          <SidebarSearchResults
            items={searchResults.map((benBai: ISelectedBenBai) => ({
              key: String(benBai.properties.id),
              title: benBai.properties.name,
              subtitle: [benBai.properties.managementUnit || "Chưa gán đơn vị", benBai.properties.location].filter(Boolean).join(" · "),
              color: PERMIT_COLORS[benBai.properties.permitStatus] || DEFAULT_COLOR,
            }))}
            onSelect={selectSearchResult}
          />
        )}
      </SidebarSection>
    </>
  );

  return (
    <MapSidebarLayout sidebar={sidebar}>
        {!data && (
          <div className="absolute inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center z-50">
            <Spin
              size="large"
              tip={
                <Typography.Text className="text-white! font-medium! mt-2! block!">
                  Đang tải dữ liệu bến bãi...
                </Typography.Text>
              }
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
          <MapFullscreenTitle subtitle="BẢN ĐỒ BẾN BÃI" />

          {showCityBoundary && haiphongBoundary && (
            <MapGeoJSON id="haiphong-boundary" data={haiphongBoundary} fillPaint={false} linePaint={getCityBoundaryPaint(basemap)} />
          )}

          <TuyenSongMapLayers geojson={filteredTuyenSongGeojson} />

          <BenBaiMapLayers geojson={filteredGeojson} onBenBaiClick={handleBenBaiClick} />

          {selectedBenBai && (
            <MapMarker
              key={`selected-benbai-${selectedBenBai.properties.id}`}
              longitude={selectedBenBai.coordinates[0]}
              latitude={selectedBenBai.coordinates[1]}
              onClick={(event) => {
                event.stopPropagation();
                setIsModalOpen(true);
              }}
            >
              <MarkerContent className="z-40 pointer-events-auto">
                <div className="flex flex-col items-center justify-center cursor-pointer group">
                  <span className="relative flex h-5 w-5 justify-center items-center">
                    <span
                      className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75"
                      style={{ backgroundColor: selectedColor }}
                    />
                    <span
                      className="relative inline-flex rounded-full h-5 w-5 border-2 border-white shadow-md items-center justify-center"
                      style={{ backgroundColor: selectedColor }}
                    >
                      <EnvironmentOutlined className="text-white text-[10px]" />
                    </span>
                  </span>
                  <Typography.Text
                    ellipsis
                    className="mt-1! text-[10px]! font-bold! text-slate-100! bg-black/60! backdrop-blur-sm! px-1.5! py-0.5! rounded! border! border-white/10! max-w-48!"
                  >
                    {selectedBenBai.properties.name}
                  </Typography.Text>
                </div>
              </MarkerContent>
            </MapMarker>
          )}

          <Card
            data-export-overlay="legend"
            data-legend-collapsed={!isLegendOpen}
            size="small"
            className={cn(
              "absolute! bottom-4! right-4! z-20! bg-black/50! text-white! backdrop-blur-md! border-white/15! shadow-2xl! rounded-xl! text-xs! font-sans! leading-relaxed! select-none! transition-all! duration-300!",
              isLegendOpen ? "w-72!" : "w-auto! cursor-pointer! hover:bg-black/75!"
            )}
            styles={{
              body: {
                padding: isLegendOpen ? 16 : "6px 12px",
              },
            }}
            onClick={!isLegendOpen ? () => setIsLegendOpen(true) : undefined}
          >
            <Flex
              align="center"
              justify="space-between"
              className={cn(
                "font-bold text-xs uppercase tracking-wider text-white",
                isLegendOpen && "border-b border-white/20 pb-1.5 mb-2.5"
              )}
            >
              <Typography.Text className="text-white! font-bold! text-xs! uppercase! tracking-wider! py-2">
                CHÚ GIẢI
              </Typography.Text>
              <Button
                type="text"
                size="small"
                data-legend-toggle="true"
                icon={isLegendOpen ? <DownOutlined className="text-[10px]!" /> : <UpOutlined className="text-[10px]!" />}
                onClick={(event) => {
                  event.stopPropagation();
                  setIsLegendOpen((previous) => !previous);
                }}
                className="text-slate-300! hover:text-white! p-0! h-5! w-5! min-w-5! flex! items-center! justify-center! ml-2!"
                title={isLegendOpen ? "Thu gọn" : "Mở rộng"}
              />
            </Flex>

            {isLegendOpen && (
              <Flex vertical gap={8}>
                <Typography.Text className="text-[10px]! font-bold! text-slate-400! uppercase! tracking-wider! py-2">
                  Bến bãi
                </Typography.Text>

                {visiblePermitStats.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 truncate min-w-0">
                      <span className="w-3 h-3 rounded-full border border-white/40 shrink-0 shadow-sm" style={{ backgroundColor: item.color }} />
                      <span className="text-[11px] font-medium truncate text-slate-100">{item.label}</span>
                    </div>
                    <Badge
                      count={item.count}
                      overflowCount={99999}
                      style={{
                        backgroundColor: "rgba(255,255,255,0.15)",
                        color: "#f1f5f9",
                        boxShadow: "none",
                        border: "1px solid rgba(255,255,255,0.1)",
                        fontSize: "10px",
                        height: "18px",
                        lineHeight: "16px",
                        minWidth: "24px",
                      }}
                    />
                  </div>
                ))}

                <Divider className="my-1! border-white/10!" />

                <Flex align="center" justify="space-between">
                  <Flex align="center" gap={8} className="truncate">
                    <span className="w-3 h-3 rounded-full border border-white/40 shrink-0 shadow-sm bg-white/25" />
                    <Typography.Text className="text-[11px]! font-bold! text-slate-100! truncate!">
                      Tổng số
                    </Typography.Text>
                  </Flex>
                  <Badge
                    count={filteredGeojson?.features?.length || 0}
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
                </Flex>
              </Flex>
            )}
          </Card>
        </Map>

      <Modal
        open={isModalOpen && Boolean(selectedProperties)}
        onCancel={() => setIsModalOpen(false)}
        footer={null}
        width={700}
        centered
        destroyOnHidden
        title={
          selectedProperties && (
            <Space align="center" size="small" className="pr-6">
              <span
                className="w-3 h-3 rounded-full shrink-0"
                style={{ backgroundColor: selectedColor }}
              />
              <Typography.Title level={5} className="m-0! leading-snug text-slate-800">
                {selectedProperties.name}
              </Typography.Title>
            </Space>
          )
        }
      >
        {selectedProperties && selectedBenBai && (
          <Flex vertical gap="middle" className="max-h-[70vh] overflow-y-auto pr-1">
            <Descriptions
              title="Thông tin chung"
              size="small"
              bordered
              column={{ xs: 1, sm: 2 }}
              items={[
                {
                  key: "name",
                  label: "Tên cảng, bến, bãi",
                  span: 2,
                  children: selectedProperties.name || "—",
                },
                {
                  key: "phone",
                  label: "SĐT cảng, bến, bãi",
                  children: selectedProperties.phone ? (
                    <Typography.Link href={`tel:${selectedProperties.phone}`}>
                      <Space size={4}>
                        <PhoneOutlined />
                        {selectedProperties.phone}
                      </Space>
                    </Typography.Link>
                  ) : (
                    "—"
                  ),
                },
                {
                  key: "rawType",
                  label: "Loại hình",
                  children: selectedProperties.rawType || "—",
                },
                {
                  key: "location",
                  label: "Địa điểm",
                  span: 2,
                  children: selectedProperties.location || "—",
                },
                {
                  key: "operatingStatus",
                  label: "Tình trạng",
                  children: (
                    <Tag color={STATUS_COLORS[selectedProperties.operatingStatus] || DEFAULT_COLOR}>
                      {selectedProperties.operatingStatus || "—"}
                    </Tag>
                  ),
                },
                {
                  key: "managementUnit",
                  label: "Đơn vị quản lý",
                  children: selectedProperties.managementUnit || "—",
                },
              ]}
            />

            <Descriptions
              title="Chủ cảng, bến, bãi"
              size="small"
              bordered
              column={{ xs: 1, sm: 2 }}
              items={[
                {
                  key: "owner",
                  label: "Chủ sở hữu",
                  children: selectedProperties.owner || "—",
                },
                {
                  key: "ownerPhone",
                  label: "Số điện thoại",
                  children: selectedProperties.ownerPhone ? (
                    <Typography.Link href={`tel:${selectedProperties.ownerPhone}`}>
                      <Space size={4}>
                        <PhoneOutlined />
                        {selectedProperties.ownerPhone}
                      </Space>
                    </Typography.Link>
                  ) : (
                    "—"
                  ),
                },
              ]}
            />

            <Descriptions
              title="Vật liệu xây dựng, hàng hoá"
              size="small"
              bordered
              column={{ xs: 1, sm: 3 }}
              items={[
                {
                  key: "materialsSand",
                  label: "Cát sỏi",
                  children: selectedProperties.materialsSand || "—",
                },
                {
                  key: "materialsMineral",
                  label: "Khoáng sản khác",
                  children: selectedProperties.materialsMineral || "—",
                },
                {
                  key: "materialsOther",
                  label: "Hàng hoá khác",
                  children: selectedProperties.materialsOther || "—",
                },
              ]}
            />

            <Descriptions
              title="Giấy phép"
              size="small"
              bordered
              column={{ xs: 1, sm: 2 }}
              items={[
                {
                  key: "permitStatus",
                  label: "Tình trạng",
                  children: (
                    <Tag color={PERMIT_COLORS[selectedProperties.permitStatus] || DEFAULT_COLOR}>
                      {selectedProperties.permitStatus || "—"}
                    </Tag>
                  ),
                },
                {
                  key: "permitNumber",
                  label: "Số giấy phép",
                  children: selectedProperties.permitNumber || "—",
                },
                {
                  key: "permitExpiry",
                  label: "Thời hạn",
                  span: 2,
                  children: selectedProperties.permitExpiry || "—",
                },
              ]}
            />

            <Descriptions
              title="Lực lượng phụ trách"
              size="small"
              bordered
              column={{ xs: 1, sm: 1 }}
              items={[
                {
                  key: "officer",
                  label: "Cán bộ phụ trách",
                  children: (
                    <Space direction="vertical" size={2}>
                      <Typography.Text>{selectedProperties.officerName || "—"}</Typography.Text>
                      {selectedProperties.officerPhone && (
                        <Typography.Link href={`tel:${selectedProperties.officerPhone}`}>
                          <Space size={4}>
                            <PhoneOutlined />
                            {selectedProperties.officerPhone}
                          </Space>
                        </Typography.Link>
                      )}
                    </Space>
                  ),
                },
                {
                  key: "commander",
                  label: "Chỉ huy phụ trách",
                  children: (
                    <Space direction="vertical" size={2}>
                      <Typography.Text>{selectedProperties.commanderName || "—"}</Typography.Text>
                      {selectedProperties.commanderPhone && (
                        <Typography.Link href={`tel:${selectedProperties.commanderPhone}`}>
                          <Space size={4}>
                            <PhoneOutlined />
                            {selectedProperties.commanderPhone}
                          </Space>
                        </Typography.Link>
                      )}
                    </Space>
                  ),
                },
                {
                  key: "leader",
                  label: "Lãnh đạo phụ trách",
                  children: (
                    <Space direction="vertical" size={2}>
                      <Typography.Text>{selectedProperties.leaderName || "—"}</Typography.Text>
                      {selectedProperties.leaderPhone && (
                        <Typography.Link href={`tel:${selectedProperties.leaderPhone}`}>
                          <Space size={4}>
                            <PhoneOutlined />
                            {selectedProperties.leaderPhone}
                          </Space>
                        </Typography.Link>
                      )}
                    </Space>
                  ),
                },
              ]}
            />

            <Descriptions
              title="Vị trí"
              size="small"
              bordered
              column={{ xs: 1, sm: 1 }}
              items={[
                {
                  key: "coordinatesStr",
                  label: "Toạ độ (lat, lon)",
                  children: selectedProperties.coordinatesStr || "—",
                },
                {
                  key: "originalLink",
                  label: "Link vị trí (gốc)",
                  children: selectedProperties.originalLink ? (
                    <Typography.Link
                      href={selectedProperties.originalLink}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Space size={4}>
                        <ExportOutlined />
                        {selectedProperties.originalLink}
                      </Space>
                    </Typography.Link>
                  ) : (
                    "—"
                  ),
                },
                {
                  key: "googleMaps",
                  label: "Google Maps",
                  children: (
                    <Typography.Link
                      href={`https://www.google.com/maps?q=${selectedBenBai.coordinates[1]},${selectedBenBai.coordinates[0]}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Space size={4}>
                        <EnvironmentOutlined />
                        Mở trên Google Maps
                      </Space>
                    </Typography.Link>
                  ),
                },
              ]}
            />
          </Flex>
        )}
      </Modal>
    </MapSidebarLayout>
  );
}
