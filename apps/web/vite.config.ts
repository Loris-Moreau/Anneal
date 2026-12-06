/**
 * Vite builds the web app and runs its tests. `base: "./"` makes asset paths relative, so the built folder works from any
 * address (GitHub Pages under a repository name, a local file server, or a subfolder).
 */
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { outDir: "dist", sourcemap: false },
  test: { include: ["test/**/*.test.{ts,tsx}"], globals: true },
});
