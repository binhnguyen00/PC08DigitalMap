import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyCameraEdit,
  CameraCollection,
  CameraConflictError,
  deleteCamera,
  getCameraValues,
  getEditor,
  parseCoordinatePair,
  removeCamera,
  saveCamera,
  UnauthenticatedError,
} from "./cameraEdit";

const camera = (id: number, name: string, description = "") => ({
  type: "Feature" as const,
  geometry: { type: "Point" as const, coordinates: [106.739679, 20.763557] },
  properties: { id, name, type: "AI", description },
});

const collection = (...features: ReturnType<typeof camera>[]): CameraCollection => ({ type: "FeatureCollection", features });

const original = { name: "A", longitude: 106.739679, latitude: 20.763557 };
const next = { name: " B ", longitude: 106.5, latitude: 20.5 };

describe("getCameraValues", () => {
  it("reads name and coordinates", () => {
    expect(getCameraValues(collection(camera(1, "A")), 1)).toEqual(original);
  });

  it("returns null for a missing or duplicated id", () => {
    expect(getCameraValues(collection(camera(1, "A")), 2)).toBeNull();
    expect(getCameraValues(collection(camera(1, "A"), camera(1, "B")), 1)).toBeNull();
  });
});

describe("applyCameraEdit", () => {
  it("changes only the edited camera and leaves the input alone", () => {
    const input = collection(camera(1, "A"), camera(2, "C"));
    const before = structuredClone(input);
    const result = applyCameraEdit(input, 1, original, next);
    expect(result.features[0].properties).toEqual({ id: 1, name: "B", type: "AI", description: "" });
    expect(result.features[0].geometry.coordinates).toEqual([106.5, 20.5]);
    expect(result.features[1]).toEqual(before.features[1]);
    expect(input).toEqual(before);
  });

  it("keeps geometry and description when only the name changes", () => {
    const input = collection(camera(1, "A", "Toạ độ: 1.5, 2.5; Hướng: X"));
    const result = applyCameraEdit(input, 1, original, { ...original, name: "B" });
    expect(result.features[0].geometry).toEqual(input.features[0].geometry);
    expect(result.features[0].properties.description).toBe("Toạ độ: 1.5, 2.5; Hướng: X");
  });

  it.each([
    ["Vị trí: X; Toạ độ: 20.763557, 106.739679; Hướng: Y", "Vị trí: X; Toạ độ: 20.5, 106.5; Hướng: Y"],
    ["X; Toạ độ lat: 20.763557; Toạ độ lon: 106.739679; Y", "X; Toạ độ lat: 20.5; Toạ độ lon: 106.5; Y"],
    ["Tọa độ: 20.763557°N, 106.739679°E", "Tọa độ: 20.5°N, 106.5°E"],
    ["kinh độ: 106.739679, vĩ độ: 20.76355", "kinh độ: 106.5, vĩ độ: 20.5"],
    ["Toạ độ: 20.763557,106.739679", "Toạ độ: 20.5,106.5"],
    ["Cột khác: 20.863557, 106.839679; cách 20.8m", "Cột khác: 20.863557, 106.839679; cách 20.8m"],
    ["Toạ độ: xem bản đồ", "Toạ độ: xem bản đồ"],
  ])("updates coordinates in description %j", (description, expected) => {
    const result = applyCameraEdit(collection(camera(1, "A", description)), 1, original, next);
    expect(result.features[0].properties.description).toBe(expected);
  });

  it.each([
    ["changed", collection(camera(1, "Z"))],
    ["missing", collection(camera(2, "A"))],
    ["duplicated", collection(camera(1, "A"), camera(1, "A"))],
  ])("refuses a %s camera", (_name, input) => {
    expect(() => applyCameraEdit(input, 1, original, next)).toThrow(CameraConflictError);
    expect(() => removeCamera(input, 1, original)).toThrow(CameraConflictError);
  });
});

