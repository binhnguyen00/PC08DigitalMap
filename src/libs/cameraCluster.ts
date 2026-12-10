import type { Map as MaplibreMap } from "maplibre-gl";

export const CAMERA_TYPE_COLORS: Record<string, string> = {
  "AI": "#ef4444",
  "Quan sát": "#3b82f6",
  "Tốc độ": "#f97316",
  "PTZ": "#a855f7",
};

export const CAMERA_TYPE_ORDER = ["AI", "Quan sát", "Tốc độ", "PTZ"];

export const CLUSTER_IMAGE_PREFIX = "camera-cluster-";

const CLUSTER_COUNT_KEYS = ["countAi", "countObserve", "countSpeed", "countPtz"];

export const CAMERA_CLUSTER_PROPERTIES = Object.fromEntries(
  CAMERA_TYPE_ORDER.map((type, index) => [
    CLUSTER_COUNT_KEYS[index],
    ["+", ["case", ["==", ["get", "type"], type], 1, 0]],
  ]),
);

export const CLUSTER_IMAGE_EXPRESSION = [
  "concat",
  CLUSTER_IMAGE_PREFIX,
  ...CLUSTER_COUNT_KEYS.flatMap((key, index) => (index === 0 ? [["to-string", ["get", key]]] : ["-", ["to-string", ["get", key]]])),
];

export function createClusterDonutImage(counts: number[]): ImageData {
  const pixelRatio = 2;
  const total = counts.reduce((sum, count) => sum + count, 0);
  const radius = total >= 50 ? 22 : total >= 20 ? 19 : total >= 10 ? 17 : 15;
  const ringWidth = 5;
  const size = (radius + 2) * 2 * pixelRatio;

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d")!;
  context.scale(pixelRatio, pixelRatio);
  const center = radius + 2;

  context.beginPath();
  context.arc(center, center, radius + 1, 0, Math.PI * 2);
  context.fillStyle = "#ffffff";
  context.shadowColor = "rgba(0, 0, 0, 0.35)";
  context.shadowBlur = 3;
  context.fill();
  context.shadowBlur = 0;

  let startAngle = -Math.PI / 2;
  counts.forEach((count, index) => {
    if (count === 0) return;
    const endAngle = startAngle + (count / total) * Math.PI * 2;
    context.beginPath();
    context.arc(center, center, radius - ringWidth / 2, startAngle, endAngle);
    context.strokeStyle = CAMERA_TYPE_COLORS[CAMERA_TYPE_ORDER[index]];
    context.lineWidth = ringWidth;
    context.stroke();
    startAngle = endAngle;
  });

  context.fillStyle = "#1e3a8a";
  context.font = `bold ${total >= 100 ? 11 : 12}px sans-serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(String(total), center, center + 0.5);

  return context.getImageData(0, 0, size, size);
}

const registeredMaps = new WeakSet<MaplibreMap>();

export function registerClusterImageHandler(map: MaplibreMap) {
  if (registeredMaps.has(map)) return;
  registeredMaps.add(map);
  map.on("styleimagemissing", (event) => {
    if (!event.id.startsWith(CLUSTER_IMAGE_PREFIX)) return;
    if (map.hasImage(event.id)) return;
    const counts = event.id.slice(CLUSTER_IMAGE_PREFIX.length).split("-").map(Number);
    map.addImage(event.id, createClusterDonutImage(counts), { pixelRatio: 2 });
  });
}
