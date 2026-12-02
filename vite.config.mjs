import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cpSync, existsSync } from "node:fs";

const privateDownloads = [/\.backup(?: \(\d+\))?\.json$/i, /\.(?:crdownload|part)$/i];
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

export default defineConfig({
  build: {
    outDir: "dist/client",
    copyPublicDir: false,
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  server: {
    host: "0.0.0.0",
    allowedHosts: ["terminal.local"],
    fs: {
      // An explicit deny list replaces Vite 6's defaults.
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "*.backup.json", "*.backup \\([0-9]*\\).json", "*.crdownload", "*.part"],
    },
    watch: {
      // Browsers can exclusively lock both partial downloads and the final backup on Windows.
      ignored: privateDownloads,
    },
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [
    react(),
    {
      name: "exclude-private-downloads",
      configureServer: protectPublicDownloads,
      configurePreviewServer: protectPublicDownloads,
      generateBundle({ dir }, _bundle, isWrite) {
        const publicDir = this.environment.config.publicDir;
        if (!isWrite || !publicDir || !existsSync(publicDir)) return;
        cpSync(publicDir, dir, {
          recursive: true,
          filter: (source) => !isPrivateDownload(source),
        });
      },
    },
  ],
});
