import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("mmap module maps anonymous memory", async () => {
  const source = `
    import { mmap } from "mmap";
    const memory = mmap(4096);
    console.log("mmap module ok");
  `;
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("mmap module ok" + String.fromCharCode(10));
  expect(result.stderr).toBe("");
});

test("mmap module rejects sizes above the supported allocation limit", () => {
  expect(() => compile('import { mmap } from "mmap"; mmap(2147483648);')).toThrow(RangeError);
});
