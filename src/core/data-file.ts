import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** JSON shipped in src/data and copied to dist/data by the build. */
export function readDataJson<T>(name: string): T {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, "../data", name), join(here, "../../src/data", name)];
  for (const path of candidates) {
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as T;
  }
  throw new Error(`No está el archivo de datos ${name}`);
}
