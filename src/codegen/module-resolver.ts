import { resolve as pathResolve, extname as pathExtname, join as pathJoin } from "path";
import { existsSync } from "fs";

// The compiler registers this "path" module through src/plugins/path.ts.
// Resolve from the importer file and step to its parent in the same path call.
// Avoid a nested dirname plugin call when building the runtime candidate.

function moduleCandidates(importerPath: string, specifier: string): string[] | undefined {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;

  const directoryOnly = specifier.endsWith("/");
  const base = pathResolve(importerPath, "..", specifier);
  const extension = pathExtname(base);
  const importerExtension = pathExtname(importerPath);
  const preferredNodeExtension = importerExtension === ".mts" || importerExtension === ".mjs"
    ? ".mts"
    : importerExtension === ".cts" || importerExtension === ".cjs"
      ? ".cts"
      : undefined;
  const sourceExtensions = preferredNodeExtension === ".mts"
    ? [".mts", ".ts", ".tsx", ".cts"]
    : preferredNodeExtension === ".cts"
      ? [".cts", ".ts", ".tsx", ".mts"]
      : [".ts", ".tsx", ".mts", ".cts"];
  const sourceExtension = extension === ".ts" || extension === ".tsx" || extension === ".mts" ||
    extension === ".cts" || extension === ".js" || extension === ".jsx" ||
    extension === ".mjs" || extension === ".cjs";
  const candidates = directoryOnly
    ? sourceExtensions.map((item) => pathJoin(base, "index" + item))
    : extension === ".js"
      ? [base.slice(0, -3) + ".ts", base.slice(0, -3) + ".tsx", base]
    : extension === ".jsx"
      ? [base.slice(0, -4) + ".tsx", base]
    : extension === ".mjs"
      ? [base.slice(0, -4) + ".mts", base]
    : extension === ".cjs"
      ? [base.slice(0, -4) + ".cts", base]
    : sourceExtension
      ? [base]
      : extension
        ? [
            base,
            ...sourceExtensions.map((item) => base + item),
            ...sourceExtensions.map((item) => pathJoin(base, "index" + item)),
          ]
        : [
            ...sourceExtensions.map((item) => base + item),
            ...sourceExtensions.map((item) => pathJoin(base, "index" + item)),
            base,
          ];
  return candidates;
}

/**
 * Resolve a relative TypeScript module specifier against its importer.
 * The existence check is injected so the resolver stays deterministic in tests
 * and can be used by Bun or another filesystem adapter.
 */
export function resolveModulePath(
  importerPath: string,
  specifier: string,
  exists: (candidate: string) => boolean,
): string | undefined {
  const candidates = moduleCandidates(importerPath, specifier);
  if (candidates === undefined) return undefined;
  for (const candidate of candidates) {
    const canonical = pathResolve(candidate);
    if (exists(canonical)) return canonical;
  }
  return undefined;
}

/** Resolve with the compiler's filesystem plugin without passing a function value. */
export function resolveModulePathSync(importerPath: string, specifier: string): string | undefined {
  const candidates = moduleCandidates(importerPath, specifier);
  if (candidates === undefined) return undefined;
  for (const candidate of candidates) {
    const canonical = pathResolve(candidate);
    if (existsSync(canonical)) return canonical;
  }
  return undefined;
}
