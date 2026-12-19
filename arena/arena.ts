import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

interface ArenaCase {
  file: string;
  feature: string;
  resultType: "number" | "boolean" | "string" | "direct";
  expectedOutput: string;
  expectedExitCode: number;
  fixtures?: Array<{ path: string; content: string }>;
  assertFiles?: Array<{ path: string; content: string }>;
}

interface Target {
  key: string;
  label: string;
  version: string;
  buildType?: "onde" | "bun-aot" | "bun-compile" | "tsn" | "scriptc" | "perry";
  binary?: string;
  runtimeArgs?: string[];
}

interface CommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface TargetResult {
  key: string;
  label: string;
  version: string;
  validation: "passed" | "failed";
  validationError?: string;
  buildError?: string;
  meanMs?: number;
  medianMs?: number;
  stddevMs?: number;
}

const arenaDir = import.meta.dir;
const rootDir = resolve(arenaDir, "..");
const binDir = join(arenaDir, "bin");
const generatedDir = join(binDir, "generated");
const resultDir = join(binDir, "case-results");
const manifestPath = join(arenaDir, "manifest.json");
const casePath = resolve(Bun.argv[2] ?? "");
const caseName = basename(casePath);
const manifest = await Bun.file(manifestPath).json() as { cases: ArenaCase[]; methodology: { warmups: number; runs: number } };
const arenaCase = manifest.cases.find((entry) => entry.file === caseName);

if (!arenaCase || !existsSync(casePath))
  throw new Error("Unknown Arena case: " + caseName);

mkdirSync(generatedDir, { recursive: true });
mkdirSync(resultDir, { recursive: true });
const caseOutputDir = join(binDir, "cases", caseName.replace(/\.ts$/, ""));
mkdirSync(caseOutputDir, { recursive: true });
const caseResultPath = join(resultDir, caseName.replace(/\.ts$/, ".json"));

function normalizeOutput(value: string): string {
  return value.replace(/\r\n/g, "\n");
}

async function capture(cmd: string[], timeoutSeconds = 20): Promise<CommandResult> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(["timeout", timeoutSeconds + "s", ...cmd], {
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch (error) {
    return { exitCode: 127, stdout: "", stderr: String(error) };
  }
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout: normalizeOutput(stdout), stderr: normalizeOutput(stderr) };
}

async function getVersion(binary: string, args: string[] = ["--version"]): Promise<string> {
  const result = await capture([binary, ...args], 10);
  return result.stdout.trim() || result.stderr.trim().split("\n")[0] || "unknown";
}

function targetCommand(target: Target, sourceOrBinary: string): string[] {
  if (target.buildType) return [sourceOrBinary];
  if (target.key === "bun-run") return ["bun", sourceOrBinary];
  if (target.key === "node") return [target.binary!, ...(target.runtimeArgs ?? []), sourceOrBinary];
  if (target.key === "deno") return [target.binary!, "run", "--allow-all", sourceOrBinary];
  throw new Error("No execution command for target " + target.key);
}

async function buildTarget(target: Target, source: string, output: string): Promise<void> {
  try { rmSync(output, { force: true }); } catch {}
  let cmd: string[];
  switch (target.buildType) {
    case "onde":
      cmd = ["bun", join(rootDir, "bin", "onde"), "build", source, "-o", output];
      break;
    case "bun-aot":
      cmd = ["bun", "build", "--compile", "--aot", source, "--outfile", output];
      break;
    case "bun-compile":
      cmd = ["bun", "build", "--compile", source, "--outfile", output];
      break;
    case "tsn":
      cmd = [target.binary!, "build", source, "-o", output];
      break;
    case "scriptc":
      cmd = [target.binary!, "build", source, "-o", output];
      break;
    case "perry":
      cmd = [target.binary!, "compile", source, "-o", output];
      break;
    default:
      throw new Error("Unknown build type for " + target.label);
  }

  const result = await capture(cmd, 120);
  if (result.exitCode !== 0)
    throw new Error("build exit " + result.exitCode + "\n" + result.stdout + result.stderr);
  if (!existsSync(output) || statSync(output).size === 0)
    throw new Error("compiler produced no non-empty executable\n" + result.stdout + result.stderr);
}

