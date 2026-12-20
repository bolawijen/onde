import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileAndRun } from "../harness";

test("io module exposes direct file-descriptor syscalls", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-io-module-"));
  const target = join(directory, "payload.txt");
  try {
    const source = `
      import { open, write } from "io";
      import * as io from "io";

      const fd = open(${JSON.stringify(target)}, "w");
      const count = write(fd, "io backend");
      io.close(fd);
      console.log(count);
    `;
    const result = await compileAndRun(source, { cwd: directory });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("10\\n");
    expect(result.stderr).toBe("");
    expect(readFileSync(target, "utf8")).toBe("io backend");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
