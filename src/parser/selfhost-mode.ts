function isCompilerSource(input: string): boolean {
  return input === "src/onde.ts" || input.endsWith("/src/onde.ts") || input.endsWith("\\src\\onde.ts");
}

export function usesNativeParser(argv: readonly string[]): boolean {
  const launcher = argv[1] ?? "";
  const runningBootstrap = launcher.endsWith(".ts") ||
    launcher === "bin/onde" || launcher.endsWith("/bin/onde") || launcher.endsWith("\\bin\\onde");
  return !runningBootstrap;
}

export function isSelfhostBuildInvocation(argv: readonly string[]): boolean {
  return isCompilerSource(argv[2] ?? "");
}
