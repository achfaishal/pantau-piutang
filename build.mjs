import { build } from "vite";

await build({
  configFile: false,
  build: {
    ssr: "server/worker.js",
    outDir: "dist/server",
    emptyOutDir: false,
    rollupOptions: { output: { entryFileNames: "index.js", format: "es" } },
  },
});
console.log("Bundled server worker added to the Sites artifact.");
