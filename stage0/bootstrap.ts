// Build the first native compiler with Stage0, then verify native self-hosting
// through Stage4. The generated bin/onde is an ignored build artifact.
import { spawn } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { bunExecutableCandidates, bunThreadArguments } from "./bootstrap-runtime";

const repoRoot = process.cwd();
const stage0Entry = resolve(repoRoot, "bin", "stage0");
const compilerOutput = resolve(repoRoot, "bin", "onde");
const compilerSource = resolve(repoRoot, "node_modules", "onde", "index.ts");
const smokeSource = resolve(repoRoot, "tests", "bootstrap-smoke.ts");

function assertNativeHostSupported(): void {
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(
      `native bootstrap currently requires Linux x86-64 (host is ${process.platform}-${process.arch}); ` +
      "add the host object format and ABI backend before enabling this host",
    );
  }
}

async function findBunRuntime(): Promise<string> {
  if (process.versions.bun !== undefined) return process.execPath;

  for (const candidate of bunExecutableCandidates(process.platform, process.env.PATH)) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Continue searching PATH entries.
    }
  }

  throw new Error(
    "Bun was not found on PATH. Install Bun to run Stage0; " +
    "then invoke this script with either 'bunx tsx stage0/bootstrap.ts' or " +
    "'npx --yes tsx stage0/bootstrap.ts'.",
  );
}

async function run(label: string, executable: string, args: string[]): Promise<void> {
  await new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(executable, args, {
      cwd: repoRoot,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", (error) => rejectRun(new Error(`${label} could not start: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolveRun();
        return;
      }
      const status = signal === null ? `exit code ${code}` : `signal ${signal}`;
      rejectRun(new Error(`${label} failed with ${status}`));
    });
  });
}

async function runCompiler(
  label: string, compiler: string, args: string[], cwd = repoRoot,
): Promise<void> {
  await new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(compiler, args, {
      cwd,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", (error) => rejectRun(new Error(`${label} could not start: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolveRun();
        return;
      }
      const status = signal === null ? `exit code ${code}` : `signal ${signal}`;
      rejectRun(new Error(`${label} failed with ${status}`));
    });
  });
}

async function requireArtifact(path: string): Promise<void> {
  try {
    await access(path);
  } catch {
    throw new Error(`compiler reported success but did not create ${path}`);
  }
}

async function requireSource(path: string): Promise<void> {
  try {
    await access(path);
  } catch {
    throw new Error(`bootstrap source not found: ${path}`);
  }
}

async function runSmokeExecutable(label: string, executable: string): Promise<void> {
  await new Promise<void>((resolveRun, rejectRun) => {
    const child = spawn(executable, [], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "inherit"],
      windowsHide: true,
    });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.once("error", (error) => rejectRun(new Error(`${label} could not start: ${error.message}`)));
    child.once("close", (code, signal) => {
      if (code !== 0) {
        const status = signal === null ? `exit code ${code}` : `signal ${signal}`;
        rejectRun(new Error(`${label} failed with ${status}`));
        return;
      }
      const actual = stdout.trim();
      const expected = "native compiler bootstrap smoke passed";
      if (actual !== expected) {
        rejectRun(new Error(
          `${label} produced unexpected stdout: ${JSON.stringify(actual)} (expected ${JSON.stringify(expected)})`,
        ));
        return;
      }
      resolveRun();
    });
  });
}

async function requireSameArtifact(left: string, right: string): Promise<void> {
  const [leftBytes, rightBytes] = await Promise.all([readFile(left), readFile(right)]);
  if (!leftBytes.equals(rightBytes)) {
    let mismatch = 0;
    const limit = Math.min(leftBytes.length, rightBytes.length);
    while (mismatch < limit && leftBytes[mismatch] === rightBytes[mismatch]) mismatch++;
    throw new Error(
      `bootstrap did not reach a fixed point: ${left} and ${right} differ at byte ${mismatch}`,
    );
  }
}

async function bootstrap(): Promise<void> {
  const bunRuntime = await findBunRuntime();
  if (process.argv.includes("--check-runtime")) {
    console.log(`bootstrap launcher ready: ${bunRuntime}`);
    return;
  }

  assertNativeHostSupported();
  await requireSource(compilerSource);
  await requireSource(smokeSource);

  const tempRoot = await mkdtemp(join(repoRoot, "stage0", ".onde-bootstrap-"));
  const stage1Smoke = join(tempRoot, "stage1-smoke");
  const stage2 = join(tempRoot, "stage2");
  const stage2Smoke = join(tempRoot, "stage2-smoke");
  const stage3 = join(tempRoot, "stage3");
  const stage3Smoke = join(tempRoot, "stage3-smoke");
  const stage4 = join(tempRoot, "stage4");
  const stage4Smoke = join(tempRoot, "stage4-smoke");
  const threadAvailable =
    typeof (globalThis as typeof globalThis & { Thread?: unknown }).Thread === "function";
  const runtimeArguments = bunThreadArguments(threadAvailable);
  const seedEntry = threadAvailable
    ? stage0Entry
    : resolve(repoRoot, "stage0", "bootstrap-seed.ts");

  // Stage0 is the only seed. Never execute a checked-in or stale bin/onde.
  await rm(compilerOutput, { force: true });
  await run("Stage0 compiling native Onde", bunRuntime, [
    ...runtimeArguments, seedEntry, compilerSource, "-o", compilerOutput,
  ]);
  await requireArtifact(compilerOutput);
  await runSmokeExecutable("Stage1 smoke executable", await compileSmoke(
    compilerOutput, smokeSource, stage1Smoke,
  ));

  await runCompiler("Stage1 compiling Onde", compilerOutput, [
    compilerSource, "-o", stage2,
  ]);
  await requireArtifact(stage2);
  await runCompiler("Stage2 compiling smoke test", stage2, [
    smokeSource, "-o", stage2Smoke,
  ]);
  await requireArtifact(stage2Smoke);
  await runSmokeExecutable("Stage2 smoke executable", stage2Smoke);

  await runCompiler("Stage2 compiling Onde", stage2, [
    compilerSource, "-o", stage3,
  ]);
  await requireArtifact(stage3);
  await runCompiler("Stage3 compiling smoke test", stage3, [
    smokeSource, "-o", stage3Smoke,
  ]);
  await requireArtifact(stage3Smoke);
  await runSmokeExecutable("Stage3 smoke executable", stage3Smoke);

  await runCompiler("Stage3 compiling Onde", stage3, [
    compilerSource, "-o", stage4,
  ]);
  await requireArtifact(stage4);
  await runCompiler("Stage4 compiling smoke test", stage4, [
    smokeSource, "-o", stage4Smoke,
  ]);
  await requireArtifact(stage4Smoke);
  await runSmokeExecutable("Stage4 smoke executable", stage4Smoke);

  await requireSameArtifact(stage3, stage4);
  console.log(`Stage1 compiler: ${compilerOutput}`);
  console.log(`bootstrap artifacts: ${tempRoot}`);
  console.log("source bootstrap passed: Stage0 -> Stage1 -> Stage2 -> Stage3 -> Stage4 (fixed point)");
}

async function compileSmoke(
  compiler: string, source: string, output: string,
): Promise<string> {
  await runCompiler("Stage1 compiling smoke test", compiler, [source, "-o", output]);
  await requireArtifact(output);
  return output;
}

void bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
