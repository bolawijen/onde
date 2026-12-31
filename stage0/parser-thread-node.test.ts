import { strict as assert } from "node:assert";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseParserTasks } from "../node_modules/compiler/parser-jobs";
import { copyParserResult, createParserResultColumns } from "../node_modules/compiler/parser-columns";
import { createParserResultColumns } from "../node_modules/compiler/parser-columns";
import { installThreadShim } from "./thread-shim";

installThreadShim();

test("Node worker shim parses independent source files into result columns", async () => {
  const directory = await mkdtemp(join(tmpdir(), "onde-node-parser-thread-"));
  try {
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    await writeFile(first, "export function first() { return 1; }");
    await writeFile(second, "export function second() { return 2; }");

    const batches = await parseParserTasks([[first, second], [0, 1]]);
    const results = createParserResultColumns(2);
    for (let index = 0; index < batches.length; index++)
      copyParserResult(results, index, batches[index], 0);

    assert.deepEqual(results.sourceIds, [0, 1]);
    assert.deepEqual(results.exportCounts, [1, 1]);
    const firstStart = results.exportStarts[0];
    const secondStart = results.exportStarts[1];
    assert.deepEqual(results.exportNames.slice(firstStart, firstStart + results.exportCounts[0]), ["first"]);
    assert.deepEqual(results.exportNames.slice(secondStart, secondStart + results.exportCounts[1]), ["second"]);
    assert.ok(results.sources.every(source => source instanceof Uint8Array));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
