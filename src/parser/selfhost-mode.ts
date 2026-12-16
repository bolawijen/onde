export function isCompilerSource(input: string): boolean {
  if (input.endsWith("src/onde.ts")) return true;
  return input.endsWith("src\\onde.ts");
}

export function usesNativeParser(launcher: string | undefined): boolean {
  if (launcher === undefined) return true;
  if (launcher.endsWith(".ts")) return false;
  if (launcher.endsWith("bin/onde")) return false;
  if (launcher.endsWith("\\bin\\onde")) return false;
  return true;
}

export function isSelfhostBuildInvocation(): boolean {
  const source = Bun.argv[2];
  if (source === undefined) return false;
  return isCompilerSource(source);
}
