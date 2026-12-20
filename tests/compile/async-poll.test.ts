import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, compileAndRun } from "../harness";

test("async.poll observes a writable file descriptor", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-async-poll-"));
  const target = join(directory, "payload.txt");
  try {
    const source = `
      import { open, close } from "io";
      import { poll } from "async";

      const fd = open(${JSON.stringify(target)}, "w");
      console.log(poll(fd, 4, 0));
      close(fd);
    `;
    const result = await compileAndRun(source, { cwd: directory });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("1" + String.fromCharCode(10));
    expect(result.stderr).toBe("");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("async.poll rejects an invalid timeout before emitting code", () => {
  expect(() => compile('import { poll } from "async"; poll(0, 1, 2147483648);')).toThrow(RangeError);
});
