import { DATA_BASE_URL } from "@/libs/data";

export interface ICameraValues {
  name: string;
  longitude: number;
  latitude: number;
}

export type CameraCollection = GeoJSON.FeatureCollection<GeoJSON.Point, Record<string, any>>;

export class CameraConflictError extends Error {}
export class UnauthenticatedError extends Error {}

export const LOGIN_URL = "/api/login?returnTo=/cameras";

const CAMERA_FILE = "Camera/cameras.geojson";
const MAX_RETRIES = 3;
// Số trong mô tả lệch không quá mức này (khoảng 100 m) được coi là toạ độ của chính camera.
const COORDINATE_TOLERANCE = 0.001;

export function getCameraValues(collection: CameraCollection, id: number): ICameraValues | null {
  const matches = collection.features.filter((feature) => feature.properties.id === id);
  if (matches.length !== 1) return null;
  const [longitude, latitude] = matches[0].geometry.coordinates;
  return { name: matches[0].properties.name, longitude, latitude };
}

function assertUnchanged(collection: CameraCollection, id: number, original: ICameraValues) {
  const current = getCameraValues(collection, id);
  if (
    !current ||
    current.name !== original.name ||
    current.longitude !== original.longitude ||
    current.latitude !== original.latitude
  ) {
    throw new CameraConflictError("Camera changed");
  }
}

export function applyCameraEdit(
  collection: CameraCollection,
  id: number,
  original: ICameraValues,
  next: ICameraValues
): CameraCollection {
  assertUnchanged(collection, id, original);
  const { longitude, latitude } = next;
  const isMoved = longitude !== original.longitude || latitude !== original.latitude;

  return {
    ...collection,
    features: collection.features.map((feature) => {
      if (feature.properties.id !== id) return feature;
      const properties: Record<string, any> = { ...feature.properties, name: next.name.trim() };
      if (!isMoved) return { ...feature, properties };
      const description = String(properties.description ?? "").replace(/-?\d+\.\d{4,}/g, (text) => {
        if (Math.abs(Number(text) - original.latitude) < COORDINATE_TOLERANCE) return String(latitude);
        if (Math.abs(Number(text) - original.longitude) < COORDINATE_TOLERANCE) return String(longitude);
        return text;
      });
      return {
        ...feature,
        geometry: { ...feature.geometry, coordinates: [longitude, latitude] },
        properties: { ...properties, description },
      };
    }),
  };
}

export function removeCamera(collection: CameraCollection, id: number, original: ICameraValues): CameraCollection {
  assertUnchanged(collection, id, original);
  return { ...collection, features: collection.features.filter((feature) => feature.properties.id !== id) };
}

/** Cloudflare Access chuyển hướng sang trang đăng nhập khi hết phiên. */
function isUnauthenticated(response: Response): boolean {
  return response.status === 401 || response.type === "opaqueredirect";
}

async function updateCameras(change: (collection: CameraCollection) => CameraCollection): Promise<CameraCollection> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const current = await fetch(`${DATA_BASE_URL}/${CAMERA_FILE}`, { cache: "no-store" });
    if (!current.ok) throw new Error(`Failed to load cameras (${current.status})`);
    const etag = current.headers.get("etag");
    if (!etag) throw new Error("Camera data has no ETag");

    const updated = change(await current.json());
    const response = await fetch(`/api/data/${CAMERA_FILE}`, {
      method: "PUT",
      redirect: "manual",
      headers: { "Content-Type": "application/json", "If-Match": etag },
      body: JSON.stringify(updated, null, 2),
    });
    if (isUnauthenticated(response)) throw new UnauthenticatedError("Session expired");
    if (response.ok) return updated;
    if (response.status !== 412) throw new Error(`Failed to save cameras (${response.status})`);
  }
  throw new CameraConflictError("Too many concurrent changes");
}

export function saveCamera(id: number, original: ICameraValues, next: ICameraValues): Promise<CameraCollection> {
  return updateCameras((collection) => applyCameraEdit(collection, id, original, next));
}

export function deleteCamera(id: number, original: ICameraValues): Promise<CameraCollection> {
  return updateCameras((collection) => removeCamera(collection, id, original));
}

export async function getEditor(): Promise<string | null> {
  const response = await fetch("/api/me", { redirect: "manual", cache: "no-store" });
  if (isUnauthenticated(response)) return null;
  if (!response.ok) throw new Error(`Failed to check session (${response.status})`);
  return (await response.json()).email;
}

/** Đọc cặp "vĩ độ, kinh độ" (định dạng sao chép từ bản đồ hoặc Google Maps). */
export function parseCoordinatePair(text: string): { latitude: number; longitude: number } | null {
  const match = text.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}
