import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: false,
    sourcemap: false,
    outDir: "dist",
    rollupOptions: {
      input: resolve(__dirname, "src/popup/popup.ts"),
      output: {
        format: "es",
        entryFileNames: "popup/popup.js"
      }
    }
  }
});
