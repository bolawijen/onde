import { resolve as pathResolve, dirname as pathDirname, extname as pathExtname, join as pathJoin } from "path";

// The compiler registers this "path" module through src/plugins/path.ts; keep
// dirname as a plugin call so it is lowered by the plugin during self-hosting.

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
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) return undefined;

  const directoryOnly = specifier.endsWith("/");
  const base = pathResolve(pathDirname(importerPath), specifier);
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
  const sourceExtension = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]
    .includes(extension);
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

  for (const candidate of candidates) {
    const canonical = pathResolve(candidate);
    if (exists(canonical)) return canonical;
  }
  return undefined;
}
