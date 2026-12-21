import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

async function expectOutput(source: string, stdout: string): Promise<void> {
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(stdout);
  expect(result.stderr).toBe("");
}

test("UTF-8 two-byte code point uses masks and shifts", async () => {
  await expectOutput(`
    function decodeTwo(lead: number, tail: number): number {
      return ((lead & 0x1f) << 6) | (tail & 0x3f);
    }
    console.log(decodeTwo(0xc3, 0xa9));
  `, "233\\n");
});

test("UTF-8 three-byte code point uses masks and shifts", async () => {
  await expectOutput(`
    function decodeThree(lead: number, middle: number, tail: number): number {
      return ((lead & 0x0f) << 12) | ((middle & 0x3f) << 6) | (tail & 0x3f);
    }
    console.log(decodeThree(0xe2, 0x82, 0xac));
  `, "8364\\n");
});

test("UTF-8 four-byte code point uses masks and shifts", async () => {
  await expectOutput(`
    function decodeFour(lead: number, second: number, third: number, tail: number): number {
      return ((lead & 0x07) << 18) | ((second & 0x3f) << 12) |
        ((third & 0x3f) << 6) | (tail & 0x3f);
    }
    console.log(decodeFour(0xf0, 0x9f, 0x98, 0x80));
  `, "128512\\n");
});

test("UTF-8 surrogate splitting uses subtraction, shift, and mask", async () => {
  await expectOutput(`
    function highSurrogate(codePoint: number): number {
      const adjusted = codePoint - 0x10000;
      return 0xd800 + (adjusted >> 10);
    }
    function lowSurrogate(codePoint: number): number {
      const adjusted = codePoint - 0x10000;
      return 0xdc00 + (adjusted & 0x3ff);
    }
    console.log(highSurrogate(0x1f600), lowSurrogate(0x1f600));
  `, "55357 56832\\n");
});
