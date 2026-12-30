import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseParserTasks } from "../../node_modules/compiler/parser-jobs";
import { ThreadShim } from "../../stage0/thread-shim";

test("Stage0 Worker shim backs one parser Thread per source", async () => {
  const runtime = globalThis as typeof globalThis & { Thread?: typeof ThreadShim };
  const nativeThread = runtime.Thread;
  runtime.Thread = ThreadShim;
  const directory = mkdtempSync(join(tmpdir(), "onde-parser-thread-"));
  try {
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    writeFileSync(first, 'export function first() { return 1; }');
    writeFileSync(second, 'export function second() { return 2; }');

    const results = await parseParserTasks([
      { sourcePath: first, sourceId: 0 },
      { sourcePath: second, sourceId: 1 },
    ]);

    expect(results.map(result => result.sourceId)).toEqual([0, 1]);
    expect(results.map(result => result.exportNames)).toEqual([["first"], ["second"]]);
    expect(results.every(result => result.source instanceof Uint8Array)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    if (nativeThread === undefined) delete runtime.Thread;
    else runtime.Thread = nativeThread;
  }
});
