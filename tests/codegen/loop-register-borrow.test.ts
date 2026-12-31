import { expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { Bytes } from "../../node_modules/bytes";
import { createContext, FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { currentParseContext } from "../../node_modules/codegen/name";
import { borrowGlobalRegisters } from "../../node_modules/codegen/loop-registers";
import { NAME_LOCATION_GLOBAL, nameVarRegister, readIntern } from "../../node_modules/codegen/name";
import { compile } from "../harness";

function createSymbolContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}

function loopCode(bytes: Buffer): Buffer {
  for (let end = bytes.length - 5; end >= 0; end--) {
    if (bytes[end] !== 0xe9) continue;
    const start = end + 5 + bytes.readInt32LE(end + 1);
    if (start >= 0 && start < end) return bytes.subarray(start, end);
  }
  throw new Error("loop backedge missing");
}

function multiplyImmediate(register: number): Buffer {
  const low = register & 7;
  return Buffer.from([register >= 8 ? 0x4d : 0x48, 0x6b, 0xc0 | (low << 3) | low, 3]);
}

function source(keepCount: number, valueCount: number, usesCacheInLoop = false): string {
  const keep = Array.from({ length: keepCount }, (_, i) => `let keep${i} = ${100 + i};`).join("\n");
  const values = Array.from({ length: valueCount }, (_, i) => `let value${i} = ${i + 1};`).join("\n");
  const updates = Array.from({ length: valueCount }, (_, i) =>
    `value${i} = (value${i} * 3 + ${usesCacheInLoop ? `keep${i % keepCount}` : "1"}) | 0;`,
  ).join("\n");
  const sum = [...Array.from({ length: keepCount }, (_, i) => `keep${i}`),
    ...Array.from({ length: valueCount }, (_, i) => `value${i}`)].join(" + ");
  return `${keep}\n${values}\nfor (let i = 0; i < 20; i++) {\n${updates}\n}\nlet total = ${sum};`;
}

test("loop promotion borrows unused callee-saved global registers and restores their values", () => {
  const ctx = compile(source(6, 9), { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const bytes = Buffer.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
  const code = loopCode(bytes);
  for (const register of [3, 12, 13, 14, 15])
    expect(code.includes(multiplyImmediate(register))).toBe(true);
  for (let index = 0; index < 5; index++) {
    const location = currentParseContext(ctx).globalNameLocations![readIntern(`keep${index}`, ctx)];
    expect(ctx.nameLocationKinds[location]).toBe(NAME_LOCATION_GLOBAL);
    expect(ctx.nameLocationRegisters[location]).toBe(nameVarRegister(index));
    expect(ctx.nameLocationOffsets[location]).toBeGreaterThanOrEqual(0);
  }
});

test("loop promotion does not spill cached globals when the base pool is sufficient", () => {
  const ctx = compile(source(2, 9), { flags: FLAG_REGISTER_ONLY_GLOBALS });
  let borrowed = 0;
  for (let index = 0; index < 2; index++) {
    const location = currentParseContext(ctx).globalNameLocations![readIntern(`keep${index}`, ctx)];
    expect(ctx.nameLocationKinds[location]).toBe(NAME_LOCATION_GLOBAL);
    expect(ctx.nameLocationRegisters[location]).toBe(nameVarRegister(index));
    if (ctx.nameLocationOffsets[location] >= 0) borrowed++;
  }
  expect(borrowed).toBe(1);
});

test("loop promotion adds all free callee-saved registers when no globals own them", () => {
  const ctx = createSymbolContext();
  const registers = [8, 9, 6, 7, 2];
  borrowGlobalRegisters(ctx, [], 10, registers, [], []);
  expect(registers).toEqual([8, 9, 6, 7, 2, 3, 12, 13, 14, 15]);
});

test("loop promotion never borrows a cached register read by the loop", () => {
  const ctx = compile(source(5, 6, true), { flags: FLAG_REGISTER_ONLY_GLOBALS });
  for (let index = 0; index < 5; index++) {
    const location = currentParseContext(ctx).globalNameLocations![readIntern(`keep${index}`, ctx)];
    expect(ctx.nameLocationKinds[location]).toBe(NAME_LOCATION_GLOBAL);
    expect(ctx.nameLocationRegisters[location]).toBe(nameVarRegister(index));
    expect(ctx.nameLocationOffsets[location]).toBe(-1);
  }
});
