import { expect, test } from "bun:test";
import { COMPILER_CONTEXT_FIELDS } from "../../node_modules/codegen/eval-property-access";
import { compileAndRun } from "../harness";

test("Array instance push and pop preserve mutation, return values, and length at runtime", async () => {
  const result = await compileAndRun(`
    let values = [7];
    let firstLength = values.push(12, 13);
    let emptyPushLength = values.push();
    let last = values.pop();
    let previous = values.pop();
    let currentLength = values.length;
    if (firstLength == 3) {
      if (emptyPushLength == 3) {
        if (last == 13) {
          if (previous == 12) {
            if (currentLength == 1) process.exit(31);
          }
        }
      }
    }
    process.exit(32);
  `);
  expect(result.exitCode).toBe(31);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array instance push preserves argument order", async () => {
  const result = await compileAndRun(`
    let values = [1];
    let length = values.push(2, 3);
    length = values.push(4);
    let last = values.pop();
    let previous = values.pop();
    let firstAdded = values.pop();
    if (length == 4 && last == 4 && previous == 3 &&
        firstAdded == 2 && values.length == 1) process.exit(41);
    process.exit(42);
  `);
  expect(result.exitCode).toBe(41);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array instance push works inside a function", async () => {
  const result = await compileAndRun(`
    function append() {
      let values = [7];
      values.push(12);
      return values.pop();
    }
    let last = append();
    if (last == 12) process.exit(51);
    process.exit(52);
  `);
  expect(result.exitCode).toBe(51);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("Array.push stores an object returned by a function", async () => {
  const result = await compileAndRun(`
    function create() {
      return { value: 73 };
    }
    const item = create();
    const values = [{}];
    const length = values.push(item);
    if (length == 2 && values.length == 2) process.exit(73);
    process.exit(74);
  `);
  expect(result.exitCode).toBe(73);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("delete clears an array slot without changing its length", async () => {
  const result = await compileAndRun(`
    let values = [7, 12];
    delete values[0];
    if (values.length == 2) {
      if (values[0] == 0) {
        if (values[1] == 12) process.exit(61);
      }
    }
    process.exit(62);
  `);
  expect(result.exitCode).toBe(61);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("nested array access reads an element through both indexes", async () => {
  const result = await compileAndRun(`
    let values = [[5, 8], [13, 21]];
    if (values[1][0] == 13) process.exit(71);
    process.exit(72);
  `);
  expect(result.exitCode).toBe(71);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("");
});

test("computed push values preserve the array receiver in a binding register", async () => {
  const result = await compileAndRun(`
    const rows = [17];
    let value = 21;
    rows.push(value + 1);
    console.log(rows[0]);
    console.log(rows[1]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("17\n22\n");
});

test("Array.push consumes a full instruction's computed bytes in source order", async () => {
  const result = await compileAndRun(`
    function emit(bytes: number[], reg: number, imm: number) {
      bytes.push(0x81, 0xc0 | (reg & 7), imm & 0xff,
        (imm >>> 8) & 0xff, (imm >>> 16) & 0xff, (imm >>> 24) & 0xff, reg + 1);
      return bytes.length;
    }
    const bytes = [];
    console.log(emit(bytes, 5, 0x12345678));
    for (let i = 0; i < bytes.length; i++) console.log(bytes[i]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("7\n129\n197\n120\n86\n52\n18\n6\n");
});

test("context column slices copy words and keep the receiver across a computed bound", async () => {
  const slot = COMPILER_CONTEXT_FIELDS.indexOf("internStarts");
  const result = await compileAndRun(`
    function start() { return 1; }
    function snapshot(ctx: CompileContext) {
      const copy = ctx.internStarts.slice();
      const tail = ctx.internStarts.slice(start(), 3);
      ctx.internStarts[1] = 99;
      console.log(copy[1]);
      console.log(tail.length);
      console.log(tail[0]);
      console.log(tail[1]);
    }
    const columns = [${"0,".repeat(slot)}[7, 13, 21, 34]];
    snapshot(columns);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("13\n2\n13\n21\n");
});

test("word column searches honor the start index and return membership or the first slot", async () => {
  const slot = COMPILER_CONTEXT_FIELDS.indexOf("internStarts");
  const result = await compileAndRun(`
    function find(ctx: CompileContext, key: number) {
      if (!ctx.internStarts.includes(key)) process.exit(1);
      if (ctx.internStarts.includes(key, 4)) process.exit(2);
      console.log(ctx.internStarts.indexOf(key, 1));
      console.log(ctx.internStarts.indexOf(key, -1));
    }
    const columns = [${"0,".repeat(slot)}[7, 13, 7, 34]];
    find(columns, 7);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("2\n-1\n");
});

test("string array search compares bytes across distinct argument buffers", async () => {
  const result = await compileAndRun(`
    function find(names: string[], key: string) {
      if (!names.includes(key)) process.exit(1);
      if (names.includes("missing")) process.exit(2);
      console.log(names.indexOf(key, -2));
    }
    const rows = ["first", "second", "third"];
    find(rows, Bun.argv[2]);
  `, { args: ["second"] });
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n");
});

test("dynamic nested array indexes preserve live parameters across array identity checks", async () => {
  const result = await compileAndRun(`
    function column(index: number) { return index + 1; }
    function lookup(a: number, b: number, row: number, index: number) {
      const values = [[5, 8], [13, 21]];
      const item = values[row][column(index)];
      return a + b + row + item;
    }
    console.log(lookup(30, 7, 1, 0));
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "59\n", stderr: "" });
});

test("Array.push stores an explicit undefined between numeric elements", async () => {
  const result = await compileAndRun(`
    const values = [7];
    const length = values.push(undefined, 13);
    if (length === 3 && values[0] === 7 && values[1] === undefined && values[2] === 13)
      process.exit(67);
    process.exit(68);
  `);
  expect(result.exitCode).toBe(67);
});

test("an empty string array can be searched before its first push", async () => {
  const result = await compileAndRun(`
    function find(key: string) {
      const keys: string[] = [];
      if (keys.includes(key)) return 1;
      if (keys.indexOf(key) !== -1) return 2;
      keys.push(key);
      if (!keys.includes("key")) return 3;
      return 47;
    }
    process.exit(find("key"));
  `);
  expect(result.exitCode).toBe(47);
});

test("generic string array annotations preserve content-based searches", async () => {
  const result = await compileAndRun(`
    function find(names: ReadonlyArray<string>, key: string) {
      return names.indexOf(key);
    }
    const names: Array<string> = [];
    names.push("first");
    names.push("second");
    if (!names.includes(Bun.argv[2])) process.exit(1);
    if (find(names, Bun.argv[2]) !== 1) process.exit(2);
    process.exit(0);
  `, { args: ["second"] });
  expect(result.exitCode).toBe(0);
});
