import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseParserTasks } from "../../node_modules/compiler/parser-jobs";

test("parser Thread API joins bootstrap Worker-backed parser batches", async () => {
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
  }
});
