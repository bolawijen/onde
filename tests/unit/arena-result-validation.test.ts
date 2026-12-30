import { expect, test } from "bun:test";
import { TIMER_CALIBRATION_PAIRS, executionObservation, medianSample, timerOverheadPercent } from "../../arena/timing";
import {
  arenaRunSource, expectedResultExitCode, expectedResultStdout, matchesExpectedResultStdout,
} from "../../arena/result-validation";

const source = "const result = value.includes(\"compiler\");";

test("validation reports the computed value without embedding an assertion", () => {
  const generated = arenaRunSource(source, "boolean", "validation");

  expect(generated).toBe(source + "\nconsole.log(result);\n");
  expect(generated).not.toContain("process.exit(");
  expect(generated).not.toContain("!==");
});

test("number and string validation report results through stdout", () => {
  expect(arenaRunSource("const result = 42;", "number", "validation"))
    .toBe("const result = 42;\nconsole.log(result);\n");
  expect(arenaRunSource("const result = \"onde\";", "string", "validation"))
    .toBe("const result = \"onde\";\nconsole.log(result);\n");
});

test("benchmark builds expose computed results once", () => {
  for (const resultType of ["number", "boolean", "string"] as const)
    expect(arenaRunSource(source, resultType, "benchmark"))
      .toBe(source + "\nconsole.log(result);\n");
});

test("direct cases preserve their source in validation and benchmark", () => {
  expect(arenaRunSource(source, "direct", "validation")).toBe(source);
  expect(arenaRunSource(source, "direct", "benchmark")).toBe(source);
});

test("computed results exit normally while direct cases keep their expected status", () => {
  expect(expectedResultExitCode("number", 42)).toBe(0);
  expect(expectedResultExitCode("boolean", 1)).toBe(0);
  expect(expectedResultExitCode("string", 10)).toBe(0);
  expect(expectedResultExitCode("direct", 7)).toBe(7);
});

test("validation compares captured output with the expected result", () => {
  expect(expectedResultStdout("validation", "number", "42\n")).toBe("42\n");
  expect(expectedResultStdout("validation", "boolean", "true\n")).toBe("true\n");
  expect(expectedResultStdout("validation", "boolean", "false\n")).toBe("false\n");
  expect(expectedResultStdout("validation", "string", "hello onde\n")).toBe("hello onde\n");
});

test("boolean validation accepts native and JavaScript representations without conflating values", () => {
  expect(matchesExpectedResultStdout("boolean", "true\n", "true\n")).toBe(true);
  expect(matchesExpectedResultStdout("boolean", "1\n", "true\n")).toBe(true);
  expect(matchesExpectedResultStdout("boolean", "false\n", "false\n")).toBe(true);
  expect(matchesExpectedResultStdout("boolean", "0\n", "false\n")).toBe(true);
  expect(matchesExpectedResultStdout("boolean", "false\n", "true\n")).toBe(false);
  expect(matchesExpectedResultStdout("boolean", "0\n", "true\n")).toBe(false);
  expect(matchesExpectedResultStdout("boolean", "true\n", "false\n")).toBe(false);
  expect(matchesExpectedResultStdout("boolean", "1\n", "false\n")).toBe(false);
  expect(matchesExpectedResultStdout("boolean", "", "")).toBe(true);
});

test("non-boolean validation remains byte-exact", () => {
  expect(matchesExpectedResultStdout("number", "42\n", "42\n")).toBe(true);
  expect(matchesExpectedResultStdout("number", "42\n", "41\n")).toBe(false);
  expect(matchesExpectedResultStdout("string", "hello\n", "hello\n")).toBe(true);
  expect(matchesExpectedResultStdout("string", "hello\n", "world\n")).toBe(false);
});

test("benchmark validates computed and direct output", () => {
  expect(expectedResultStdout("benchmark", "number", "42\n")).toBe("42\n");
  expect(expectedResultStdout("benchmark", "boolean", "true\n")).toBe("true\n");
  expect(expectedResultStdout("benchmark", "string", "hello onde\n")).toBe("hello onde\n");
  expect(expectedResultStdout("benchmark", "direct", "hello, world\n")).toBe("hello, world\n");
});

