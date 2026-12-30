import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as ts from "../stage0/compiler/typescript";
import type { throughput } from "./throughput";

interface ArenaCase {
  file: string;
  feature: string;
  controlFlow: "none" | "if" | "switch" | "loop";
  iterations?: number;
  updates?: number;
  timing?: "execution";
}
interface TargetResult {
  key: string;
  label: string;
  version: string;
  validation: "passed" | "failed";
  validationError?: string;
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
interface CaseResult {
  file: string;
  feature: string;
  iterations?: number;
  updates?: number;
  timing?: "execution";
  passed: boolean;
  missingRequired: string[];
  targets: TargetResult[];
  hyperfineError?: string;
}

const arenaDir = import.meta.dir;
const casesDir = join(arenaDir, "cases");
const binDir = join(arenaDir, "bin");
const resultDir = join(binDir, "case-results");
const throughputOnly = Bun.argv.includes("--throughput");
const reportPath = join(binDir, throughputOnly ? "arena-throughput.md" : "arena-report.md");
const manifest = JSON.parse(await Bun.file(join(arenaDir, "manifest.json")).text()) as {
  version: number;
  methodology: {
    timedMetric: string;
    warmups: number;
    runs: number;
    executionWarmups?: number;
    executionRuns?: number;
    noiseModerateCvPercent?: number;
    noiseHighCvPercent?: number;
    timerCalibrationPairs?: number;
    timerOverheadWarningPercent?: number;
    output: string;
    note: string;
  };
  cases: ArenaCase[];
};

function nodeText(node: ts.Node | undefined, source: ts.SourceFile): string | undefined {
  if (!node) return undefined;
  return source.text.slice(ts.skipTrivia(source.text, node.pos), node.end);
}

function validateSyntaxIsolation(entry: ArenaCase, source: string): void {
  const parsed = ts.createSourceFile(entry.file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (parsed.parseDiagnostics.length > 0) {
    const messages = parsed.parseDiagnostics.map((diagnostic) =>
      ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
    );
    throw new Error(entry.file + " has TypeScript parse errors: " + messages.join("; "));
  }

  const counts = { if: 0, switch: 0, loop: 0, conditional: 0 };
  if (entry.iterations !== undefined) {
    // The denominator must match a zero-based, unit-step loop in the actual case.
    const loop = parsed.statements.find(ts.isForStatement);
    const init = loop?.initializer;
    const index = init && ts.isVariableDeclarationList(init) ? init.declarations[0] : undefined;
    const name = nodeText(index?.name, parsed);
    const condition = loop?.condition;
    const step = loop?.incrementor;
    if (entry.controlFlow !== "loop" || !Number.isSafeInteger(entry.iterations) || entry.iterations <= 0 ||
        nodeText(index?.initializer, parsed) !== "0" ||
        !condition || !ts.isBinaryExpression(condition) || nodeText(condition.left, parsed) !== name ||
        condition.operatorToken.kind !== ts.SyntaxKind.LessThanToken || !ts.isNumericLiteral(condition.right) ||
        Number(condition.right.text) !== entry.iterations ||
        !step || !ts.isPostfixUnaryExpression(step) || step.operator !== ts.SyntaxKind.PlusPlusToken ||
        nodeText(step.operand, parsed) !== name)
      throw new Error(entry.file + " must loop from zero to the declared iteration count using ++");
  }
  const visit = (node: ts.Node): void => {
    if (ts.isIfStatement(node)) counts.if++;
    else if (ts.isSwitchStatement(node)) counts.switch++;
    else if (
      ts.isForStatement(node) ||
      ts.isForInStatement(node) ||
      ts.isForOfStatement(node) ||
      ts.isWhileStatement(node) ||
      ts.isDoStatement(node)
    ) counts.loop++;
    else if (ts.isConditionalExpression(node)) counts.conditional++;
    ts.forEachChild(node, visit);
  };
  visit(parsed);

  const expected = entry.controlFlow;
  const unexpected = [
    ...(expected !== "if" && counts.if > 0 ? ["if"] : []),
    ...(expected !== "switch" && counts.switch > 0 ? ["switch"] : []),
    ...(expected !== "loop" && counts.loop > 0 ? ["loop"] : []),
    ...(counts.conditional > 0 ? ["conditional expression"] : []),
  ];
  if (unexpected.length > 0)
    throw new Error(entry.file + " mixes unrelated control syntax: " + unexpected.join(", "));

  const expectedCount = expected === "none" ? 0 : 1;
  const actualCount = counts.if + counts.switch + counts.loop;
  if (actualCount !== expectedCount)
    throw new Error(entry.file + " must contain exactly " + expectedCount + " " +
      (expected === "none" ? "control-flow construct" : expected + " construct") +
      "; found if=" + counts.if + ", switch=" + counts.switch + ", loop=" + counts.loop);
}

function fmt(value: number | undefined): string {
  return value === undefined ? "—" : value.toFixed(3);
}

function ratio(target: TargetResult, onde: TargetResult | undefined): number | undefined {
  if (target.medianMs === undefined || onde?.medianMs === undefined || onde.medianMs <= 0)
    return undefined;
  return target.medianMs / onde.medianMs;
}

function buildReport(results: CaseResult[], revision: string): string {
  const passedCases = results.filter((result) => result.passed).length;
  const lines = [
    "# Onde Arena Report",
    "",
    "- Revision: " + revision,
    "- Cases: " + passedCases + "/" + results.length + " passed",
    "- Process timing: " + manifest.methodology.timedMetric,
    "- Hyperfine: " + manifest.methodology.warmups + " warmups, " + manifest.methodology.runs + " measured runs",
    "- Execution timing: " + (manifest.methodology.executionWarmups ?? manifest.methodology.warmups) +
      " warmups, " + (manifest.methodology.executionRuns ?? manifest.methodology.runs) + " measured runs",
    "- Timer calibration: " + (manifest.methodology.timerCalibrationPairs ?? 8) +
      " adjacent clock-read pairs per execution sample; individual pair costs are summarized across all samples and never subtracted",
    "- Noise classification uses MAD-derived robust CV; standard CV remains diagnostic: low < " +
      manifest.methodology.noiseModerateCvPercent + "%, moderate < " +
      manifest.methodology.noiseHighCvPercent + "%, high otherwise",
    "- Latency ratios use competitor / Onde process medians; † marks high-noise comparisons excluded from aggregate results",
    "- Timer-pair overhead is the median per-process clock-read pair divided by execution median; values above " +
      (manifest.methodology.timerOverheadWarningPercent ?? 1) + "% are flagged and never subtracted",
    "- Correctness: validation prints computed results; the runner compares captured stdout with manifest expectations outside the program; filesystem cases compare exact contents before timing",
    "- Syntax isolation: TypeScript AST rejects if/switch/loop outside their dedicated case; ternary is rejected everywhere",
    "- Validation instrumentation: validation adds output only for computed cases. Direct-output cases keep their original output during timing.",
    "",
    manifest.methodology.output,
    manifest.methodology.note,
    "",
  ];

  const targetNames = new Map<string, string>();
  for (const result of results) {
    for (const target of result.targets) targetNames.set(target.key, target.label + " (" + target.version + ")");
  }
  const keys = [...targetNames.keys()];
  const aggregate = new Map<string, { ratios: number[]; faster: number; slower: number; ties: number; excludedNoise: number }>();
  for (const key of keys) {
    if (key === "onde") continue;
    aggregate.set(key, { ratios: [], faster: 0, slower: 0, ties: 0, excludedNoise: 0 });
  }

  for (const result of results) {
    lines.push("## " + result.file + " — " + result.feature, "");
    const onde = result.targets.find((target) => target.key === "onde");
    const isThroughput = result.iterations !== undefined;
    if (isThroughput) lines.push(
      "Throughput runs " + result.iterations + " loop iterations and " +
      (result.updates ?? result.iterations) + " accumulator updates. Process timings include launch, input and checksum output; execution timings bracket only the loop.",
      "",
    );
    lines.push(
      "| Target | Validation | Process median (ms) | Process sd (ms) | Process P95 (ms) | Process MAD (ms) | Process CV | Process robust CV | Process noise | " +
        (isThroughput ? "Execution median (ms) | Execution sd (ms) | Execution P95 (ms) | Execution MAD (ms) | Execution CV | Execution robust CV | Execution noise | Timer pair median per process (ns) | Timer pair P95 (ns) | Timer pair MAD (ns) | Timer pair CV | Timer pair robust CV | Timer noise | Timer pair overhead / interval | ns/update | Million updates/s |" : "Relative to Onde median |"),
      "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |" +
        (isThroughput ? " ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: |" : " ---: |"),
    );
    for (const target of result.targets) {
      const value = ratio(target, onde);
      const noisyComparison = target.processNoise === "high" || onde?.processNoise === "high";
      const renderedRatio = value === undefined ? "—" : value.toFixed(2) + "x" + (noisyComparison ? "†" : "");
      lines.push(
        "| " + target.label + " (" + target.version + ") | " + target.validation + " | " +
        fmt(target.medianMs) + " | " + fmt(target.stddevMs) + " | " + fmt(target.processP95Ms) + " | " +
        fmt(target.processMadMs) + " | " + fmt(target.processCvPercent) + "% | " +
        fmt(target.processRobustCvPercent) + "% | " + (target.processNoise ?? "—") + " | " + (isThroughput
          ? fmt(target.executionMedianMs) + " | " + fmt(target.executionStddevMs) + " | " +
            fmt(target.executionP95Ms) + " | " + fmt(target.executionMadMs) + " | " +
            fmt(target.executionCvPercent) + "% | " + fmt(target.executionRobustCvPercent) + "% | " +
            (target.executionNoise ?? "—") + " | " +
            fmt(target.timerPairMedianNs) + " | " + fmt(target.timerPairP95Ns) + " | " +
            fmt(target.timerPairMadNs) + " | " + fmt(target.timerPairCvPercent) + "% | " +
            fmt(target.timerPairRobustCvPercent) + "% | " + (target.timerPairNoise ?? "—") + " | " +
            fmt(target.timerOverheadPercent) + "%" +
            (target.timerOverheadPercent !== undefined && target.timerOverheadPercent > (manifest.methodology.timerOverheadWarningPercent ?? 1) ? " ⚠" : "") + " | " +
            fmt(target.throughput?.nsPerIteration) + " | " + fmt(target.throughput?.millionIterationsPerSecond)
          : renderedRatio) + " |",
      );
      if (!isThroughput && value !== undefined && target.key !== "onde") {
        const item = aggregate.get(target.key);
        if (item) {
          if (noisyComparison) item.excludedNoise++;
          else {
            item.ratios.push(value);
            if (value > 1) item.faster++;
            else if (value < 1) item.slower++;
            else item.ties++;
          }
        }
      }
    }
    if (result.missingRequired.length > 0)
      lines.push("", "**Missing required CI targets:** " + result.missingRequired.join(", "));
    if (result.hyperfineError)
      lines.push("", "**Hyperfine error:**", "", "\x60\x60\x60text", result.hyperfineError, "\x60\x60\x60");
    const failures = result.targets.filter((target) => target.validation === "failed");
    for (const target of failures) {
      lines.push(
        "",
        "**" + target.label + " validation/build failure:**",
        "",
        "\x60\x60\x60text",
        target.validationError ?? "No details captured",
        "\x60\x60\x60",
      );
    }
    lines.push("");
  }

  if (results.every((result) => result.iterations !== undefined)) return lines.join("\n") + "\n";
  lines.push("## Aggregate comparison — latency cases only", "");
  lines.push("Geometric mean of per-case median process-latency ratios. A ratio above 1.00x means the competitor took longer than Onde. Comparisons where either side is classified high-noise are excluded.", "");
  lines.push("| Competitor | Geometric mean (competitor / Onde median) | Included cases | Excluded high-noise | Cases Onde faster | Cases competitor faster | Ties |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const key of keys) {
    const item = aggregate.get(key);
    if (!item || item.ratios.length === 0) continue;
    const geo = Math.exp(item.ratios.reduce((sum, value) => sum + Math.log(value), 0) / item.ratios.length);
    lines.push("| " + targetNames.get(key) + " | " + geo.toFixed(2) + "x | " + item.ratios.length + " | " +
      item.excludedNoise + " | " + item.faster + " | " + item.slower + " | " + item.ties + " |");
  }
  lines.push("");
  return lines.join("\n") + "\n";
}

await mkdir(binDir, { recursive: true });
await mkdir(resultDir, { recursive: true });
await rm(reportPath, { force: true });

const manifestNames = manifest.cases.map((entry) => entry.file);
if (new Set(manifestNames).size !== manifestNames.length)
  throw new Error("Arena manifest contains duplicate case names");

const diskNames = (await readdir(casesDir)).filter((name) => name.endsWith(".ts")).sort();
const listedNames = [...manifestNames].sort();
const unlisted = diskNames.filter((name) => !listedNames.includes(name));
const missing = listedNames.filter((name) => !diskNames.includes(name));
if (unlisted.length || missing.length)
  throw new Error("Arena cases and manifest differ. Unlisted: " + unlisted.join(", ") + "; missing: " + missing.join(", "));

// CI runs this mode on every push/PR so syntax isolation is enforced even
// though the full multi-runtime Arena benchmark remains manual-only.
if (Bun.argv.includes("--check-only")) {
  const errors: string[] = [];
  for (const entry of manifest.cases) {
    try {
      validateSyntaxIsolation(entry, await readFile(join(casesDir, entry.file), "utf8"));
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (errors.length > 0)
    throw new Error("Arena syntax isolation failed:\n" + errors.join("\n"));
  console.log("Arena syntax isolation passed for " + manifest.cases.length + " isolated cases.");
  process.exit(0);
}

const results: CaseResult[] = [];
const cases = manifest.cases.filter((entry) => !throughputOnly || entry.iterations !== undefined);
if (cases.length === 0) throw new Error("No matching Arena cases");
for (const [index, entry] of cases.entries()) {
  const sourcePath = join(casesDir, entry.file);
  const source = await readFile(sourcePath, "utf8");
  try {
    validateSyntaxIsolation(entry, source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    results.push({
      file: entry.file,
      feature: entry.feature,
      iterations: entry.iterations,
      updates: entry.updates,
      timing: entry.timing,
      passed: false,
      missingRequired: [],
      targets: [],
      hyperfineError: "Syntax isolation failed: " + message,
    });
    console.error("FAIL syntax isolation: " + message);
    continue;
  }

  console.log("[" + (index + 1) + "/" + cases.length + "] " + entry.file + " — " + entry.feature);
  const resultPath = join(resultDir, entry.file.replace(/\.ts$/, ".json"));
  await rm(resultPath, { force: true });
  const child = Bun.spawn(["bun", join(arenaDir, "arena.ts"), sourcePath], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (stdout.trim()) console.log(stdout.trim());
  if (stderr.trim()) console.error(stderr.trim());

  if (!await Bun.file(resultPath).exists()) {
    results.push({
      file: entry.file,
      feature: entry.feature,
      iterations: entry.iterations,
      updates: entry.updates,
      timing: entry.timing,
      passed: false,
      missingRequired: [],
      targets: [],
      hyperfineError: "Arena case runner exited " + exitCode + " without writing a result file",
    });
    continue;
  }

  const caseResult = await Bun.file(resultPath).json() as CaseResult;
  results.push(caseResult);
}

const branchRevision = process.env.GITHUB_SHA ?? "local";
const report = buildReport(results, branchRevision);
await writeFile(reportPath, report);
console.log("\n" + report);
const failed = results.filter((result) => !result.passed);
console.log(results.length - failed.length + "/" + results.length + " Arena cases passed; " + failed.length + " failed.");
if (failed.length > 0) process.exitCode = 1;
