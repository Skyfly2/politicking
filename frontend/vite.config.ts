import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const localData = path.resolve(here, "../data-pipeline/out/data");
const target = process.env.VITE_PROXY_TARGET;

/** Serve ../data-pipeline/out/data at /data in dev when it exists (falls back to proxy per-file on 404 if a target is set). */
function localDataPlugin(): Plugin {
  return {
    name: "local-data",
    configureServer(server) {
      server.middlewares.use("/data", (req, res, next) => {
        if (!fs.existsSync(localData)) return next();
        const rel = decodeURIComponent((req.url || "/").split("?")[0]);
        const file = path.join(localData, rel);
        if (!file.startsWith(localData)) {
          res.statusCode = 403;
          return res.end();
        }
        fs.stat(file, (err, st) => {
          if (err || !st.isFile()) {
            if (target) return next(); // let the proxy try (e.g. Lambda-written profiles)
            res.statusCode = 404;
            res.setHeader("Content-Type", "application/json");
            return res.end('{"error":"not found"}');
          }
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-cache");
          fs.createReadStream(file).pipe(res);
        });
      });
    },
  };
}

const proxy = target
  ? {
      "/api": { target, changeOrigin: true, secure: true },
      "/data": { target, changeOrigin: true, secure: true },
    }
  : undefined;

export default defineConfig({
  plugins: [localDataPlugin(), react()],
  server: { proxy },
  build: { target: "es2020", sourcemap: false },
});
