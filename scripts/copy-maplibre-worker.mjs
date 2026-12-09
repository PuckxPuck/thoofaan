// MapLibre resolves its worker as ./maplibre-gl-worker.mjs next to the bundle, which the
// bundler renames. Serve an unhashed copy from /vendor and point setWorkerUrl at it.
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("node_modules/maplibre-gl/package.json", "utf8"));
mkdirSync("public/vendor", { recursive: true });
copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", `public/vendor/maplibre-gl-worker-${version}.mjs`);
console.log(`maplibre worker ${version} copied`);
