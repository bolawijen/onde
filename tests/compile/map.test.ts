import { expect, test } from "bun:test";
import { compile as compileNative, compileAndRun } from "../harness";

test("Map construction, methods, and size lower through the native source path", () => {
  const ctx = compileNative(`
    const values = new Map<string, number>();
    values.set("alpha", 7);
    const value = values.get("alpha");
    const present = values.has("alpha");
    const size = values.size;
    values.delete("alpha");
    values.clear();
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Set construction and add/has lower through the native source path", () => {
  const ctx = compileNative(`
    const seen = new Set<string>();
    seen.add("alpha");
    const present = seen.has("alpha");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Map and Set compare runtime string keys by contents", () => {
  const ctx = compileNative(`
    const first = Bun.argv[2];
    const duplicate = Bun.argv[3];
    const values = new Map<string, number>();
    values.set(first, 7);
    const value = values.get(duplicate);

    const seen = new Set<string>();
    seen.add(first);
    const present = seen.has(duplicate);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  let hasByteCompare = false;
  for (let index = 0; index < ctx.instructs.length; index++) {
    if (ctx.instructs.getUint8(index) === 0x38) {
      hasByteCompare = true;
      break;
    }
  }
  expect(hasByteCompare).toBe(true);
});

test("Map and Set constructors initialize from array literal iterables", () => {
  const ctx = compileNative(`
    const entries = new Map<string, number>([["alpha", 1], ["beta", 2]]);
    const values = new Set<string>(["alpha", "beta"]);
    const first = entries.get("alpha");
    const present = values.has("beta");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Map construction accepts a const array literal binding", () => {
  const ctx = compileNative(`
    const entries: [string, number][] = [["alpha", 1], ["beta", 2]];
    const values = new Map<string, number>(entries);
    const first = values.get("alpha");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Map construction reads entries from a named Array at runtime", async () => {
  const result = await compileAndRun(`
    const entries = [["alpha", 7], ["beta", 9]];
    const values = new Map(entries);
    console.log(values.get("alpha"));
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("7\n");
});

test("Set construction copies the CompilerContext warnings Set", () => {
  const ctx = compileNative(`
    function copyWarnings(ctx: { warnings: Set<string> }) {
      const previous = new Set(ctx.warnings);
    }
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Set construction accepts a const array literal binding", () => {
  const ctx = compileNative(`
    const labels: string[] = ["alpha", "beta"];
    const values = new Set<string>(labels);
    const present = values.has("beta");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Set construction reads values from a named Array at runtime", async () => {
  const result = await compileAndRun(`
    const labels = ["alpha", "beta"];
    const values = new Set(labels);
    console.log(values.has("beta"));
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n");
});

test("Map construction accepts Object.entries from an object literal", () => {
  const ctx = compileNative(`
    const values = new Map<string, number>(Object.entries({ alpha: 1, beta: 2 }));
    const first = values.get("alpha");
    const size = values.size;
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Map construction resolves Object.entries from an unaliased const object", () => {
  const ctx = compileNative(`
    const entries = { alpha: 1, beta: 2 };
    const values = new Map<string, number>(Object.entries(entries));
    const first = values.get("alpha");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Map construction accepts nested Maps in Object.entries values", () => {
  const ctx = compileNative(`
    const values = new Map<string, Map<string, number>>(Object.entries({
      nested: new Map<string, number>(Object.entries({ alpha: 1 })),
    }));
    const nested = values.get("nested");
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Map and Set accept object identifiers as keys and values", () => {
  const ctx = compileNative(`
    const key = { id: 1 };
    const value = { label: "stored" };
    const values = new Map<object, object>();
    values.set(key, value);
    const result = values.get(key);
    const seen = new Set<object>();
    seen.add(value);
    const present = seen.has(value);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
