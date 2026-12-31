import { describe, test, expect } from "bun:test";
import { compile } from "../../harness";
import { createContext } from "../../../node_modules/codegen/context";
import { jmp, patchJump } from "../../../node_modules/codegen/control-flow";
import { readIntern } from "../../../node_modules/codegen/name";

function rel32Target(bytes: Uint8Array, operand: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return operand + 4 + view.getInt32(operand, true);
}

function findJumps(bytes: Uint8Array) {
  const conditional: number[] = [];
  const unconditional: number[] = [];
  for (let i = 0; i + 5 < bytes.length; i++) {
    if (bytes[i] === 0x0f && [0x84, 0x85, 0x8c, 0x8d, 0x8e, 0x8f].includes(bytes[i + 1])) {
      conditional.push(i + 2);
      i += 5;
    } else if (bytes[i] === 0xe9) {
      unconditional.push(i + 1);
      i += 4;
    }
  }
  return { conditional, unconditional };
}

function codeBytes(ctx: ReturnType<typeof compile>): number[] {
  return Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
}

describe("compile:if statement jump patching", () => {
  test("if/else patches the false edge to else and the done edge past else", () => {
    const ctx = compile("if (1 < 2) { let a = 1; } else { let b = 2; }");
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    const jumps = findJumps(bytes);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(jumps.conditional).toHaveLength(1);
    expect(jumps.unconditional).toHaveLength(1);
    for (const operand of [...jumps.conditional, ...jumps.unconditional]) {
      const target = rel32Target(bytes, operand);
      expect(target).toBeGreaterThanOrEqual(0);
      expect(target).toBeLessThanOrEqual(bytes.length);
    }
    expect(rel32Target(bytes, jumps.unconditional[0])).toBe(bytes.length);
  });

  test("if without else patches its false edge to the end", () => {
    const ctx = compile("if (1 < 2) { let onlyThen = 1; }");
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    const jumps = findJumps(bytes);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(jumps.conditional).toHaveLength(1);
    expect(jumps.unconditional).toHaveLength(0);
    expect(rel32Target(bytes, jumps.conditional[0])).toBe(bytes.length);
  });

  test("nested else-if patches every branch exit", () => {
    const ctx = compile(
      "if (1 < 2) { let a = 1; } else if (2 < 3) { let b = 2; } else { let c = 3; }"
    );
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    const jumps = findJumps(bytes);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(jumps.conditional).toHaveLength(2);
    expect(jumps.unconditional).toHaveLength(2);
    for (const operand of [...jumps.conditional, ...jumps.unconditional]) {
      const target = rel32Target(bytes, operand);
      expect(target).toBeGreaterThanOrEqual(0);
      expect(target).toBeLessThanOrEqual(bytes.length);
    }
    expect(jumps.unconditional.map(operand => rel32Target(bytes, operand))).toEqual([
      bytes.length,
      bytes.length
    ]);
  });
  test("nested if/else patches inner and outer branch exits independently", () => {
    const ctx = compile(
      "if (1 < 2) { if (3 < 4) { let a = 1; } else { let b = 2; } } else { let c = 3; }"
    );
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    const jumps = findJumps(bytes);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(jumps.conditional).toHaveLength(2);
    expect(jumps.unconditional).toHaveLength(2);
    for (const operand of [...jumps.conditional, ...jumps.unconditional]) {
      const target = rel32Target(bytes, operand);
      expect(target).toBeGreaterThanOrEqual(0);
      expect(target).toBeLessThanOrEqual(bytes.length);
    }
    const doneTargets = jumps.unconditional.map(operand => rel32Target(bytes, operand));
    expect(doneTargets[0]).toBeLessThan(doneTargets[1]);
    expect(doneTargets[1]).toBe(bytes.length);
  });

  test("conditional rollback retains statements after the discarded branch", () => {
    const baseline = compile("let before = 7; let after = 9;");
    const failed = compile(
      "let before = 7; if (1 < 2) { if (3 < 4) { let inner = 2; missing(); } } let after = 9;"
    );

    expect(codeBytes(failed)).toEqual(codeBytes(baseline));
    expect(failed.vars).toEqual(baseline.vars);
    expect(readIntern("before", failed)).toBeGreaterThanOrEqual(0);
    expect(readIntern("after", failed)).toBeGreaterThanOrEqual(0);
    expect(readIntern("inner", failed)).toBe(-1);
    expect(failed.warnings.size).toBeGreaterThan(0);
  });

  test("forward function references inside conditionals remain valid", () => {
    const ctx = compile("if (1 < 2) { later(); } function later() {}");
    expect(Array.from(ctx.warnings)).toEqual([]);
  });

  test("resolving an earlier forward call preserves a later conditional checkpoint", () => {
    const baseline = compile("later(); function later() {}");
    const ctx = compile("later(); if (true) { missing(); } function later() {}");
    expect(ctx.warningMessages).toEqual(["discarded conditional containing unresolved function missing"]);
    expect(codeBytes(ctx)).toEqual(codeBytes(baseline));
    expect(ctx.functionReferenceIdentifiers).toEqual([-1]);
  });

  test("multiple unresolved conditionals truncate every checkpoint column together", () => {
    const baseline = compile("let before = 7; let after = 9;");
    const failed = compile(
      "let before = 7; if (1 < 2) { let first = 1; missingFirst(); } " +
      "if (2 < 3) { let second = 2; missingSecond(); } let after = 9;"
    );

    expect(codeBytes(failed)).toEqual(codeBytes(baseline));
    expect(failed.vars).toEqual(baseline.vars);
    expect(readIntern("before", failed)).toBeGreaterThanOrEqual(0);
    expect(readIntern("after", failed)).toBeGreaterThanOrEqual(0);
    expect(readIntern("first", failed)).toBe(-1);
    expect(readIntern("second", failed)).toBe(-1);
    expect(failed.warnings.size).toBeGreaterThan(0);
  });

  test("jump patching rejects operands and targets outside emitted code", () => {
    const ctx = createContext();
    const operand = jmp(ctx);

    expect(() => patchJump(operand, ctx.instructs.length + 1, ctx)).toThrow(RangeError);
    expect(() => patchJump(-1, ctx.instructs.length, ctx)).toThrow(RangeError);
    expect(() => patchJump(ctx.instructs.length - 3, ctx.instructs.length, ctx)).toThrow(RangeError);
  });

  test("failed nested branch rolls back all enclosing conditional code and bindings", () => {
    const baseline = compile("let outside = 7;");
    const failed = compile(
      "let outside = 7; if (1 < 2) { let outer = 1; if (3 < 4) { let inner = 2; missing(); } }"
    );

    expect(codeBytes(failed)).toEqual(codeBytes(baseline));
    expect(failed.vars).toEqual(baseline.vars);
    expect(readIntern("outside", failed)).toBeGreaterThanOrEqual(0);
    expect(readIntern("outer", failed)).toBe(-1);
    expect(readIntern("inner", failed)).toBe(-1);
    expect(failed.warnings.size).toBeGreaterThan(0);
  });

});

test("an unresolved condition does not mask a later syntax error", () => {
  const source = "if (state.ready) {} ";
  expect(compile(source).warningMessages).toContain("source IfStatement condition is unsupported");
  expect(() => compile(source + "if (1 + ) {}")).toThrow("expected a value");
  expect(() => compile(source + "let x = state.bad;")).toThrow("unresolved property state.bad");
});
