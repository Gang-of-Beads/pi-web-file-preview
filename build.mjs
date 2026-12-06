import { rm } from "node:fs/promises";
import * as esbuild from "esbuild";

/**
 * PI WEB loads a plugin's browser module as-is, without an import map, so the browser entry is one
 * self-contained file. The Pi extension is bundled too, leaving out what Pi itself provides to every
 * extension (its own packages and TypeBox), so the package needs no runtime dependencies.
 */
await rm("dist", { recursive: true, force: true });
const shared = { bundle: true, format: "esm", target: "es2022", legalComments: "eof", logLevel: "info" };
await esbuild.build({ ...shared, entryPoints: ["src/pi-web-plugin.ts"], outfile: "dist/browser/pi-web-plugin.js", platform: "browser" });
await esbuild.build({ ...shared, entryPoints: ["src/extension.ts"], outfile: "dist/extension.js", platform: "node", external: ["@earendil-works/*", "typebox"] });
