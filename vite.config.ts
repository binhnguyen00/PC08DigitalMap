import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const DATA_ROOT = path.resolve(process.cwd(), "data");
const CAMERA_KEY = "Camera/cameras.geojson";
const CAMERA_FILE = path.join(DATA_ROOT, CAMERA_KEY);
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const MANIFEST_ID = "virtual:data-manifest";

const etagOf = (content: Buffer) => `"${crypto.createHash("sha1").update(content).digest("hex")}"`;

function listDataFiles(dir = DATA_ROOT, prefix = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return entry.name === "bak" ? [] : listDataFiles(path.join(dir, entry.name), rel);
    return /\.(geo)?json$/i.test(entry.name) ? [rel.normalize("NFC")] : [];
  });
}

// - virtual:data-manifest: danh sách file trong data/ (chỉ tên, không bundle nội dung).
// - Dev: phục vụ /data/* từ thư mục data/ local. Production đọc từ R2 qua Worker.
function dataPlugin(): Plugin {
  return {
    name: "pc08-data",
    resolveId(id) {
      if (id === MANIFEST_ID) return "\0" + MANIFEST_ID;
    },
    load(id) {
      if (id === "\0" + MANIFEST_ID) {
        return `export const DATA_FILES = ${JSON.stringify(listDataFiles().sort())};`;
      }
    },
    configureServer(server) {
      // Thêm/xoá file trong data/ → làm mới danh sách và reload trang.
      server.watcher.add(DATA_ROOT);
      const refreshManifest = (file: string) => {
        if (!file.startsWith(DATA_ROOT + path.sep)) return;
        const mod = server.moduleGraph.getModuleById("\0" + MANIFEST_ID);
        if (mod) server.moduleGraph.invalidateModule(mod);
        server.ws.send({ type: "full-reload" });
      };
      server.watcher.on("add", refreshManifest);
      server.watcher.on("unlink", refreshManifest);
      server.watcher.on("addDir", refreshManifest);
      server.watcher.on("unlinkDir", refreshManifest);

      server.middlewares.use("/data", (req, res, next) => {
        const rel = decodeURIComponent((req.url || "").split("?")[0]);
        const file = path.join(DATA_ROOT, rel);
        if (!file.startsWith(DATA_ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (file === CAMERA_FILE) {
          const content = fs.readFileSync(file);
          res.setHeader("ETag", etagOf(content));
          res.setHeader("Cache-Control", "no-cache");
          return res.end(content);
        }
        fs.createReadStream(file).pipe(res);
      });

      // Dev: API chỉnh sửa camera, ghi vào data/ local, không cần đăng nhập. Production: worker/api.ts.
      server.middlewares.use("/api", (req, res) => {
        const url = new URL(req.url || "/", "http://localhost");
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(body));
        };
        if (req.method === "GET" && url.pathname === "/me") return send(200, { email: "dev@local" });
        if (req.method === "GET" && url.pathname === "/login") {
          res.statusCode = 302;
          res.setHeader("Location", "/cameras");
          return res.end();
        }
        if (req.method !== "PUT" || url.pathname !== `/data/${CAMERA_KEY}`) return send(404, { error: "Not Found" });

        const chunks: Buffer[] = [];
        req.on("data", (chunk) => chunks.push(chunk));
        req.on("end", () => {
          const body = Buffer.concat(chunks);
          const ifMatch = req.headers["if-match"];
          if (!ifMatch) return send(428, { error: "If-Match required" });
          if (body.byteLength > MAX_BODY_BYTES) return send(413, { error: "Payload Too Large" });
          if (ifMatch !== etagOf(fs.readFileSync(CAMERA_FILE))) return send(412, { error: "Data changed" });
          fs.writeFileSync(CAMERA_FILE, body);
          send(200, { etag: etagOf(body) });
        });
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), dataPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(process.cwd(), "src"),
    },
    dedupe: ["react", "react-dom", "react-router", "react-router-dom"],
  },
  server: {
    port: 3000,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;

          const normalizedId = id.replace(/\\/g, "/");

          if (normalizedId.includes("recharts")) return "recharts";
          if (normalizedId.includes("maplibre-gl")) return "maplibre";
          if (normalizedId.includes("@refinedev")) return "refinedev";
          if (normalizedId.includes("antd") || normalizedId.includes("@ant-design")) return "antd";

          if (
            normalizedId.includes("/node_modules/react/") ||
            normalizedId.includes("/node_modules/react-dom/") ||
            normalizedId.includes("/node_modules/react-router/") ||
            normalizedId.includes("/node_modules/react-router-dom/")
          ) {
            return "react-vendor";
          }
        },
      },
    },
  },
  }
});