describe("saving", () => {
  const fetchMock = vi.fn();
  const load = (data: CameraCollection, etag: string | null = '"e1"') =>
    new Response(JSON.stringify(data), { headers: etag ? { etag } : {} });
  const status = (code: number) => new Response("{}", { status: code });
  const puts = () => fetchMock.mock.calls.filter(([, options]) => options?.method === "PUT");
  const sent = (index: number) => JSON.parse(puts()[index][1].body) as CameraCollection;

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the whole file with its ETag and returns it", async () => {
    fetchMock.mockResolvedValueOnce(load(collection(camera(1, "A"), camera(2, "C")))).mockResolvedValueOnce(status(200));
    const result = await saveCamera(1, original, next);
    expect(puts()[0][0]).toBe("/api/data/Camera/cameras.geojson");
    expect(puts()[0][1].headers["If-Match"]).toBe('"e1"');
    expect(puts()[0][1].body).toBe(JSON.stringify(result, null, 2));
    expect(sent(0).features.map((feature) => feature.properties.name)).toEqual(["B", "C"]);
  });

  it("deletes exactly one camera", async () => {
    fetchMock.mockResolvedValueOnce(load(collection(camera(1, "A"), camera(2, "C")))).mockResolvedValueOnce(status(200));
    await deleteCamera(1, original);
    expect(sent(0)).toEqual(collection(camera(2, "C")));
  });

  it.each([
    ["saveCamera", () => saveCamera(1, original, next), ["B", "D"]],
    ["deleteCamera", () => deleteCamera(1, original), ["D"]],
  ])("%s keeps another person's edit after 412", async (_name, run, names) => {
    fetchMock
      .mockResolvedValueOnce(load(collection(camera(1, "A"), camera(2, "C"))))
      .mockResolvedValueOnce(status(412))
      .mockResolvedValueOnce(load(collection(camera(1, "A"), camera(2, "D")), '"e2"'))
      .mockResolvedValueOnce(status(200));
    await run();
    expect(sent(1).features.map((feature) => feature.properties.name)).toEqual(names);
    expect(puts()[1][1].headers["If-Match"]).toBe('"e2"');
  });

  it.each([
    ["saveCamera", () => saveCamera(1, original, next)],
    ["deleteCamera", () => deleteCamera(1, original)],
  ])("%s stops when the same camera changed", async (_name, run) => {
    fetchMock
      .mockResolvedValueOnce(load(collection(camera(1, "A"))))
      .mockResolvedValueOnce(status(412))
      .mockResolvedValueOnce(load(collection(camera(1, "Z"))));
    await expect(run()).rejects.toBeInstanceOf(CameraConflictError);
    expect(puts()).toHaveLength(1);
  });

  it("gives up after 4 attempts", async () => {
    fetchMock.mockImplementation(async (_url, options) =>
      options?.method === "PUT" ? status(412) : load(collection(camera(1, "A")))
    );
    await expect(saveCamera(1, original, next)).rejects.toBeInstanceOf(CameraConflictError);
    expect(puts()).toHaveLength(4);
  });

  it.each([
    ["401", status(401)],
    ["a redirect to login", { type: "opaqueredirect", ok: false, status: 0 }],
  ])("reports an expired session on %s", async (_name, response) => {
    fetchMock.mockResolvedValueOnce(load(collection(camera(1, "A")))).mockResolvedValueOnce(response);
    await expect(saveCamera(1, original, next)).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  it("fails on a server error", async () => {
    fetchMock.mockResolvedValueOnce(load(collection(camera(1, "A")))).mockResolvedValueOnce(status(500));
    await expect(saveCamera(1, original, next)).rejects.toThrow("500");
  });

  it("does not write without an ETag", async () => {
    fetchMock.mockResolvedValueOnce(load(collection(camera(1, "A")), null));
    await expect(saveCamera(1, original, next)).rejects.toThrow("ETag");
    expect(puts()).toHaveLength(0);
  });

  it("getEditor returns the email, or null when logged out", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('{"email":"a@b.c"}'))
      .mockResolvedValueOnce(status(401))
      .mockResolvedValueOnce({ type: "opaqueredirect", ok: false, status: 0 })
      .mockResolvedValueOnce(status(500));
    expect(await getEditor()).toBe("a@b.c");
    expect(await getEditor()).toBeNull();
    expect(await getEditor()).toBeNull();
    await expect(getEditor()).rejects.toThrow("500");
  });
});

describe("parseCoordinatePair", () => {
  it("reads lat, lng pairs copied from the map or Google Maps", () => {
    expect(parseCoordinatePair("20.855125, 106.65508")).toEqual({ latitude: 20.855125, longitude: 106.65508 });
    expect(parseCoordinatePair(" 20.8551 106.6550 ")).toEqual({ latitude: 20.8551, longitude: 106.655 });
  });

  it("rejects single numbers and out-of-range values", () => {
    expect(parseCoordinatePair("20.855125")).toBeNull();
    expect(parseCoordinatePair("106.65, 20.85")).toBeNull();
    expect(parseCoordinatePair("abc, def")).toBeNull();
  });
});
