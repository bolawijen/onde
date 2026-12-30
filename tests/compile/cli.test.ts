import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function runCli(args: string[], stage0 = false): Promise<{ code: number; stdout: string; stderr: string }> {
  const command = stage0
    ? [process.execPath, "stage0/bootstrap-seed.ts", ...args]
    : ["bin/onde", ...args];
  const proc = Bun.spawn(command, {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

test("Onde CLI help documents direct source compilation", async () => {
  const result = await runCli(["--help"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("bin/onde <entry.ts> -o <output>");
  expect(result.stdout).not.toContain("onde build");
  expect(result.stderr).toBe("");
});

test("Onde CLI requires an entry source file", async () => {
  const result = await runCli([]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("onde: missing entry source file");
  expect(result.stderr).toContain("bin/onde <entry.ts> -o <output>");
});

test("Onde CLI requires an output path after the source file", async () => {
  const result = await runCli(["tests/hi.ts"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('onde: requires "-o <output>"');
});

test("Onde CLI compiles a source path without a subcommand", async () => {
  const directory = await mkdtemp(join(tmpdir(), "onde-cli-"));
  const output = join(directory, "program");
  try {
    const result = await runCli(["tests/hi.ts", "-o", output], true);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");

    const proc = Bun.spawn([output], { stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(code).toBe(0);
    expect(stdout).toContain("Halo mande. Onde mande, lamak bana rendang ko!");
    expect(stderr).toBe("");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Onde CLI rejects extra arguments", async () => {
  const result = await runCli(["tests/hi.ts", "-o", "program", "unexpected"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("onde: unexpected extra argument");
});
