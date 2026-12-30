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
    expect(results.exportStarts).toEqual([0, 1]);
    expect(results.exportCounts).toEqual([1, 1]);
    expect(results.exportNames).toEqual(["first", "second"]);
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
