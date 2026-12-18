import { mkdir, readdir } from "node:fs/promises";
import { join } from "path";

interface Timing {
  command: string;
  mean: number;
  median: number;
  stddev: number;
}

interface CaseResult {
  name: string;
  timings?: Timing[];
  missingTargets?: string[];
  requiredTargetFailures?: string[];
  buildDiagnostics?: string[];
  failure?: string;
}

const arenaDir = import.meta.dir;
const casesDir = join(arenaDir, "cases");
const binDir = join(arenaDir, "bin");
const resultsPath = join(binDir, "bench_results.json");
const reportPath = join(binDir, "arena-report.md");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTimings(value: unknown): Timing[] {
  if (!isRecord(value) || !Array.isArray(value.results))
    throw new TypeError("Hyperfine output is missing its results array");

  return value.results.map((entry, index) => {
    if (!isRecord(entry) ||
        typeof entry.command !== "string" ||
        typeof entry.mean !== "number" ||
        typeof entry.median !== "number" ||
        typeof entry.stddev !== "number" ||
        !Number.isFinite(entry.mean) ||
        !Number.isFinite(entry.median) ||
        !Number.isFinite(entry.stddev))
      throw new TypeError(`Hyperfine result ${index} has an invalid shape`);

    return {
      command: entry.command,
      mean: entry.mean,
      median: entry.median,
      stddev: entry.stddev,
    };
  });
}

function formatMilliseconds(seconds: number): string {
  return (seconds * 1000).toFixed(3);
}

function formatFailure(output: string, error?: string): string {
  const details = [error, output.trim()].filter((item) => item !== undefined && item.length > 0);
  return details.join("\n\n").split("\n").slice(-40).join("\n");
}

function extractBuildDiagnostics(output: string): string[] {
  const diagnostics: string[] = [];
  let current: string[] = [];

  const flush = () => {
    if (current.length > 0) diagnostics.push(current.join("\n").trimEnd());
    current = [];
  };

  for (const line of output.split("\n")) {
    if (line.startsWith("  ✗ ")) {
      flush();
      current.push(line);
      continue;
    }

    if (current.length > 0 &&
        (line.startsWith("  ✓ ") || /^\[\d+\/4\]/.test(line))) {
      flush();
    }

    if (current.length > 0) current.push(line);
  }

  flush();
  return diagnostics;
}

