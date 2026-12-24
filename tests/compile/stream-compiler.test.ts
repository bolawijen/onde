import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen";
import { compileStream } from "../../node_modules/compiler/stream";
import { compileAndRun } from "../harness";

test("stream compiler builds a console expression directly into instructions", () => {
  const source = new Bytes(0);
  source.writeUtf8('console.log("first", \'second\');');
  const context = createContext();

  expect(compileStream(source, context)).toBe(1);
  expect(context.instructs.length).toBeGreaterThan(0);
  expect(new TextDecoder().decode(context.internPool.buffer.subarray(0, context.internPool.length)))
    .toBe("first second\n");
});

test("stream compiler rolls back partial output when an expression is unsupported", () => {
  const source = new Bytes(0);
  source.writeUtf8('console.log("first"); value;');
  const context = createContext();
  context.instructs.push(0x90);
  context.internPool.push(0x41);

  expect(compileStream(source, context)).toBeUndefined();
  expect(context.instructs.length).toBe(1);
  expect(context.instructs.getUint8(0)).toBe(0x90);
  expect(context.internPool.length).toBe(1);
  expect(context.internPool.getUint8(0)).toBe(0x41);
});

test("compiler entry streams static console expressions to a native executable", async () => {
  const result = await compileAndRun('console.log("first", "second"); console.log("done");');
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("first second\ndone\n");
  expect(result.stderr).toBe("");
});

test("stream compiler emits arithmetic instructions with operator precedence", () => {
  const source = new Bytes(0);
  source.writeUtf8("console.log(1 + 2 * 3);");
  const context = createContext();

  expect(compileStream(source, context)).toBe(1);
  const instructions = context.instructs.buffer.subarray(0, context.instructs.length);
  expect(Array.from(instructions)).toContain(0x01);
  expect(Array.from(instructions)).toContain(0xaf);
  expect(context.internPool.length).toBeGreaterThan(0);
});

test("compiler entry executes streamed integer expressions", async () => {
  const result = await compileAndRun("console.log(1 + 2 * 3); console.log((10 - 4) * 2);");
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("7\\n12\\n");
  expect(result.stderr).toBe("");
});
