import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finishBuild } from "../../node_modules/compiler/build-internals";
import { compile } from "../harness";

export async function runInfiniteSource(source: string): Promise<number> {
  const directory = mkdtempSync(join(tmpdir(), "onde-watchdog-"));
  const executable = join(directory, "program.elf");
  try {
    finishBuild(compile(source), executable);
    const process = Bun.spawn(
      ["timeout", "--preserve-status", "--kill-after=1s", "8s", executable],
      { stdout: "ignore", stderr: "ignore" },
    );
    return await process.exited;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
