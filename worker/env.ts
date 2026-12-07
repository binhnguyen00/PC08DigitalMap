export interface R2ObjectBody {
  body: ReadableStream;
  etag: string;
  httpEtag: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  writeHttpMetadata(headers: Headers): void;
}

export interface R2PutOptions {
  onlyIf?: { etagMatches: string };
  httpMetadata?: { contentType: string };
  customMetadata?: Record<string, string>;
}

export interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
  put(key: string, value: ArrayBuffer, options?: R2PutOptions): Promise<{ etag: string } | null>;
}

export interface Env {
  DATA_BUCKET: R2Bucket;
  ASSETS: { fetch(request: Request): Promise<Response> };
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}

export const EDITABLE_KEY = "Camera/cameras.geojson";
export const HISTORY_PREFIX = "_history/";
