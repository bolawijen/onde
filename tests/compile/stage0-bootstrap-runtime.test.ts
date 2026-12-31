import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { nodeWorkerExecArguments } from "../../stage0/bootstrap-runtime";

test("Node parser workers inherit ESM and CommonJS TypeScript loaders", () => {
  const args = [
    "--trace-warnings",
    "--import", "file:///cache/tsx/dist/loader.mjs",
    "--stack-trace-limit=10",
    "--require", "/cache/tsx/dist/preflight.cjs",
  ];
  expect(nodeWorkerExecArguments(args)).toEqual([
    "--import", "file:///cache/tsx/dist/loader.mjs",
    "--require", "/cache/tsx/dist/preflight.cjs",
  ]);
});

test("Node parser workers preserve inline loader flags", () => {
  const args = [
    "--secure-heap=0",
    "--import=file:///cache/tsx/dist/loader.mjs",
    "--require=/cache/tsx/dist/preflight.cjs",
    "-r=tsx/register",
  ];
  expect(nodeWorkerExecArguments(args)).toEqual([
    "--import=file:///cache/tsx/dist/loader.mjs",
    "--require=/cache/tsx/dist/preflight.cjs",
    "-r=tsx/register",
  ]);
});

test("Node parser workers accept an empty runtime argument list", () => {
  expect(nodeWorkerExecArguments([])).toEqual([]);
});

test("Node worker arguments are copied before creating a worker", () => {
  const args = ["--import", "tsx/loader", "--stack-trace-limit=10"];
  const workerArgs = nodeWorkerExecArguments(args);
  workerArgs.push("--trace-warnings");
  expect(args).toEqual(["--import", "tsx/loader", "--stack-trace-limit=10"]);
});

test("runtime check does not report a completed source bootstrap", async () => {
  const repoRoot = resolve(import.meta.dir, "../..");
  const output = await new Promise<string>((resolveOutput, rejectOutput) => {
    const child = spawn(process.execPath, [
      resolve(repoRoot, "stage0/bootstrap.ts"),
      "--check-runtime",
    ], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.once("error", rejectOutput);
    child.once("close", (code, signal) => {
      if (code !== 0) {
        const status = signal === null ? `exit code ${code}` : `signal ${signal}`;
        rejectOutput(new Error(`bootstrap runtime check failed with ${status}: ${stderr}`));
        return;
      }
      resolveOutput(stdout);
    });
  });

  expect(output).toContain("bootstrap launcher ready:");
  expect(output).not.toContain("source bootstrap passed:");
});
