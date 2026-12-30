import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finishBuild } from "../../node_modules/compiler/build-internals";
import { compile } from "../harness";

export async function runInfiniteSourceWithElapsed(
  source: string,
): Promise<{ exitCode: number; elapsedMs: number }> {
  const directory = mkdtempSync(join(tmpdir(), "onde-watchdog-"));
  const executable = join(directory, "program.elf");
  try {
    finishBuild(compile(source), executable);
    const start = Bun.nanoseconds();
    const process = Bun.spawn(
      ["timeout", "--preserve-status", "--kill-after=1s", "8s", executable],
      { stdout: "ignore", stderr: "ignore" },
    );
    const exitCode = await process.exited;
    return { exitCode, elapsedMs: (Bun.nanoseconds() - start) / 1_000_000 };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function runInfiniteSource(source: string): Promise<number> {
  return (await runInfiniteSourceWithElapsed(source)).exitCode;
}
