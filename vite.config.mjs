import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The dev server listens on this computer only. To try the app on a phone on
// the same Wi-Fi, build it and use `npm run preview:lan` (static files, no dev
// middleware exposed to the network).
export default defineConfig({
  build: {
    outDir: "dist/client",
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  server: {
    host: "127.0.0.1",
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [react()],
});
