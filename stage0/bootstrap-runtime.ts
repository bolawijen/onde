import { delimiter, posix, win32 } from "node:path";

/** Return Bun executable candidates from PATH without invoking a shell. */
export function bunExecutableCandidates(platform: string, pathValue: string | undefined): string[] {
  const separator = platform === "win32" ? ";" : delimiter;
  const pathApi = platform === "win32" ? win32 : posix;
  const executable = platform === "win32" ? "bun.exe" : "bun";
  const entries = pathValue === undefined ? [] : pathValue.split(separator);
  const candidates: string[] = [];

  for (const entry of entries) {
    if (entry.length === 0) continue;
    const candidate = pathApi.join(entry, executable);
    if (!candidates.includes(candidate)) candidates.push(candidate);
  }

  return candidates;
}

/** Re-enable Bun's experimental shared-memory thread globals in child processes. */
export function bunThreadArguments(threadsAvailable: boolean): string[] {
  return threadsAvailable ? ["--useJSThreads"] : [];
}
