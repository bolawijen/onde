export function isCompilerSource(input: string): boolean {
  if (input.startsWith("src/onde.ts")) return input.endsWith("src/onde.ts");
  if (input.endsWith("/src/onde.ts")) return true;
  return input.endsWith("\\src\\onde.ts");
}

export function usesNativeParser(argv: readonly string[]): boolean {
  const launcher = argv[1];
  if (launcher === undefined) return true;
  if (launcher.endsWith(".ts")) return false;
  if (launcher.endsWith("bin/onde") || launcher.endsWith("\\bin\\onde")) {
    // The bootstrap executable must use the native parser when compiling the
    // compiler itself. Ordinary programs keep the TypeScript parser path.
    const source = argv[2];
    if (source === undefined) return false;
    return isCompilerSource(source);
  }
  return true;
}

export function isSelfhostBuildInvocation(): boolean {
  const source = Bun.argv[2];
  if (source === undefined) return false;
  return isCompilerSource(source);
}
