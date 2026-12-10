// Tách các camera có toạ độ trùng/sát nhau để marker không đè lên nhau.
// Chỉ dùng cho hiển thị trên bản đồ: dữ liệu gốc (chi tiết, xuất Excel, Google Maps) giữ nguyên toạ độ thật.

const METERS_PER_DEG_LAT = 110_540;
const metersPerDegLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

/** Hai camera cách nhau dưới ngưỡng này (mét) bị coi là chồng lên nhau. */
const CLOSE_THRESHOLD_M = 12;
/** Khoảng cách tối thiểu giữa hai camera kề nhau sau khi tách (mét). */
const SPACING_M = 10;

type Coords = [number, number];
type PointFeature = GeoJSON.Feature<GeoJSON.Point, { id: string | number }>;

/** Trả về toạ độ hiển thị theo id camera, chỉ gồm những camera đã bị dịch chuyển. */
export function computeSpreadCoordinates(features: PointFeature[]): Map<string | number, Coords> {
  const points = features.filter((f) => f.geometry?.type === "Point");
  const parent = points.map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  // Lưới ô vuông cỡ bằng ngưỡng: chỉ so sánh với 9 ô lân cận.
  const cellDeg = CLOSE_THRESHOLD_M / METERS_PER_DEG_LAT;
  const grid = new Map<string, number[]>();
  points.forEach((f, i) => {
    const [lng, lat] = f.geometry.coordinates;
    const key = `${Math.floor(lng / cellDeg)}:${Math.floor(lat / cellDeg)}`;
    const cell = grid.get(key);
    if (cell) cell.push(i);
    else grid.set(key, [i]);
  });

  points.forEach((f, i) => {
    const [lng, lat] = f.geometry.coordinates;
    const gx = Math.floor(lng / cellDeg);
    const gy = Math.floor(lat / cellDeg);
    const kx = metersPerDegLng(lat);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get(`${gx + dx}:${gy + dy}`) ?? []) {
          if (j <= i) continue;
          const [lng2, lat2] = points[j].geometry.coordinates;
          const d = Math.hypot((lng2 - lng) * kx, (lat2 - lat) * METERS_PER_DEG_LAT);
          if (d < CLOSE_THRESHOLD_M) parent[find(i)] = find(j);
        }
      }
    }
  });

  const groups = new Map<number, number[]>();
  points.forEach((_, i) => {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(i);
    else groups.set(root, [i]);
  });

  // Làm việc trong hệ mét phẳng (vùng Hải Phòng đủ nhỏ để bỏ qua độ cong).
  const refLat = points.reduce((sum, f) => sum + f.geometry.coordinates[1], 0) / Math.max(points.length, 1);
  const kx = metersPerDegLng(refLat);
  const original = points.map((f) => [f.geometry.coordinates[0] * kx, f.geometry.coordinates[1] * METERS_PER_DEG_LAT]);
  const pos = original.map(([x, y]) => [x, y]);

  for (const members of groups.values()) {
    if (members.length < 2) continue;
    // Thứ tự ổn định theo id để vị trí không nhảy khi tải lại.
    members.sort((a, b) => String(points[a].properties.id).localeCompare(String(points[b].properties.id), "vi", { numeric: true }));

    const n = members.length;
    const cx = members.reduce((sum, i) => sum + original[i][0], 0) / n;
    const cy = members.reduce((sum, i) => sum + original[i][1], 0) / n;
    // Xếp đều trên vòng tròn quanh tâm cụm, dây cung giữa hai điểm kề nhau = SPACING_M.
    const radius = SPACING_M / (2 * Math.sin(Math.PI / n));
    members.forEach((i, k) => {
      const angle = -Math.PI / 2 + (2 * Math.PI * k) / n;
      pos[i] = [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
    });
  }

  // Các nhóm nằm cạnh nhau có thể vẫn sát nhau sau khi xếp vòng: đẩy dần từng cặp còn gần hơn SPACING_M.
  for (let iteration = 0; iteration < 60; iteration++) {
    const cells = new Map<string, number[]>();
    pos.forEach(([x, y], i) => {
      const key = `${Math.floor(x / SPACING_M)}:${Math.floor(y / SPACING_M)}`;
      const cell = cells.get(key);
      if (cell) cell.push(i);
      else cells.set(key, [i]);
    });

    let moved = false;
    pos.forEach(([x, y], i) => {
      const gx = Math.floor(x / SPACING_M);
      const gy = Math.floor(y / SPACING_M);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (const j of cells.get(`${gx + dx}:${gy + dy}`) ?? []) {
            if (j <= i) continue;
            let vx = pos[j][0] - pos[i][0];
            let vy = pos[j][1] - pos[i][1];
            let d = Math.hypot(vx, vy);
            if (d >= SPACING_M * 0.98) continue;
            if (d < 1e-6) {
              const angle = (i * 2.399963) % (2 * Math.PI);
              vx = Math.cos(angle);
              vy = Math.sin(angle);
              d = 0;
            } else {
              vx /= d;
              vy /= d;
              d = Math.hypot(pos[j][0] - pos[i][0], pos[j][1] - pos[i][1]);
            }
            const push = (SPACING_M - d) / 2;
            pos[i][0] -= vx * push;
            pos[i][1] -= vy * push;
            pos[j][0] += vx * push;
            pos[j][1] += vy * push;
            moved = true;
          }
        }
      }
    });
    if (!moved) break;
  }

  const result = new Map<string | number, Coords>();
  pos.forEach(([x, y], i) => {
    if (Math.hypot(x - original[i][0], y - original[i][1]) < 0.01) return;
    result.set(points[i].properties.id, [x / kx, y / METERS_PER_DEG_LAT]);
  });
  return result;
}
