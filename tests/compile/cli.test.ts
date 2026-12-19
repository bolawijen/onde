import { expect, test } from "bun:test";

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["bun", "node_modules/onde/index.ts", ...args], {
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

test("Onde CLI help is available without running the compiler", async () => {
  const result = await runCli(["--help"]);
  expect(result.code).toBe(0);
  expect(result.stdout).toContain("onde build <entry.ts> -o <output>");
  expect(result.stderr).toBe("");
});

test("Onde CLI requires an explicit subcommand", async () => {
  const result = await runCli([]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('onde: missing command');
  expect(result.stderr).toContain("onde build <entry.ts> -o <output>");
});

test("Onde build requires an entry file and output path", async () => {
  const result = await runCli(["build", "tests/hi.ts"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('onde: build requires "-o <output>"');
});

test("Onde CLI rejects unknown subcommands", async () => {
  const result = await runCli(["watch"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain('onde: unknown command "watch"');
});
