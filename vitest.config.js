import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    clearMocks: true,
    environment: "node",
    include: ["tests/**/*.test.{js,ts}"],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