function generatedSource(source: string, stage: "validation" | "benchmark"): string {
  if (arenaCase!.resultType === "direct") return source;
  if (stage === "validation") {
    if (arenaCase!.resultType === "string")
      return source + "\\nconsole.log(result);\\n";
    let expected: string;
    switch (arenaCase!.resultType) {
      case "number": {
        const value = Number(arenaCase!.expectedOutput.trim());
        if (!Number.isFinite(value)) throw new Error("Invalid numeric Arena expectation: " + arenaCase!.file);
        expected = String(value);
        break;
      }
      case "boolean": {
        const value = arenaCase!.expectedOutput.trim();
        if (value !== "true" && value !== "false")
          throw new Error("Invalid boolean Arena expectation: " + arenaCase!.file);
        expected = value;
        break;
      }
      case "string": {
        const output = arenaCase!.expectedOutput;
        expected = JSON.stringify(output.endsWith("\n") ? output.slice(0, -1) : output);
        break;
      }
    }
    // The comparison is the assertion: a mismatch exits nonzero. This keeps
    // validation independent of console formatting and adds no control-flow
    // syntax to the isolated case source.
    return source + "\nprocess.exit(result !== " + expected + ");\n";
  }
  let sink: string;
  switch (arenaCase!.resultType) {
    case "number":
      sink = "process.exit(result);";
      break;
    case "boolean":
      sink = "process.exit(result);";
      break;
    case "string":
      sink = "process.exit(result.length);";
      break;
  }
  return source + "\n" + sink + "\n";
}

function prepareFixtures(): void {
  for (const fixture of arenaCase!.fixtures ?? []) {
    writeFileSync(fixture.path, fixture.content);
  }
}

function checkFiles(): string | undefined {
  for (const assertion of arenaCase!.assertFiles ?? []) {
    if (!existsSync(assertion.path)) return "expected file was not created: " + assertion.path;
    const actual = readFileSync(assertion.path, "utf8");
    if (actual !== assertion.content)
      return "file content mismatch at " + assertion.path + ": expected " +
        JSON.stringify(assertion.content) + ", received " + JSON.stringify(actual);
  }
  return undefined;
}

function validateOutput(
  stage: "validation" | "benchmark",
  result: CommandResult,
): string | undefined {
  const expectedExit = stage === "validation"
    ? (arenaCase!.resultType === "direct" ? arenaCase!.expectedExitCode : 0)
    : arenaCase!.expectedExitCode;
  const expectedOutput = arenaCase!.resultType === "direct" ||
    stage === "validation" && arenaCase!.resultType === "string"
      ? arenaCase!.expectedOutput
      : "";

  if (result.exitCode !== expectedExit)
    return stage + " exit code mismatch: expected " + expectedExit + ", received " +
      result.exitCode + (result.stderr ? "\nstderr:\n" + result.stderr : "");
  if (result.stdout !== expectedOutput)
    return stage + " stdout mismatch: expected " + JSON.stringify(expectedOutput) +
      ", received " + JSON.stringify(result.stdout);
  if (result.stderr.trim().length > 0)
    return stage + " wrote to stderr:\n" + result.stderr;
  return undefined;
}

const bunVersion = "v" + Bun.version;
const targets: Target[] = [
  { key: "onde", label: "Onde native", version: "native x86_64 ELF", buildType: "onde" },
  { key: "bun-compile", label: "Bun --compile", version: bunVersion, buildType: "bun-compile" },
  { key: "bun-aot", label: "Bun --aot", version: bunVersion, buildType: "bun-aot" },
  { key: "bun-run", label: "Bun run", version: bunVersion },
];

const nodeBin = await Bun.which("node");
if (nodeBin)
  targets.push({ key: "node", label: "Node", version: await getVersion(nodeBin), binary: nodeBin, runtimeArgs: ["--experimental-strip-types", "--no-warnings"] });

const denoBin = await Bun.which("deno");
if (denoBin)
  targets.push({ key: "deno", label: "Deno", version: (await getVersion(denoBin, ["--version"])).split("\n")[0], binary: denoBin });

const tsnBin = process.env.TSN_BIN || await Bun.which("tsn");
if (tsnBin)
  targets.push({ key: "tsn", label: "TSN", version: await getVersion(tsnBin), binary: tsnBin, buildType: "tsn" });

const scriptcBin = process.env.SCRIPTC_BIN || await Bun.which("scriptc");
if (scriptcBin)
  targets.push({ key: "scriptc", label: "scriptc", version: await getVersion(scriptcBin), binary: scriptcBin, buildType: "scriptc" });

const perryBin = process.env.PERRY_BIN || await Bun.which("perry");
if (perryBin)
  targets.push({ key: "perry", label: "Perry", version: await getVersion(perryBin), binary: perryBin, buildType: "perry" });

const requiredKeys = ["onde", "bun-compile", "bun-aot", "bun-run", "node", "deno", "tsn", "scriptc", "perry"];
const availableKeys = new Set(targets.map((target) => target.key));
const missingRequired = process.env.CI === "true"
  ? requiredKeys.filter((key) => !availableKeys.has(key))
  : [];

const source = await Bun.file(casePath).text();
const validationPath = join(generatedDir, caseName.replace(/\.ts$/, ".validation.ts"));
const benchmarkPath = join(generatedDir, caseName.replace(/\.ts$/, ".benchmark.ts"));
await Bun.write(validationPath, generatedSource(source, "validation"));
await Bun.write(benchmarkPath, generatedSource(source, "benchmark"));

