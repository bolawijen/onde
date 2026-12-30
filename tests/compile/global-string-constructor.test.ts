import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("String converts primitive constants", async () => {
  const result = await compileAndRun(`
    console.log(String());
    console.log(String("text"));
    console.log(String(42));
    console.log(String(1.5));
    console.log(String(true));
    console.log(String(false));
    console.log(String(null));
    console.log(String(undefined));
    console.log(String({}));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("\ntext\n42\n1.5\ntrue\nfalse\nnull\nundefined\n[object Object]\n");
});

test("String converts runtime integer values and preserves runtime strings", async () => {
  const result = await compileAndRun(`
    function stringify(value: number) { return String(value); }
    function echo(value: string) { return String(value); }
    console.log(stringify(12345));
    console.log(echo("ready"));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("12345\nready\n");
});

test("String constructor preserves runtime string methods", () => {
  const ctx = compile('function tail(value: string) { return value.slice(1); } const text = tail("hello");');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});
