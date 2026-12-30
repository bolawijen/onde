import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { arenaRunSource, expectedResultExitCode, expectedResultStdout, matchesExpectedResultStdout } from "./result-validation";
import { executionObservation, medianSample, timerOverheadPercent, MAX_TIMER_CALIBRATION_PAIRS, TIMER_CALIBRATION_PAIRS } from "./timing";
import { throughput } from "./throughput";
import { summarizeSamples } from "./statistics";

interface ArenaCase {
  file: string;
  feature: string;
  resultType: "number" | "boolean" | "string" | "direct";
  expectedOutput: string;
  probeOutput?: string;
  iterations?: number;
  updates?: number;
  timing?: "execution";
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
  throughput?: ReturnType<typeof throughput>;
  processP95Ms?: number;
  processMadMs?: number;
  processCvPercent?: number;
  processRobustCvPercent?: number;
  processNoise?: "low" | "moderate" | "high";
  executionMedianMs?: number;
  executionStddevMs?: number;
  executionP95Ms?: number;
  executionMadMs?: number;
  executionCvPercent?: number;
  executionRobustCvPercent?: number;
  executionNoise?: "low" | "moderate" | "high";
  timerPairMedianNs?: number;
  timerPairP95Ns?: number;
  timerPairMadNs?: number;
  timerPairCvPercent?: number;
  timerPairRobustCvPercent?: number;
  timerPairNoise?: "low" | "moderate" | "high";
  timerOverheadPercent?: number;
}

const arenaDir = import.meta.dir;
const rootDir = resolve(arenaDir, "..");
const binDir = join(arenaDir, "bin");
const generatedDir = join(binDir, "generated");
const resultDir = join(binDir, "case-results");
const manifestPath = join(arenaDir, "manifest.json");
const casePath = resolve(Bun.argv[2] ?? "");
const caseName = basename(casePath);
const manifest = await Bun.file(manifestPath).json() as {
  cases: ArenaCase[];
  methodology: {
    warmups: number;
    runs: number;
    executionWarmups?: number;
    executionRuns?: number;
    noiseModerateCvPercent?: number;
    noiseHighCvPercent?: number;
    timerCalibrationPairs?: number;
    timerOverheadWarningPercent?: number;
  };
  operandFile: { path: string; content: string; probe: string };
};
const timerCalibrationPairs = manifest.methodology.timerCalibrationPairs ?? TIMER_CALIBRATION_PAIRS;
if (!Number.isSafeInteger(timerCalibrationPairs) ||
    timerCalibrationPairs <= 0 || timerCalibrationPairs > MAX_TIMER_CALIBRATION_PAIRS)
  throw new Error("Arena timerCalibrationPairs must be between 1 and " + MAX_TIMER_CALIBRATION_PAIRS);
const timerOverheadWarningPercent = manifest.methodology.timerOverheadWarningPercent ?? 1;
if (!Number.isFinite(timerOverheadWarningPercent) || timerOverheadWarningPercent <= 0 || timerOverheadWarningPercent > 100)
  throw new Error("Arena timerOverheadWarningPercent must be between 0 and 100");
const arenaCase = manifest.cases.find((entry) => entry.file === caseName);

if (!arenaCase || !existsSync(casePath))
  throw new Error("Unknown Arena case: " + caseName);
const probeOperands = arenaCase.probeOutput !== undefined;
if (arenaCase.iterations !== undefined && !probeOperands)
  throw new Error("Throughput cases require two checksums: " + caseName);
if (arenaCase.iterations !== undefined && arenaCase.timing !== "execution")
  throw new Error("Throughput cases require execution-only timing: " + caseName);
if (probeOperands &&
    (arenaCase.resultType !== "direct" || arenaCase.probeOutput === arenaCase.expectedOutput ||
     manifest.operandFile.content === manifest.operandFile.probe))
  throw new Error("Runtime cases require two distinct inputs and direct outputs: " + caseName);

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
      cmd = ["bun-50409", "--useJSThreads", join(rootDir, "bin", "onde"), source, "-o", output];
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


