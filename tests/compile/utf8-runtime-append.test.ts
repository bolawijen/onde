import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

async function expectOutput(source: string, stdout: string): Promise<void> {
  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(stdout);
  expect(result.stderr).toBe("");
}

test("runtime string compound addition appends one BMP code unit", async () => {
  await expectOutput(`
    let text = "";
    text += String.fromCharCode(0xe9);
    console.log(text);
  `, "é\n");
});

test("runtime string compound addition appends a surrogate pair", async () => {
  await expectOutput(`
    let text = "";
    text += String.fromCharCode(0xd83d, 0xde00);
    console.log(text);
  `, "😀\n");
});

test("runtime string compound addition preserves a prior append", async () => {
  await expectOutput(`
    let text = "";
    text += String.fromCharCode(0x41);
    text += String.fromCharCode(0x42);
    console.log(text);
  `, "AB\n");
});

test("string compound addition rejects non-string operands during compilation", () => {
  for (const value of ["42", "false", "null", "undefined"]) {
    expect(() => compile('let text = ""; text += ' + value + ';'))
      .toThrow("string addition requires a string operand");
  }
});
