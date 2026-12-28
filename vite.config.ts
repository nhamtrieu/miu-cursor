import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: { port: 1430, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: {
    target: "safari16",
    rolldownOptions: { input: ["index.html", "settings.html", "playground.html"] },
  },
});
