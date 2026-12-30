import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { throughput } from "../../arena/throughput";

test("Arena uses the median process time and counts one complete update per iteration", () => {
  expect(throughput(10_000_000, 25)).toEqual({
    nsPerIteration: 2.5,
    millionIterationsPerSecond: 400,
  });
  for (const invalid of [0, -1, NaN, Infinity]) {
    expect(() => throughput(invalid, 25)).toThrow();
    expect(() => throughput(10, invalid)).toThrow();
  }
  expect(() => throughput(1.5, 25)).toThrow();
});

test("both multiply-add checksums match signed Int32 arithmetic", () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dir, "../../arena/manifest.json"), "utf8"));
  const entry = manifest.cases.find((c: { file: string }) => c.file === "multiply-add-throughput.ts");
  expect(entry.iterations).toBe(10_000_000);
  expect(entry.resultType).toBe("direct");
  expect(entry.probeOutput).not.toBe(entry.expectedOutput);
  for (const [input, expected] of [
    [manifest.operandFile.content, entry.expectedOutput],
    [manifest.operandFile.probe, entry.probeOutput],
  ]) {
    let x = input.charCodeAt(0);
    const y = input.charCodeAt(1);
    for (let i = 0; i < entry.iterations; i++) x = (Math.imul(x, 31) + y) | 0;
    expect(x + "\n").toBe(expected);
  }
});
