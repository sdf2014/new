import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: true,
    sourcemap: false,
    outDir: "dist",
    rollupOptions: {
      input: resolve(__dirname, "src/content/youtube.ts"),
      output: {
        format: "iife",
        name: "YoutubeBilingualSubtitleContent",
        entryFileNames: "content/youtube.js"
      }
    }
  }
});
