// Verify a complete Stage0 source bootstrap without overwriting the
// checked-in bootstrap compiler. Keep orchestration host-portable: no shell,
// POSIX-only paths, chmod, or platform-specific temporary directory.
import { spawn } from "node:child_process";
import { access, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = process.cwd();
const bootstrapRuntime = process.execPath;
const bootstrapEntry = resolve(repoRoot, "bin", "onde");
const compilerSource = resolve(repoRoot, "node_modules", "onde", "index.ts");
const smokeSource = resolve(repoRoot, "tests", "bootstrap-smoke.ts");

function assertNativeHostSupported(): void {
  // node_modules/codegen/elf.ts currently emits Linux x86-64 ELF images and
  // the generated programs use the Linux syscall ABI. Do not disguise that
  // backend limitation as a temporary-directory or process-spawning failure.
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(
      `native bootstrap currently requires Linux x86-64 (host is ${process.platform}-${process.arch}); ` +
      "add the host object format and ABI backend before enabling this host",
    );
  }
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

async function runCompiler(label: string, compiler: string, args: string[]): Promise<void> {
  await run(label, compiler, args);
}

async function requireArtifact(path: string): Promise<void> {
  try {
    await access(path);
  } catch {
    throw new Error(`compiler reported success but did not create ${path}`);
  }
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
  assertNativeHostSupported();

  const tempRoot = await mkdtemp(join(tmpdir(), "onde-bootstrap-"));
  const stage2 = join(tempRoot, "stage2");
  const stage2Smoke = join(tempRoot, "stage2-smoke");
  const stage3 = join(tempRoot, "stage3");
  const stage3Smoke = join(tempRoot, "stage3-smoke");
  const stage4 = join(tempRoot, "stage4");
  const stage4Smoke = join(tempRoot, "stage4-smoke");

  // Start the seed compiler through the current Bun executable instead of
  // relying on a POSIX shebang or executable-bit handling.
  await run("bootstrap compiling Onde", bootstrapRuntime, [
    bootstrapEntry, "build", compilerSource, "-o", stage2,
  ]);
  await requireArtifact(stage2);

  // Stage 2 must compile and run an ordinary program before it is trusted.
  await runCompiler("stage 2 compiling smoke test", stage2, [
    "build", smokeSource, "-o", stage2Smoke,
  ]);
  await requireArtifact(stage2Smoke);
  await runCompiler("stage 2 smoke executable", stage2Smoke, []);

  // Stage 2 must also compile the compiler again. Stage 3 must be executable
  // and retain the ability to compile and run the same smoke program.
  await runCompiler("stage 2 compiling Onde", stage2, [
    "build", compilerSource, "-o", stage3,
  ]);
  await requireArtifact(stage3);
  await runCompiler("stage 3 compiling smoke test", stage3, [
    "build", smokeSource, "-o", stage3Smoke,
  ]);
  await requireArtifact(stage3Smoke);
  await runCompiler("stage 3 smoke executable", stage3Smoke, []);

  // A stable stage 3 must compile the compiler once more, not only ordinary
  // programs. Stage 4 must remain executable and preserve that behavior.
  await runCompiler("stage 3 compiling Onde", stage3, [
    "build", compilerSource, "-o", stage4,
  ]);
  await requireArtifact(stage4);
  await runCompiler("stage 4 compiling smoke test", stage4, [
    "build", smokeSource, "-o", stage4Smoke,
  ]);
  await requireArtifact(stage4Smoke);
  await runCompiler("stage 4 smoke executable", stage4Smoke, []);

  // Stage 3 and stage 4 must converge to the same compiler artifact.
  await requireSameArtifact(stage3, stage4);
  console.log(`bootstrap artifacts: ${tempRoot}`);
}

try {
  await bootstrap();
  console.log("source bootstrap passed: bootstrap -> stage 2 -> stage 3 -> stage 4 (fixed point)");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
