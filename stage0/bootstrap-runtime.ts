/** Preserve TypeScript loader flags in Node.js parser worker threads. */
export function nodeWorkerExecArguments(execArgv: readonly string[]): string[] {
  return [...execArgv];
}
