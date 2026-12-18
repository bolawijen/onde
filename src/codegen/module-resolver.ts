import { resolve as pathResolve, extname as pathExtname, join as pathJoin } from "path";
import { existsSync } from "fs";

// The compiler registers this "path" module through src/plugins/path.ts.
// Resolve from the importer file and step to its parent in the same path call.
// Avoid a nested dirname plugin call when building the runtime candidate.

function appendExtensionCandidates(candidates: string[], start: number, base: string, extensions: string[]): number {
  for (let index = 0; index < extensions.length; index++) {
    const extension = extensions[index];
    candidates[start] = base + extension;
    start++;
  }
  return start;
}

function appendIndexCandidates(candidates: string[], start: number, base: string, extensions: string[]): number {
  for (let index = 0; index < extensions.length; index++) {
    const extension = extensions[index];
    const indexName = "index" + extension;
    candidates[start] = pathJoin(base, indexName);
    start++;
  }
  return start;
}

function populateModuleCandidates(candidates: string[], importerPath: string, specifier: string): number {
  let isRelativeSpecifier = false;
  if (specifier.startsWith("./")) isRelativeSpecifier = true;
  else if (specifier.startsWith("../")) isRelativeSpecifier = true;
  if (!isRelativeSpecifier) return -1;

  const directoryOnly = specifier.endsWith("/");
  const base = pathResolve(importerPath, "..", specifier);
  const extension = pathExtname(base);
  const importerExtension = pathExtname(importerPath);
  let preferredNodeExtension: string | undefined;
  if (importerExtension === ".mts") preferredNodeExtension = ".mts";
  else if (importerExtension === ".mjs") preferredNodeExtension = ".mts";
  else if (importerExtension === ".cts") preferredNodeExtension = ".cts";
  else if (importerExtension === ".cjs") preferredNodeExtension = ".cts";
  const sourceExtensions = preferredNodeExtension === ".mts"
    ? [".mts", ".ts", ".tsx", ".cts"]
    : preferredNodeExtension === ".cts"
      ? [".cts", ".ts", ".tsx", ".mts"]
      : [".ts", ".tsx", ".mts", ".cts"];
  let sourceExtension = false;
  if (extension === ".ts") sourceExtension = true;
  else if (extension === ".tsx") sourceExtension = true;
  else if (extension === ".mts") sourceExtension = true;
  else if (extension === ".cts") sourceExtension = true;
  else if (extension === ".js") sourceExtension = true;
  else if (extension === ".jsx") sourceExtension = true;
  else if (extension === ".mjs") sourceExtension = true;
  else if (extension === ".cjs") sourceExtension = true;
  // A resolver path can produce at most nine alternatives. Keep the backing
  // array fixed-size so the self-host runtime does not need a growable push.
  let count = 0;
  if (directoryOnly) {
    count = appendIndexCandidates(candidates, count, base, sourceExtensions);
  } else if (extension === ".js") {
    candidates[count++] = base.slice(0, -3) + ".ts";
    candidates[count++] = base.slice(0, -3) + ".tsx";
    candidates[count++] = base;
  } else if (extension === ".jsx") {
    candidates[count++] = base.slice(0, -4) + ".tsx";
    candidates[count++] = base;
  } else if (extension === ".mjs") {
    candidates[count++] = base.slice(0, -4) + ".mts";
    candidates[count++] = base;
  } else if (extension === ".cjs") {
    candidates[count++] = base.slice(0, -4) + ".cts";
    candidates[count++] = base;
  } else if (sourceExtension) {
    candidates[count++] = base;
  } else if (extension) {
    candidates[count++] = base;
    count = appendExtensionCandidates(candidates, count, base, sourceExtensions);
    count = appendIndexCandidates(candidates, count, base, sourceExtensions);
  } else {
    count = appendExtensionCandidates(candidates, count, base, sourceExtensions);
    count = appendIndexCandidates(candidates, count, base, sourceExtensions);
    candidates[count++] = base;
  }
  return count;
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
  const candidates: string[] = ["", "", "", "", "", "", "", "", ""];
  const count = populateModuleCandidates(candidates, importerPath, specifier);
  if (count < 0) return undefined;
  for (let index = 0; index < count; index++) {
    const candidate = candidates[index];
    if (!candidate) continue;
    const canonical = pathResolve(candidate);
    if (exists(canonical)) return canonical;
  }
  return undefined;
}

/** Resolve with the compiler's filesystem plugin without passing a function value. */
export function resolveModulePathSync(importerPath: string, specifier: string): string | undefined {
  const candidates: string[] = ["", "", "", "", "", "", "", "", ""];
  const count = populateModuleCandidates(candidates, importerPath, specifier);
  if (count < 0) return undefined;
  for (let index = 0; index < count; index++) {
    const candidate = candidates[index];
    if (!candidate) continue;
    const canonical = pathResolve(candidate);
    if (existsSync(canonical)) return canonical;
  }
  return undefined;
}
