import { expect, test } from "bun:test";
import { compileAndRun } from "../harness";

test("local record aliases carry scalar fields across parameters and optional returns", async () => {
  const result = await compileAndRun(`
    type Source = { kind: "list" | "typed"; id: number; size: number; raw: boolean };
    function make(id: number): Source | undefined {
      if (id < 0) return undefined;
      const size = id + 1;
      return { kind: "typed", id, size, raw: true };
    }
    function get(source: Source) {
      if (source.kind !== "typed" || !source.raw) return -1;
      return source.size + source.id;
    }
    const source = make(20);
    if (source === undefined) process.exit(1);
    if (get(source) !== 41) process.exit(2);
    if (make(-1) !== undefined) process.exit(3);
  `);
  expect(result.exitCode).toBe(0);
});

test("literal unions share the runtime string representation", async () => {
  const result = await compileAndRun(`
    function mode(op: "first" | "last") {
      const reverse = op === "last";
      return reverse ? 5 : 10;
    }
    if (mode("first") !== 10 || mode("last") !== 5) process.exit(1);
  `);
  expect(result.exitCode).toBe(0);
});

test("empty strings returned through nullable annotations stay distinct from undefined", async () => {
  const result = await compileAndRun(`
    function text(flag: number): string | undefined {
      if (flag) return "";
      return undefined;
    }
    const a = text(1);
    const b = text(0);
    if (a === undefined || undefined !== b) process.exit(1);
  `);
  expect(result.exitCode).toBe(0);
});

test("a record parameter restores the shadowed array binding after its function", async () => {
  const result = await compileAndRun(`
    type Point = { x: number };
    const point = [37];
    function read(point: Point) { return point.x; }
    const item = { x: 5 };
    process.exit(point[0] + read(item));
  `);
  expect(result.exitCode).toBe(42);
});
