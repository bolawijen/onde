import path from "path";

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

  const base = path.resolve(path.dirname(importerPath), specifier);
  const extension = path.extname(base);
  const candidates = extension === ".js"
    ? [base.slice(0, -3) + ".ts", base.slice(0, -3) + ".tsx", base]
    : extension === ".jsx"
      ? [base.slice(0, -4) + ".tsx", base]
      : extension === ".mjs"
        ? [base.slice(0, -4) + ".mts", base]
        : extension === ".cjs"
          ? [base.slice(0, -4) + ".cts", base]
          : extension
        ? [base]
        : [
            base + ".ts",
            base + ".tsx",
            base + ".mts",
            base + ".cts",
            path.join(base, "index.ts"),
            path.join(base, "index.tsx"),
            path.join(base, "index.mts"),
            path.join(base, "index.cts"),
            base,
          ];

  for (const candidate of candidates) {
    const canonical = path.resolve(candidate);
    if (exists(canonical)) return canonical;
  }
  return undefined;
}
