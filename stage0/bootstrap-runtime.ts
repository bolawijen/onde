/** Preserve only Node.js hooks needed to load TypeScript in parser workers. */
export function nodeWorkerExecArguments(execArgv: readonly string[]): string[] {
  const args: string[] = [];
  for (let index = 0; index < execArgv.length; index++) {
    const arg = execArgv[index];
    if (arg === "--import" || arg === "--require" || arg === "-r") {
      const value = execArgv[index + 1];
      if (value !== undefined) {
        args.push(arg, value);
        index++;
      }
    } else if (
      arg.startsWith("--import=") ||
      arg.startsWith("--require=") ||
      arg.startsWith("-r=")
    ) {
      args.push(arg);
    }
  }
  return args;
}
