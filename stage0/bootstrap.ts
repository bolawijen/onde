// Verify a complete Stage0 source bootstrap without overwriting the
// checked-in bootstrap compiler. The orchestration works under Bun or Node
// (via bunx/npx + tsx); the seed compiler itself currently requires Bun.
import { spawn } from "node:child_process";
import { access, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { bunExecutableCandidates } from "./bootstrap-runtime";

const repoRoot = process.cwd();
const bootstrapEntry = resolve(repoRoot, "bin", "onde");
const compilerSource = resolve(repoRoot, "node_modules", "onde", "index.ts");
const smokeSource = resolve(repoRoot, "tests", "bootstrap-smoke.ts");

function assertNativeHostSupported(): void {
  // The current native backend emits Linux x86-64 ELF and uses the Linux
  // syscall ABI. Running the generated stages on other hosts needs PE/COFF
  // and Mach-O backends; the portable bootstrap driver must report this early.
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(
      `native bootstrap currently requires Linux x86-64 (host is ${process.platform}-${process.arch}); ` +
      "add the host object format and ABI backend before enabling this host",
    );
  }
}

async function findBunRuntime(): Promise<string> {
  // bunx executes this script inside Bun, while npx + tsx executes it inside
  // Node. In the latter case, launch the seed compiler with Bun from PATH.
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
    "Bun was not found on PATH. Install Bun to run the native seed compiler; " +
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
    throw new Error(`bootstrap smoke source not found: ${path}`);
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
  await requireSource(smokeSource);

  // Node cannot execute the retained TypeScript compiler namespace directly.
  // Build its package entry inline with Node before using the source bootstrap.
  // Bun can load the TypeScript source itself, so it does not need this build.
  if (process.versions.bun === undefined) {
    await run("build retained TypeScript API namespace", process.execPath, [
      resolve(repoRoot, "node_modules", "typescript", "bin", "tsc"),
      "--target", "ES2020",
      "--module", "NodeNext",
      "--moduleResolution", "NodeNext",
      "--rootDir", resolve(repoRoot, "stage0", "compiler"),
      "--outDir", resolve(repoRoot, "lib"),
      "--lib", "ES2020",
      "--types", "node",
      "--strict",
      "--skipLibCheck",
      "--declaration", "false",
      "--sourceMap", "false",
      "--noEmitOnError",
      resolve(repoRoot, "stage0", "compiler", "typescript.ts"),
    ]);
  }
  const tempRoot = await mkdtemp(join(repoRoot, "stage0", ".onde-bootstrap-"));
  const stage2 = join(tempRoot, "stage2");
  const stage2Smoke = join(tempRoot, "stage2-smoke");
  const stage3 = join(tempRoot, "stage3");
  const stage3Smoke = join(tempRoot, "stage3-smoke");
  const stage4 = join(tempRoot, "stage4");
  const stage4Smoke = join(tempRoot, "stage4-smoke");

  // Start the seed compiler through Bun itself, not through a POSIX shebang.
  await run("bootstrap compiling Onde", bunRuntime, [
    bootstrapEntry, compilerSource, "-o", stage2,
  ]);
  await requireArtifact(stage2);

  // Stage 2 must compile and run an ordinary program before it is trusted.
  await runCompiler("stage 2 compiling smoke test", stage2, [
    smokeSource, "-o", stage2Smoke,
  ]);
  await requireArtifact(stage2Smoke);
  await runSmokeExecutable("stage 2 smoke executable", stage2Smoke);

  // Stage 2 must also compile the compiler again. Stage 3 must be executable
  // and retain the ability to compile and run the same smoke program.
  await runCompiler("stage 2 compiling Onde", stage2, [
    compilerSource, "-o", stage3,
  ]);
  await requireArtifact(stage3);
  await runCompiler("stage 3 compiling smoke test", stage3, [
    smokeSource, "-o", stage3Smoke,
  ]);
  await requireArtifact(stage3Smoke);
  await runSmokeExecutable("stage 3 smoke executable", stage3Smoke);

  // A stable stage 3 must compile the compiler once more, not only ordinary
  // programs. Stage 4 must remain executable and preserve that behavior.
  await runCompiler("stage 3 compiling Onde", stage3, [
    compilerSource, "-o", stage4,
  ]);
  await requireArtifact(stage4);
  await runCompiler("stage 4 compiling smoke test", stage4, [
    smokeSource, "-o", stage4Smoke,
  ]);
  await requireArtifact(stage4Smoke);
  await runSmokeExecutable("stage 4 smoke executable", stage4Smoke);

  // Stage 3 and stage 4 must converge to the same compiler artifact.
  await requireSameArtifact(stage3, stage4);
  console.log(`bootstrap artifacts: ${tempRoot}`);
  console.log("source bootstrap passed: bootstrap -> stage 2 -> stage 3 -> stage 4 (fixed point)");
}

void bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
