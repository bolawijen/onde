// import { test, expect } from "bun:test";
// import { parse, compile } from "../harness";
// import { readIntern } from "../../src/name";
// import { rmSync } from "fs";

// test("Math.max: float literals lower through SSE2 and mark the result as float", () => {
//   const ctx = compile(`const best = Math.max(1.25, 2.5);`);
//   const id = readIntern("best", ctx);
//   expect(ctx.floatVars[id]).toBe(1);
//   expect(Buffer.from(ctx.instructs.bytes()).includes(Buffer.from([0xf2, 0x40, 0x0f, 0x5f, 0xc1]))).toBe(true);
// });

// test("Math.max: float variables pass as raw binary64 register values", () => {
//   const ctx = compile(`const left = -3.75; const right = 2.125; const best = Math.max(left, right);`);
//   expect(ctx.floatVars[readIntern("left", ctx)]).toBe(1);
//   expect(ctx.floatVars[readIntern("right", ctx)]).toBe(1);
//   expect(ctx.floatVars[readIntern("best", ctx)]).toBe(1);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x5f);
// });

// test("Math.max: float type survives assignment and unary negation", () => {
//   const ctx = compile(`const raw = 2.25; let copy = raw; copy = -copy; Math.max(copy, raw);`);
//   expect(ctx.floatVars[readIntern("raw", ctx)]).toBe(1);
//   expect(ctx.floatVars[readIntern("copy", ctx)]).toBe(1);
//   expect(Buffer.from(ctx.instructs.bytes()).includes(Buffer.from([0x49, 0x0f, 0xba]))).toBe(true);
// });

// test("Math.max: nonnumeric arguments fail with a clear compile error", () => {
//   expect(() => compile(`Math.max("x", 2);`)).toThrow("Math.max arguments must be numeric expressions");
// });

// test("Math.max: no arguments produce negative infinity", () => {
//   const ctx = compile(`const best = Math.max();`);
//   expect(Buffer.from(ctx.instructs.bytes()).includes(Buffer.from([0x48, 0xb8, 0, 0, 0, 0, 0, 0, 0xf0, 0xff]))).toBe(true);
// });

// test("Math.max: NaN input emits the unordered-result path", () => {
//   const ctx = compile(`const best = Math.max(NaN, 1);`);
//   expect(Buffer.from(ctx.instructs.bytes()).includes(Buffer.from([0x0f, 0x8a]))).toBe(true);
// });

// test("float arithmetic: addition lowers to ADDSD", () => {
//   const ctx = compile(`const result = 1.5 + 2.25;`);
//   expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x58);
// });

// test("float arithmetic: subtraction lowers to SUBSD", () => {
//   const ctx = compile(`const result = 1.5 - 2.25;`);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x5c);
// });

// test("float arithmetic: multiplication lowers to MULSD", () => {
//   const ctx = compile(`const result = 1.5 * 2.25;`);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x59);
// });

// test("float arithmetic: division lowers to DIVSD", () => {
//   const ctx = compile(`const result = 3.5 / 2;`);
//   expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x5e);
// });

// test("Math.max: accepts arithmetic expressions", () => {
//   const ctx = compile(`const best = Math.max(1.25 + 2.5, 4.0);`);
//   expect(ctx.floatVars[readIntern("best", ctx)]).toBe(1);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x58);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x5f);
// });

// test("Math.max: runtime arithmetic executes without crashing", async () => {
//   const out = await compile(`let value = 1.5; const best = Math.max(value * 2 + 0.5, 4.0 / 2); console.log("ok");`);
//   try {
//     const result = (await Bun.$`./${out}`.text()).trim();
//     expect(result).toBe("ok");
//   } finally {
//     rmSync(out, { force: true });
//   }
// });

// test("float arithmetic: compound assignment lowers to SSE2", () => {
//   const ctx = compile(`let value = 1.5; value += 2.25;`);
//   expect(ctx.floatVars[readIntern("value", ctx)]).toBe(1);
//   expect(Array.from(ctx.instructs.bytes())).toContain(0x58);
// });
