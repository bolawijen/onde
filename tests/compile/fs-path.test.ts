import { expect, test } from "bun:test";
import "../../src/plugins/index";
import { generate } from "../../src/codegen";
import { createContext } from "../../src/codegen/context";
import { loadModules } from "../../src/plugin";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";

function compileNative(source: string) {
  const ctx = createContext();
  ctx.modules = loadModules();
  return generate(parse(toBytes(source)), ctx);
}

test("native openSync accepts an output path selected from argv", () => {
  const ctx = compileNative(`
    import { openSync } from "fs";
    const inline = Bun.argv[2] === "-e";
    const out = inline ? Bun.argv[5] : Bun.argv[4];
    openSync(out, "w");
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native openSync tracks argv paths through parenthesized conditional branches", () => {
  const ctx = compileNative(`
    import { openSync } from "fs";
    const inline = Bun.argv[2] === "-e";
    const out = inline ? (Bun.argv[5]) : ((Bun.argv[4]));
    openSync(out, "w");
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native openSync rejects a numeric variable as a path", () => {
  expect(() => compileNative(`
    import { openSync } from "fs";
    const out = 42;
    openSync(out, "w");
  `)).toThrow("openSync path must be a compile-time string or argv string variable");
});

test("native openSync accepts the empty string as a compile-time path edge case", () => {
  const ctx = compileNative(`import { openSync } from "fs"; openSync("", "w");`);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
