import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { lanSyncRelay } from "./scripts/lan-sync-relay.mjs";
import { aiRelay } from "./scripts/ai-relay.mjs";

// `npm run cert:lan` writes these (mkcert). With them the LAN preview is https,
// which phones need for persistent storage, offline use and installing the app.
const cert = { key: "certs/lan-key.pem", cert: "certs/lan.pem", ca: "certs/youdu-local-ca.crt" };
function lanHttps() {
  return existsSync(cert.key) && existsSync(cert.cert)
    ? { key: readFileSync(cert.key), cert: readFileSync(cert.cert) }
    : undefined;
}
// The phone downloads the local root certificate from here once, to trust the preview.
function serveLocalCa({ middlewares }) {
  middlewares.use("/youdu-local-ca.crt", (request, response) => {
    if (!existsSync(cert.ca)) return response.writeHead(404).end();
    response.writeHead(200, {
      "content-type": "application/x-x509-ca-cert",
      "content-disposition": 'attachment; filename="youdu-local-ca.crt"',
    });
    response.end(readFileSync(cert.ca));
  });
}

// LAN sync, and the AI relay behind the same code. The keys have no VITE_ prefix,
// so Vite never puts them into the page.
function computerServices(server) {
  const authorize = lanSyncRelay(server, { log: true });
  aiRelay(server, {
    authorize,
    env: () => loadEnv("", process.cwd(), "YOUDU_"),
  });
}

const privateDownloads = [
  /\.youdu$/i,
  /\.backup(?: \(\d+\))?\.json$/i,
  /(?:^|[\\/])youdu-raw-storage-[^\\/]*\.json$/i,
  /\.(?:crdownload|part)$/i,
];
const isPrivateDownload = (filename) => privateDownloads.some((pattern) => pattern.test(filename));

// Vite serves public/ before applying server.fs.deny.
function protectPublicDownloads({ middlewares }) {
  middlewares.use((request, response, next) => {
    let pathname;
    try {
      pathname = decodeURIComponent(request.url.split(/[?#]/, 1)[0]);
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (isPrivateDownload(pathname)) {
      response.writeHead(403).end();
      return;
    }
    next();
  });
}

// Every data file, for src/offline-library.js to store on the device: what search needs first,
// then nutrient details and full name tables.
function offlineFoodFiles() {
  const search = /\/(?:manifest|index|names-(?:zh|en)-search)\.json$/;
  return readdirSync("public/data", { recursive: true })
    .map((name) => "/data/" + name.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".json") && !isPrivateDownload(file))
    .sort((a, b) => search.test(b) - search.test(a) || (a < b ? -1 : 1))
    .map((file) => [
      file,
      createHash("sha256")
        .update(readFileSync("public" + file))
        .digest("hex"),
    ]);
}

// The dev server listens on this computer only. To try the app on a phone on
// the same Wi-Fi, build it and use `npm run preview:lan` (static files, no dev
// middleware exposed to the network).
export default defineConfig({
  define: { __OFFLINE_FOOD_FILES__: JSON.stringify(offlineFoodFiles()) },
  build: {
    outDir: "dist/client",
    copyPublicDir: false,
    rollupOptions: {
      output: {
        // Libraries change less often than app code, so browsers can keep them cached.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return "react";
          if (id.includes("node_modules/@phosphor-icons/")) return "icons";
        },
      },
    },
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  preview: { https: lanHttps() },
  server: {
    host: "127.0.0.1",
    fs: {
      // An explicit deny list replaces Vite 6's defaults.
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem}",
        "**/.git/**",
        "*.backup.json",
        "*.youdu",
        "*.backup \\([0-9]*\\).json",
        "youdu-raw-storage-*.json",
        "*.crdownload",
        "*.part",
        "**/.youdu-sync/**",
      ],
    },
    watch: {
      // Browsers can exclusively lock both partial downloads and the final backup on Windows.
      ignored: [...privateDownloads, "**/.youdu-sync/**"],
    },
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [
    react(),
    {
      name: "exclude-private-downloads",
      configureServer(server) {
        protectPublicDownloads(server);
        computerServices(server);
      },
      configurePreviewServer(server) {
        protectPublicDownloads(server);
        serveLocalCa(server);
        computerServices(server);
      },
      generateBundle({ dir }, _bundle, isWrite) {
        const publicDir = this.environment.config.publicDir;
        if (!isWrite || !publicDir || !existsSync(publicDir)) return;
        cpSync(publicDir, dir, {
          recursive: true,
          filter: (source) => !isPrivateDownload(source),
        });
      },
    },
    {
      // App-shell cache list for the service worker (src/sw/service-worker.js).
      name: "service-worker",
      apply: "build",
      generateBundle(_options, bundle) {
        const files = Object.keys(bundle).map((f) => "/" + f);
        const precache = [
          "/",
          "/index.html",
          "/manifest.webmanifest",
          "/icons/icon-192.png",
          "/icons/icon-512.png",
          ...files.filter((f) => f.startsWith("/assets/")),
        ];
        const version = createHash("sha256")
          .update(files.sort().join("|"))
          .digest("hex")
          .slice(0, 12);
        this.emitFile({
          type: "asset",
          fileName: "sw.js",
          source:
            `const PRECACHE = ${JSON.stringify(precache)};\nconst CACHE_VERSION = "${version}";\n` +
            readFileSync("src/sw/service-worker.js", "utf8"),
        });
      },
    },
  ],
});
