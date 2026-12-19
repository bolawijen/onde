export function isCompilerSource(input: string): boolean {
  if (input.startsWith("src/onde.ts")) return input.endsWith("src/onde.ts");
  if (input.endsWith("/src/onde.ts")) return true;
  return input.endsWith("\\src\\onde.ts");
}


export function isSelfhostBuildInvocation(): boolean {
  const source = Bun.argv[2];
  if (source === undefined) return false;
  return isCompilerSource(source);
}
