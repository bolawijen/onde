import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseParserTasks } from "../../node_modules/compiler/parser-jobs";
import { ThreadShim } from "../../stage0/thread-shim";

test("Stage0 Worker shim returns parser results in parallel columns", async () => {
  const runtime = globalThis as typeof globalThis & { Thread?: typeof ThreadShim };
  const nativeThread = runtime.Thread;
  runtime.Thread = ThreadShim;
  const directory = mkdtempSync(join(tmpdir(), "onde-parser-thread-"));
  try {
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    writeFileSync(first, 'export function first() { return 1; }');
    writeFileSync(second, 'export function second() { return 2; }');

    const results = await parseParserTasks({
      sourcePaths: [first, second],
      sourceIds: [0, 1],
    });

    expect(results.sourceIds).toEqual([0, 1]);
    expect(results.exportCounts).toEqual([1, 1]);
    expect(results.exportNames.slice(
      results.exportStarts[0], results.exportStarts[0] + results.exportCounts[0],
    )).toEqual(["first"]);
    expect(results.exportNames.slice(
      results.exportStarts[1], results.exportStarts[1] + results.exportCounts[1],
    )).toEqual(["second"]);
    expect(results.sources.every(source => source instanceof Uint8Array)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    if (nativeThread === undefined) delete runtime.Thread;
    else runtime.Thread = nativeThread;
  }
});

test("parser worker failure is reported in its error column", async () => {
  const runtime = globalThis as typeof globalThis & { Thread?: typeof ThreadShim };
  const nativeThread = runtime.Thread;
  runtime.Thread = ThreadShim;
  try {
    const missing = join(tmpdir(), "onde-parser-thread-missing.ts");
    const results = await parseParserTasks({ sourcePaths: [missing], sourceIds: [4] });
    expect(results.sourceIds).toEqual([4]);
    expect(results.errors[0]).toContain(missing);
    expect(results.sources[0]).toBeUndefined();
  } finally {
    if (nativeThread === undefined) delete runtime.Thread;
    else runtime.Thread = nativeThread;
  }
});

test("parser worker flattens specifier columns with source ranges", async () => {
  const runtime = globalThis as typeof globalThis & { Thread?: typeof ThreadShim };
  const nativeThread = runtime.Thread;
  runtime.Thread = ThreadShim;
  const directory = mkdtempSync(join(tmpdir(), "onde-parser-specifiers-"));
  try {
    const entry = join(directory, "entry.ts");
    const leaf = join(directory, "leaf.ts");
    writeFileSync(entry, 'import "./leaf";');
    writeFileSync(leaf, "export function leaf() { return 7; }");

    const results = await parseParserTasks({
      sourcePaths: [entry, leaf],
      sourceIds: [8, 9],
    });

    expect(results.sourceIds).toEqual([8, 9]);
    expect(results.specifierCounts).toEqual([1, 0]);
    const start = results.specifierStarts[0];
    expect(results.specifiers.slice(start, start + results.specifierCounts[0])).toEqual(["./leaf"]);
    expect(results.exportCounts).toEqual([0, 1]);
    const exportStart = results.exportStarts[1];
    expect(results.exportNames.slice(exportStart, exportStart + results.exportCounts[1]))
      .toEqual(["leaf"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    if (nativeThread === undefined) delete runtime.Thread;
    else runtime.Thread = nativeThread;
  }
});