const targetResults: TargetResult[] = [];
const benchmarkCommands: Array<{ label: string; command: string[]; key: string }> = [];

for (const target of targets) {
  const result: TargetResult = {
    key: target.key,
    label: target.label,
    version: target.version,
    validation: "failed",
  };
  try {
    let validationCommandPath = validationPath;
    let benchmarkCommandPath = benchmarkPath;

    if (target.buildType) {
      const validationBinary = join(caseOutputDir, target.key + ".validation");
      const benchmarkBinary = join(caseOutputDir, target.key + ".benchmark");
      await buildTarget(target, validationPath, validationBinary);
      await buildTarget(target, benchmarkPath, benchmarkBinary);
      validationCommandPath = validationBinary;
      benchmarkCommandPath = benchmarkBinary;
    }

    prepareFixtures();
    const validationRun = await capture(targetCommand(target, validationCommandPath));
    const validationError = validateOutput("validation", validationRun) ?? checkFiles();
    if (validationError) throw new Error(validationError);

    prepareFixtures();
    const benchmarkPreflight = await capture(targetCommand(target, benchmarkCommandPath));
    const benchmarkError = validateOutput("benchmark", benchmarkPreflight) ?? checkFiles();
    if (benchmarkError) throw new Error(benchmarkError);

    result.validation = "passed";
    benchmarkCommands.push({
      key: target.key,
      label: target.label + " (" + target.version + ")",
      command: targetCommand(target, benchmarkCommandPath),
    });
  } catch (error) {
    result.validationError = error instanceof Error ? error.message : String(error);
  }
  targetResults.push(result);
}

let hyperfineError: string | undefined;
if (benchmarkCommands.length > 0) {
  const jsonPath = join(caseOutputDir, "hyperfine.json");
  try {
    rmSync(jsonPath, { force: true });
    const args = [
      "hyperfine",
      "--shell=none",
      "--ignore-failure",
      "--warmup", String(manifest.methodology.warmups),
      "--runs", String(manifest.methodology.runs),
      "--export-json", jsonPath,
    ];
    for (const item of benchmarkCommands) {
      args.push("-n", item.label, item.command.map((part) => part.includes(" ") ? '"' + part + '"' : part).join(" "));
    }
    const run = await capture(args, 900);
    if (run.exitCode !== 0) throw new Error("hyperfine exit " + run.exitCode + "\n" + run.stdout + run.stderr);
    if (!existsSync(jsonPath)) throw new Error("hyperfine did not write its JSON report");
    const raw = await Bun.file(jsonPath).json() as { results?: Array<{ command: string; mean: number; median: number; stddev: number }> };
    if (!Array.isArray(raw.results) || raw.results.length !== benchmarkCommands.length)
      throw new Error("hyperfine result count does not match the validated target count");
    for (let index = 0; index < raw.results.length; index++) {
      const timing = raw.results[index];
      if (!Number.isFinite(timing.mean) || !Number.isFinite(timing.median) || !Number.isFinite(timing.stddev))
        throw new Error("hyperfine returned a non-finite timing for " + benchmarkCommands[index].label);
      const targetResult = targetResults.find((item) => item.key === benchmarkCommands[index].key)!;
      targetResult.meanMs = timing.mean * 1000;
      targetResult.medianMs = timing.median * 1000;
      targetResult.stddevMs = timing.stddev * 1000;
    }
  } catch (error) {
    hyperfineError = error instanceof Error ? error.message : String(error);
  }
}

const failedTargets = targetResults.filter((target) => target.validation !== "passed");
const successfulTimings = targetResults.filter((target) => target.meanMs !== undefined);
const caseResult = {
  file: arenaCase.file,
  feature: arenaCase.feature,
  expectedOutput: arenaCase.expectedOutput,
  expectedExitCode: arenaCase.expectedExitCode,
  missingRequired,
  targets: targetResults,
  hyperfineError,
  passed: missingRequired.length === 0 && failedTargets.length === 0 && hyperfineError === undefined &&
    successfulTimings.length === targetResults.length,
};
await Bun.write(caseResultPath, JSON.stringify(caseResult, null, 2) + "\n");

console.log(
  (caseResult.passed ? "PASS " : "FAIL ") + arenaCase.file +
  ": " + successfulTimings.length + "/" + targets.length + " targets benchmarked",
);
for (const target of failedTargets)
  console.error(target.label + ": " + target.validationError);
for (const key of missingRequired)
  console.error("missing required CI target: " + key);
if (hyperfineError) console.error(hyperfineError);

if (!caseResult.passed) process.exitCode = 1;