function prepareFixtures(stage: "validation" | "benchmark"): void {
  if (probeOperands) {
    const input = manifest.operandFile;
    writeFileSync(input.path, stage === "validation" ? input.probe : input.content);
  }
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
  const expectedExit = expectedResultExitCode(
    arenaCase!.resultType, arenaCase!.expectedExitCode,
  );
  const expectedOutput = expectedResultStdout(stage, arenaCase!.resultType,
    stage === "validation" ? arenaCase!.probeOutput ?? arenaCase!.expectedOutput : arenaCase!.expectedOutput);

  if (result.exitCode !== expectedExit)
    return stage + " exit code mismatch: expected " + expectedExit + ", received " +
      result.exitCode + (result.stderr ? "\nstderr:\n" + result.stderr : "");
  if (!matchesExpectedResultStdout(arenaCase!.resultType, result.stdout, expectedOutput))
    return stage + " stdout mismatch: expected " + JSON.stringify(expectedOutput) +
      ", received " + JSON.stringify(result.stdout);
  if (result.stderr.trim().length > 0)
    return stage + " wrote to stderr:\n" + result.stderr;
  return undefined;
}

const bunVersion = "v" + Bun.version;
const targets: Target[] = [
  { key: "onde", label: "Onde", version: "x86_64 ELF", buildType: "onde" },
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
await Bun.write(validationPath, arenaRunSource(source, arenaCase.resultType, "validation"));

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
    const benchmarkTargetPath = join(
      generatedDir, caseName.replace(/\.ts$/, "." + target.key + ".benchmark.ts"),
    );
    await Bun.write(benchmarkTargetPath, arenaRunSource(
      source, arenaCase.resultType, "benchmark", target.key,
      arenaCase.timing === "execution", timerCalibrationPairs,
    ));
    let validationCommandPath = validationPath;
    let benchmarkCommandPath = benchmarkTargetPath;

    if (target.buildType) {
      const validationBinary = join(caseOutputDir, target.key + ".validation");
      const benchmarkBinary = join(caseOutputDir, target.key + ".benchmark");
      await buildTarget(target, validationPath, validationBinary);
      await buildTarget(target, benchmarkTargetPath, benchmarkBinary);
      validationCommandPath = validationBinary;
      benchmarkCommandPath = benchmarkBinary;
    }

    prepareFixtures("validation");
    const validationRun = await capture(targetCommand(target, validationCommandPath));
    const validationError = validateOutput("validation", validationRun) ?? checkFiles();
    if (validationError) throw new Error(validationError);

    const executionSamples: number[] = [];
    const timerPairRunMediansNs: number[] = [];
    if (arenaCase.timing === "execution") {
      const warmups = manifest.methodology.executionWarmups ?? manifest.methodology.warmups;
      for (let warmup = 0; warmup < warmups; warmup++) {
        prepareFixtures("benchmark");
        const warmRun = await capture(targetCommand(target, benchmarkCommandPath));
        const warmObservation = executionObservation(warmRun.stdout, target.key, timerCalibrationPairs);
        const warmObserved = { ...warmRun, stdout: warmObservation.stdout };
        const warmError = validateOutput("benchmark", warmObserved) ?? checkFiles();
        if (warmError) throw new Error("execution warmup " + (warmup + 1) + ": " + warmError);
      }
    }

    prepareFixtures("benchmark");
    const benchmarkPreflight = await capture(targetCommand(target, benchmarkCommandPath));
    let benchmarkObserved = benchmarkPreflight;
    if (arenaCase.timing === "execution") {
      const observation = executionObservation(benchmarkPreflight.stdout, target.key, timerCalibrationPairs);
      benchmarkObserved = { ...benchmarkPreflight, stdout: observation.stdout };
      executionSamples.push(observation.elapsedMs);
      timerPairRunMediansNs.push(medianSample(observation.timerPairSamplesNs));
    }
    const benchmarkError = validateOutput("benchmark", benchmarkObserved) ?? checkFiles();
    if (benchmarkError) throw new Error(benchmarkError);

    if (arenaCase.timing === "execution") {
      const executionRuns = manifest.methodology.executionRuns ?? manifest.methodology.runs;
      for (let sample = 1; sample < executionRuns; sample++) {
        prepareFixtures("benchmark");
        const timedRun = await capture(targetCommand(target, benchmarkCommandPath));
        const timedObservation = executionObservation(timedRun.stdout, target.key, timerCalibrationPairs);
        const observed = { ...timedRun, stdout: timedObservation.stdout };
        const error = validateOutput("benchmark", observed) ?? checkFiles();
        if (error) throw new Error("execution sample " + (sample + 1) + ": " + error);
        executionSamples.push(timedObservation.elapsedMs);
        timerPairRunMediansNs.push(medianSample(timedObservation.timerPairSamplesNs));
      }
      const executionSummary = summarizeSamples(
        executionSamples,
        manifest.methodology.noiseModerateCvPercent,
        manifest.methodology.noiseHighCvPercent,
      );
      const timerSummary = summarizeSamples(
        timerPairRunMediansNs,
        manifest.methodology.noiseModerateCvPercent,
        manifest.methodology.noiseHighCvPercent,
      );
      result.executionMedianMs = executionSummary.median;
      result.executionStddevMs = executionSummary.stddev;
      result.executionP95Ms = executionSummary.p95;
      result.executionMadMs = executionSummary.mad;
      result.executionCvPercent = executionSummary.cvPercent;
      result.executionRobustCvPercent = executionSummary.robustCvPercent;
      result.executionNoise = executionSummary.noise;
      result.timerPairMedianNs = timerSummary.median;
      result.timerPairP95Ns = timerSummary.p95;
      result.timerPairMadNs = timerSummary.mad;
      result.timerPairCvPercent = timerSummary.cvPercent;
      result.timerPairRobustCvPercent = timerSummary.robustCvPercent;
      result.timerPairNoise = timerSummary.noise;
      result.timerOverheadPercent = timerOverheadPercent(timerSummary.median, executionSummary.median);
      if (arenaCase.iterations !== undefined)
        result.throughput = throughput(arenaCase.updates ?? arenaCase.iterations, result.executionMedianMs);
    }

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
      // Hyperfine must reject a failed run even when both checksum probes passed.
      ...(expectedResultExitCode(arenaCase.resultType, arenaCase.expectedExitCode) === 0 ? [] : ["--ignore-failure"]),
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
    const raw = await Bun.file(jsonPath).json() as {
      results?: Array<{ command: string; mean: number; median: number; stddev: number; times?: number[] }>;
    };
    if (!Array.isArray(raw.results) || raw.results.length !== benchmarkCommands.length)
      throw new Error("hyperfine result count does not match the validated target count");
    for (let index = 0; index < raw.results.length; index++) {
      const timing = raw.results[index];
      if (!Number.isFinite(timing.mean) || !Number.isFinite(timing.median) || !Number.isFinite(timing.stddev))
        throw new Error("hyperfine returned a non-finite timing for " + benchmarkCommands[index].label);
      const targetResult = targetResults.find((item) => item.key === benchmarkCommands[index].key)!;
      if (!Array.isArray(timing.times) || timing.times.length === 0)
        throw new Error("hyperfine omitted raw timing samples for " + benchmarkCommands[index].label);
      const processSummary = summarizeSamples(
        timing.times.map(value => value * 1000),
        manifest.methodology.noiseModerateCvPercent,
        manifest.methodology.noiseHighCvPercent,
      );
      targetResult.meanMs = processSummary.mean;
      targetResult.medianMs = processSummary.median;
      targetResult.stddevMs = processSummary.stddev;
      targetResult.processP95Ms = processSummary.p95;
      targetResult.processMadMs = processSummary.mad;
      targetResult.processCvPercent = processSummary.cvPercent;
      targetResult.processNoise = processSummary.noise;
      targetResult.processRobustCvPercent = processSummary.robustCvPercent;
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
  iterations: arenaCase.iterations,
  updates: arenaCase.updates,
  timing: arenaCase.timing,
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
