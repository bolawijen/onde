import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThreadShim } from "./thread-shim";
import { copyParserResult, createParserResultColumns } from "../node_modules/compiler/parser-columns";

const runtime = globalThis as typeof globalThis & { Thread?: typeof ThreadShim };
runtime.Thread = ThreadShim;
const { parseParserTasks } = await import("../node_modules/compiler/parser-jobs");

test("Stage0 Worker shim returns parser results in parallel columns", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-parser-thread-"));
  try {
    const first = join(directory, "first.ts");
    const second = join(directory, "second.ts");
    writeFileSync(first, 'export function first() { return 1; }');
    writeFileSync(second, 'export function second() { return 2; }');

    const batches = await parseParserTasks([[first, second], [0, 1]]);
    const results = createParserResultColumns(2);
    for (let index = 0; index < batches.length; index++)
      copyParserResult(results, index, batches[index], 0);

    expect(results.sourceIds).toEqual([0, 1]);
    expect(results.exportCounts).toEqual([1, 1]);
    expect(results.exportAliases.slice(
      results.exportStarts[0], results.exportStarts[0] + results.exportCounts[0],
    )).toEqual(["first"]);
    expect(results.exportAliases.slice(
      results.exportStarts[1], results.exportStarts[1] + results.exportCounts[1],
    )).toEqual(["second"]);
    expect(results.sources.every(source => source instanceof Uint8Array)).toBe(true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("parser worker failure is reported in its error column", async () => {
  const missing = join(tmpdir(), "onde-parser-thread-missing.ts");
  const batches = await parseParserTasks([[missing], [4]]);
  const results = createParserResultColumns(1);
  for (let index = 0; index < batches.length; index++)
    copyParserResult(results, index, batches[index], 0);
  expect(results.sourceIds).toEqual([4]);
  expect(results.errors[0]).toContain(missing);
  expect(results.sources[0]).toBeUndefined();
});

test("parser worker flattens specifier columns with source ranges", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-parser-specifiers-"));
  try {
    const entry = join(directory, "entry.ts");
    const leaf = join(directory, "leaf.ts");
    writeFileSync(entry, 'import "./leaf";');
    writeFileSync(leaf, "export function leaf() { return 7; }");

    const batches = await parseParserTasks([[entry, leaf], [8, 9]]);
    const results = createParserResultColumns(2);
    for (let index = 0; index < batches.length; index++)
      copyParserResult(results, index, batches[index], 0);

    expect(results.sourceIds).toEqual([8, 9]);
    expect(results.specifierCounts).toEqual([1, 0]);
    const start = results.specifierStarts[0];
    expect(results.specifiers.slice(start, start + results.specifierCounts[0])).toEqual(["./leaf"]);
    expect(results.exportCounts).toEqual([0, 1]);
    const exportStart = results.exportStarts[1];
    expect(results.exportAliases.slice(exportStart, exportStart + results.exportCounts[1]))
      .toEqual(["leaf"]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
