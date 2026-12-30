import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { expect, test } from "bun:test";
import { bunExecutableCandidates, bunThreadArguments } from "../../stage0/bootstrap-runtime";

test("bootstrap resolves Bun from Unix PATH when launched by npx/Node", () => {
  expect(bunExecutableCandidates("linux", "/usr/local/bin:/opt/bun/bin")).toEqual([
    "/usr/local/bin/bun",
    "/opt/bun/bin/bun",
  ]);
});

test("bootstrap resolves the native Bun executable from Windows PATH", () => {
  expect(bunExecutableCandidates("win32", "C:\\Bun;D:\\Tools\\bun\\bin")).toEqual([
    "C:\\Bun\\bun.exe",
    "D:\\Tools\\bun\\bin\\bun.exe",
  ]);
});

test("bootstrap resolves Bun from macOS PATH", () => {
  expect(bunExecutableCandidates("darwin", "/opt/homebrew/bin:/usr/local/bin")).toEqual([
    "/opt/homebrew/bin/bun",
    "/usr/local/bin/bun",
  ]);
});

test("bootstrap forwards the shared-memory thread flag to the seed compiler", () => {
  expect(bunThreadArguments(true)).toEqual(["--useJSThreads"]);
  expect(bunThreadArguments(false)).toEqual([]);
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
