import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("typed-array BYTES_PER_ELEMENT values are compile-time constants", async () => {
  const result = await compileAndRun(`
    console.log(Int8Array.BYTES_PER_ELEMENT);
    console.log(Uint8Array.BYTES_PER_ELEMENT);
    console.log(Int16Array.BYTES_PER_ELEMENT);
    console.log(Uint16Array.BYTES_PER_ELEMENT);
    console.log(Int32Array.BYTES_PER_ELEMENT);
    console.log(Uint32Array.BYTES_PER_ELEMENT);
    console.log(Uint64Array.BYTES_PER_ELEMENT);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\\n1\\n2\\n2\\n4\\n4\\n8\\n");
  expect(result.stderr).toBe("");
});
