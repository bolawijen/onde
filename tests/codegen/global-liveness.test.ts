import { expect, test } from "bun:test";
import { FLAG_REGISTER_ONLY_GLOBALS } from "../../node_modules/codegen/context";
import { readIntern, readGlobalNameRegister } from "../../node_modules/codegen/name";
import { globalLastUses } from "../../node_modules/compiler/global-liveness";
import { createParseContext } from "../../node_modules/parser/parse";
import { compile, toBytes } from "../harness";

function homes(source: string) {
  const ctx = compile(source, { flags: FLAG_REGISTER_ONLY_GLOBALS });
  const register = (name: string) => ctx.nameLocationRegisters[ctx.currentParseContext!.globalNameLocations![readIntern(name, ctx)]];
  return { ctx, register };
}

test("successive scalar declarations reuse dead registers without spilling", () => {
  const { ctx, register } = homes(`
    let root = 17; let a = root + 1; let b = a + 1; let c = b + 1;
    let d = c + 1; let e = d + 1; let f = e + 1; let g = f + 1;
  `);
  expect(register("root")).toBe(register("b"));
  expect(register("a")).not.toBe(register("b"));
  expect(new Set(ctx.nameLocationRegisters).size).toBe(2);
  expect(ctx.nameLocationOffsets.every(offset => offset === -1)).toBe(true);
  expect(readGlobalNameRegister(readIntern("root", ctx), ctx)).toBeUndefined();
});

test("an initializer can die before a loop but loop-carried values stay live through its step", () => {
  const { register } = homes(`
    let seed = 3; let sum = seed; let delta = 2;
    for (let i = 0; i < 5; i++) {
      sum = sum + delta;
      let temp = sum + 1;
      if (i === 2) continue;
      sum = temp;
    }
    let result = sum;
  `);
  expect(register("delta")).toBe(register("seed"));
  expect(new Set(["delta", "sum", "i", "temp"].map(register)).size).toBe(4);
  expect(register("result")).toBe(register("delta"));
});

test("branches, later writes and opaque template substitutions keep their bindings", () => {
  const { register } = homes(`
    let a = 3; let b = 4; let c = 5;
    if (c) { a = 7; } else { b = 9; }
    let d = 6;
    let text = \`sum=\${a + b}\`;
    c = d;
  `);
  expect(new Set(["a", "b", "c", "d"].map(register)).size).toBe(4);
});

test("global expiry columns follow last use order and retain the template barrier", () => {
  const text = "let a = 0; let b = a; b = b + a; let c = `sum=${b}`; a = c;";
  const scan = createParseContext(toBytes(text));
  const names: string[] = [], ends: number[] = [];
  globalLastUses(scan, names, ends);
  expect(names).toEqual(["b", "a", "c"]);
  expect(ends).toEqual([text.lastIndexOf("`") + 1, text.lastIndexOf("a") + 1, text.lastIndexOf("c") + 1]);
  expect([scan.index, scan.tokenStart, scan.tokenIndex]).toEqual([0, 0, undefined]);
});
