import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    emptyOutDir: false,
    sourcemap: false,
    outDir: "dist",
    rollupOptions: {
      input: resolve(__dirname, "src/content/pageTranslator.ts"),
      output: {
        format: "iife",
        name: "WebPageTranslatorContent",
        entryFileNames: "content/pageTranslator.js"
      }
    }
  }
});
