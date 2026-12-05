import { defineConfig } from "vitest/config";

// The standalone frontend is served by the gateway under /metre/ and must
// never share build chunks or runtime with the legacy / Control UI.
export default defineConfig({
  base: "/metre/",
  build: {
    outDir: "../../dist/metre-web",
    emptyOutDir: true,
    sourcemap: false,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
