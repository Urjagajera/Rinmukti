import { existsSync } from "node:fs";
import path from "node:path";

let loaded = false;

/**
 * Loads settings from the project's .env file (see .env.example) into process.env, once.
 * Values already set in the environment win. Uses Node's built-in reader, no extra package.
 * Looks in the current folder and its parents, so it works from the repo root and from workspaces.
 */
export function loadDotEnv(): string | null {
  if (loaded) return null;
  loaded = true;
  let dir = process.cwd();
  for (let i = 0; i < 4; i++) {
    const file = path.join(dir, ".env");
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return file;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}