test("Arena preserves per-pair calibration samples and normalizes both clock units", () => {
  expect(TIMER_CALIBRATION_PAIRS).toBe(8);
  const ondePairs = Array(8).fill("10000000").join(",");
  const jsPairs = Array(8).fill("0.00001").join(",");
  expect(executionObservation("-42\n12345678\n" + ondePairs + "\n", "onde")).toEqual({
    stdout: "-42\n", elapsedMs: 12.345678,
    timerPairSamplesNs: Array(8).fill(10000000),
  });
  expect(executionObservation("-42\r\n12.345678\r\n" + jsPairs + "\r\n", "bun-run")).toEqual({
    stdout: "-42\n", elapsedMs: 12.345678,
    timerPairSamplesNs: Array(8).fill(10),
  });
  expect(() => executionObservation("-42\n0\n" + ondePairs + "\n", "onde")).toThrow();
  expect(() => executionObservation("-42\nNaN\n" + jsPairs + "\n", "node")).toThrow();
  expect(() => executionObservation("-42\n1\n" + Array(7).fill("0").join(",") + "\n", "node")).toThrow();
  expect(() => executionObservation("-42\n1\n" + Array(8).fill("-1").join(",") + "\n", "node")).toThrow();
  expect(() => executionObservation("-42\n1\n" + Array(8).fill("").join(",") + "\n", "node")).toThrow();
  expect(executionObservation("-42\n1\n10,20\n", "onde", 2).timerPairSamplesNs).toEqual([10, 20]);
});

test("Arena timed source measures workload after calibration and reports pair cost", () => {
  const timedSource = "for (let i = 0; i < 1; i++) { x = x + 1; }\n" +
    "// @arena:time-start\n" + "// @arena:time-end\nconsole.log(x);";
  const generated = arenaRunSource(timedSource, "direct", "benchmark", "onde", true);
  expect(generated.match(/Bun\.nanoseconds\(\)/g)?.length).toBe(TIMER_CALIBRATION_PAIRS * 2 + 2);
  expect(generated).toContain("console.log(__arenaElapsed)");
  expect(generated).toContain('console.log(__arenaTimerPair0 + "," + __arenaTimerPair1');
  const custom = arenaRunSource(timedSource, "direct", "benchmark", "onde", true, 3);
  expect(custom.match(/Bun\.nanoseconds\(\)/g)?.length).toBe(8);
  expect(custom).toContain('__arenaTimerPair0 + "," + __arenaTimerPair1 + "," + __arenaTimerPair2');
  expect(() => arenaRunSource(timedSource, "direct", "benchmark", "onde", true, 0)).toThrow();
  expect(() => arenaRunSource(timedSource, "direct", "benchmark", "onde", true, 129)).toThrow();
  const maximum = arenaRunSource(timedSource, "direct", "benchmark", "onde", true, 128);
  expect(maximum).toContain("__arenaTimerPair127");
  expect(generated.indexOf("console.log(x)") < generated.indexOf("console.log(__arenaElapsed)")).toBe(true);
});

test("Arena timer calibration groups clock-pair reads per process", () => {
  expect(medianSample([100, 110, 90, 120, 105, 95, 115, 85])).toBe(102.5);
  expect(medianSample([100, 200, 300])).toBe(200);
  expect(() => medianSample([])).toThrow();
  expect(() => medianSample([1, Number.NaN])).toThrow();
  expect(() => medianSample([-1])).toThrow();
});

test("Arena reports timer-pair cost relative to the measured interval without subtracting it", () => {
  expect(timerOverheadPercent(100, 10)).toBeCloseTo(0.001);
  expect(timerOverheadPercent(50_000, 10)).toBeCloseTo(0.5);
  expect(() => timerOverheadPercent(-1, 10)).toThrow();
  expect(() => timerOverheadPercent(10, 0)).toThrow();
});
