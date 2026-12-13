// Catalog themes made from parts: each themes/src/<family>/<id>.src.css,
// with {{include:file.css}} and {{font:file.woff2}} resolved relative to its
// folder, becomes themes/<id>.css. Fixes land in every theme of a family.
// A <id>.builtin.src.css becomes the built-in src-tauri/themes/<id>.css
// instead (LazyMess's Default).
//
// Usage: bun run build:theme-sources (then bun run build:themes for the index)
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const THEMES = join(import.meta.dir, "../../themes");
const SOURCES = join(THEMES, "src");
const SUFFIX = ".src.css";
const BUILT_IN_SUFFIX = ".builtin.src.css";
const BUILT_IN = join(import.meta.dir, "../../src-tauri/themes");

/** A source file's text with its placeholders filled in. */
export function resolve(file: string): string {
  const folder = dirname(file);
  return readFileSync(file, "utf8")
    .replace(/\{\{include:([\w./-]+)\}\}\n?/g, (_, path: string) => resolve(join(folder, path)))
    .replace(
      /\{\{font:([\w./-]+)\}\}/g,
      (_, path: string) =>
        `url("data:font/woff2;base64,${readFileSync(join(folder, path)).toString("base64")}")`,
    );
}

/** Each built theme's path in themes/, with the CSS its sources make. */
export function builtThemes(): Map<string, string> {
  const themes = new Map<string, string>();
  for (const family of readdirSync(SOURCES, { withFileTypes: true })) {
    if (!family.isDirectory()) continue;
    for (const name of readdirSync(join(SOURCES, family.name)).sort()) {
      if (!name.endsWith(SUFFIX)) continue;
      const builtIn = name.endsWith(BUILT_IN_SUFFIX);
      const id = name.slice(0, -(builtIn ? BUILT_IN_SUFFIX : SUFFIX).length);
      const path = join(builtIn ? BUILT_IN : THEMES, `${id}.css`);
      if (themes.has(path)) throw new Error(`two sources build ${id}.css`);
      themes.set(path, resolve(join(SOURCES, family.name, name)));
    }
  }
  return themes;
}

if (import.meta.main) {
  for (const [path, css] of builtThemes()) writeFileSync(path, css);
}
