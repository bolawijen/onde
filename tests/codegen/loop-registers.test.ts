import { expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { NAME_LOCATION_GLOBAL, readIntern } from "../../node_modules/codegen/name";
import { PATCH_RIP_REL32 } from "../../node_modules/codegen/patch";
import { compile } from "../harness";

const declarations = `
  let a = 1; let b = 2; let c = 3; let d = 4; let e = 5; let f = 6;
  let x = 7; let y = 8; let z = 9; let w = 10;
`;

function loop(body: string) {
  const ctx = compile(declarations + "for (let i = 0; i < 20; i++) {" + body +
    "} let sum = a + b + c + d + e + f + x + y + z + w;",
    { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const bytes = Buffer.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
  // Locate the backward near jump, then check relocations against the loop range.
  for (let end = bytes.length - 5; end >= 0; end--) {
    if (bytes[end] !== 0xe9) continue;
    const start = end + 5 + bytes.readInt32LE(end + 1);
    if (start < 0 || start >= end) continue;
    const patches = ctx.patchOffsets.filter((position, index) =>
      position >= start && position < end && ctx.patchKinds[index] !== PATCH_RIP_REL32);
    return { ctx, patches, code: bytes.subarray(start, end), end };
  }
  throw new Error("loop backedge missing");
}

test("scalar loops promote five spilled globals and restore their data homes on exit", () => {
  const { ctx, code, patches, end } = loop(`
    x = (x * 3 + a) | 0;
    y = (y * 5 + b) | 0;
    z = (z * 7 + c) | 0;
    w = (w * 9 + d) | 0;
  `);
  expect(patches).toEqual([]);
  expect(code.includes(Buffer.from([0x48, 0x83, 0xec, 8]))).toBe(false);
  for (const name of ["x", "y", "z", "w", "i"]) {
    const row = ctx.currentParseContext!.globalNameLocations![readIntern(name, ctx)];
    expect(ctx.nameLocationKinds[row]).toBe(NAME_LOCATION_GLOBAL);
    expect(ctx.nameLocationRegisters[row]).toBe(-1);
    const offset = ctx.nameLocationOffsets[row];
    const accesses = ctx.patchIndexes.filter((index, i) => index === offset && ctx.patchOffsets[i] > end);
    expect(accesses.length).toBe(name === "i" ? 1 : 2);
  }
});

test("break and continue share the loop homes, with no writeback for read-only inputs", () => {
  const { ctx, patches, end } = loop("if (i === 2) continue; x = x + y; if (x > 30) break;");
  expect(patches).toEqual([]);
  const offset = ctx.nameLocationOffsets[ctx.currentParseContext!.globalNameLocations![readIntern("y", ctx)]];
  expect(ctx.patchIndexes.filter((index, i) => index === offset && ctx.patchOffsets[i] > end)).toHaveLength(1);
});

test("calls, remainder and nested loops keep the normal memory path", () => {
  for (const body of ["x = x % 5;", "x = Bun.nanoseconds();", "while (x < y) { x++; }"])
    expect(loop(body).patches.length).toBeGreaterThan(0);
});

test("plain binary and compound additions read their register operand directly", () => {
  const { code } = loop("x = x + a; y += a;");
  // add r9,r12 and add rsi,r12
  expect(code.includes(Buffer.from([0x4d, 0x01, 0xe1, 0x4c, 0x01, 0xe6]))).toBe(true);
});

test("higher precedence and postfix operators still evaluate the whole right operand", () => {
  const { code } = loop("x = x + a * 7; y = y + b++;");
  expect(code.includes(Buffer.from([0x4d, 0x6b, 0xd2, 7]))).toBe(true);
  expect(code.includes(Buffer.from([0x49, 0x83, 0xc5, 1]))).toBe(true);
});

test("loop planning tracks nested delimiters and rejects every division and remainder form", () => {
  expect(loop("if ((x < y)) { x++; } else { y--; } z += x;").patches).toEqual([]);
  for (const body of ["x = x / 2;", "x = x % 2;", "x /= 2;", "x %= 2;"])
    expect(loop(body).patches.length).toBeGreaterThan(0);
});