function renderReport(results: CaseResult[], generatedAt: Date): string {
  const completed = results.filter((result) => result.timings !== undefined && result.failure === undefined).length;
  const lines = [
    "# Onde Arena Benchmark Report",
    "",
    `- Generated: ${generatedAt.toISOString()}`,
    `- Revision: ${process.env.GITHUB_SHA ?? "local"}`,
    `- Bun: ${Bun.version}`,
    `- Benchmarks completed: ${completed}/${results.length}`,
    "- Measurement: Hyperfine, 5 warmups and 50 runs per target; values include process startup.",
    "",
  ];

  for (const result of results) {
    lines.push(`## ${result.name}`, "");
    if (result.missingTargets?.length) {
      lines.push("**Targets not included:**", "");
      for (const target of result.missingTargets) lines.push(`- ${target}`);
      lines.push("");
    }
    if (result.buildDiagnostics?.length) {
      lines.push("**Build diagnostics:**", "", "```text", result.buildDiagnostics.join("\n\n"), "```", "");
    }
    if (result.failure) {
      lines.push("**Benchmark status: failed**", "", "```text", result.failure, "```", "");
    }
    if (!result.timings) {
      if (!result.failure)
        lines.push("**Benchmark status: failed**", "", "```text", "No failure details were captured.", "```", "");
      continue;
    }

    const onde = result.timings.find((timing) => timing.command.startsWith("onde"));
    lines.push(
      "| Target | Mean (ms) | Median (ms) | Stddev (ms) | Mean / Onde |",
      "| --- | ---: | ---: | ---: | ---: |",
    );
    for (const timing of [...result.timings].sort((a, b) => a.mean - b.mean)) {
      const ratio = onde && onde.mean > 0 ? `${(timing.mean / onde.mean).toFixed(2)}x` : "-";
      const target = timing.command.replaceAll("|", "\\|");
      lines.push(
        `| ${target} | ${formatMilliseconds(timing.mean)} | ${formatMilliseconds(timing.median)} | ${formatMilliseconds(timing.stddev)} | ${ratio} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

const caseFiles = (await readdir(casesDir))
  .filter((file) => file.endsWith(".ts"))
  .sort((a, b) => a === "hello.ts" ? -1 : b === "hello.ts" ? 1 : a.localeCompare(b));
if (caseFiles.length === 0) throw new Error(`No Arena TypeScript cases found in ${casesDir}`);

await mkdir(binDir, { recursive: true });
const results: CaseResult[] = [];

for (let index = 0; index < caseFiles.length; index++) {
  const name = caseFiles[index];
  const casePath = join(casesDir, name);
  console.log(`[${index + 1}/${caseFiles.length}] Running ${name}`);

  await Bun.write(resultsPath, "");
  const child = Bun.spawn(["bun", join(arenaDir, "arena.ts"), casePath], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  const output = [stdout, stderr].filter(Boolean).join("\n");

  const missingTargets = output
    .split("\n")
    .filter((line) => line.startsWith("  ✗ "))
    .map((line) => line.slice(4));
  const buildDiagnostics = extractBuildDiagnostics(output);
  // Arena CI installs scriptc explicitly; a failed scriptc build must fail the
  // case instead of silently benchmarking a reduced target set.
  const requiredTargetFailures = process.env.SCRIPTC_BIN
    ? missingTargets.filter((target) => target.toLowerCase().startsWith("scriptc:"))
    : [];
  const requiredTargetFailure = requiredTargetFailures.length > 0
    ? `Required target build failed: ${requiredTargetFailures.join(", ")}`
    : undefined;
  const scriptcDiagnostics = buildDiagnostics.filter((diagnostic) =>
    diagnostic.toLowerCase().includes("✗ scriptc"),
  );

  if (exitCode !== 0) {
    console.error(`  FAILED ${name} (exit code ${exitCode})`);
    results.push({
      name,
      missingTargets,
      requiredTargetFailures,
      buildDiagnostics,
      failure: [
        formatFailure(output, `Arena exited with code ${exitCode}`),
        ...scriptcDiagnostics,
      ].filter(Boolean).join("\n\n"),
    });
    continue;
  }

  try {
    const timings = parseTimings(await Bun.file(resultsPath).json());
    if (!timings.some((timing) => timing.command.startsWith("onde")))
      throw new Error("Hyperfine results do not include the Onde native target");
    results.push({
      name,
      timings,
      missingTargets,
      requiredTargetFailures,
      buildDiagnostics,
      ...(requiredTargetFailure ? {
        failure: [requiredTargetFailure, ...scriptcDiagnostics].join("\n\n"),
      } : {}),
    });
    if (requiredTargetFailure) {
      console.error(`  FAILED ${name}: ${requiredTargetFailure}`);
      for (const diagnostic of scriptcDiagnostics) console.error(diagnostic);
    } else {
      console.log(`  DONE ${name} (timings captured)`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`  FAILED ${name}: ${message}`);
    results.push({
      name,
      missingTargets,
      requiredTargetFailures,
      buildDiagnostics,
      failure: [formatFailure(output, message), ...scriptcDiagnostics].filter(Boolean).join("\n\n"),
    });
  }
}

const report = renderReport(results, new Date());
await Bun.write(reportPath, report);
console.log(`\nMarkdown report written to ${reportPath}`);

const failed = results.filter((result) => result.timings === undefined || result.failure !== undefined);
console.log(`${results.length - failed.length}/${results.length} Arena benchmarks completed; ${failed.length} failed to produce timings`);
if (failed.length > 0) process.exitCode = 1;
