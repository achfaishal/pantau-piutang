import { copyFile, mkdir } from "node:fs/promises";

await mkdir("dist/server", { recursive: true });
await copyFile("server/worker.js", "dist/server/index.js");
console.log("Server worker added to the Sites artifact.");
