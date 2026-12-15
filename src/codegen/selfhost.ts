// Verify a complete source self-host bootstrap without overwriting the
// checked-in bootstrap compiler. A successful compiler exit is not enough:
// every generated stage must produce a runnable executable.
declare const Bun: {
  spawn(command: string[], options: { stdio: string[] }): { exited: Promise<number>; stdout: ReadableStream<Uint8Array> };
  nanoseconds(): number;
  file(path: string): { exists(): Promise<boolean> };
};
declare const process: { exit(code: number): never };

async function run(label: string, command: string[]): Promise<void> {
  const proc = Bun.spawn(command, { stdio: ["inherit", "inherit", "inherit"] });
  const code = await proc.exited;
  if (code !== 0) throw new Error(`${label} failed with exit code ${code}`);
}

async function runSmoke(label: string, command: string[]): Promise<void> {
  const proc = Bun.spawn(command, { stdio: ["inherit", "pipe", "inherit"] });
  const [code, output] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
  ]);
  if (code !== 0) throw new Error(`${label} failed with exit code ${code}`);
  const expected = "self-host runtime passed\n";
  if (output !== expected)
    throw new Error(`${label} produced unexpected output: ${JSON.stringify(output)}`);
}

async function requireArtifact(path: string): Promise<void> {
  if (!(await Bun.file(path).exists()))
    throw new Error(`compiler reported success but did not create ${path}`);
}

async function selfhost(): Promise<void> {
  const suffix = Bun.nanoseconds().toString();
  const stage2 = `/tmp/onde-selfhost-${suffix}-stage2`;
  const stage2Smoke = `/tmp/onde-selfhost-${suffix}-stage2-smoke`;
  const stage3 = `/tmp/onde-selfhost-${suffix}-stage3`;
  const stage3Smoke = `/tmp/onde-selfhost-${suffix}-stage3-smoke`;
  const stage4 = `/tmp/onde-selfhost-${suffix}-stage4`;
  const stage4Smoke = `/tmp/onde-selfhost-${suffix}-stage4-smoke`;
  const stage5 = `/tmp/onde-selfhost-${suffix}-stage5`;
  const stage5Smoke = `/tmp/onde-selfhost-${suffix}-stage5-smoke`;

  // The checked-in ./bin/onde is the Bun-launched bootstrap compiler.
  await run("bootstrap compiling Onde", ["./bin/onde", "./src/onde.ts", "-o", stage2]);
  await requireArtifact(stage2);

  // Stage 2 must compile and run an ordinary program before it is trusted.
  await run("stage 2 compiling smoke test", [stage2, "./tests/selfhost-smoke.ts", "-o", stage2Smoke]);
  await requireArtifact(stage2Smoke);
  await runSmoke("stage 2 smoke executable", [stage2Smoke]);

  // Stage 2 must also compile the compiler again. Stage 3 must be executable
  // and retain the ability to compile and run the same smoke program.
  await run("stage 2 compiling Onde", [stage2, "./src/onde.ts", "-o", stage3]);
  await requireArtifact(stage3);
  await run("stage 3 compiling smoke test", [stage3, "./tests/selfhost-smoke.ts", "-o", stage3Smoke]);
  await requireArtifact(stage3Smoke);
  await runSmoke("stage 3 smoke executable", [stage3Smoke]);

  // A stable stage 3 must compile the compiler once more, not only ordinary
  // programs. Stage 4 must remain executable and preserve that behavior.
  await run("stage 3 compiling Onde", [stage3, "./src/onde.ts", "-o", stage4]);
  await requireArtifact(stage4);
  await run("stage 4 compiling smoke test", [stage4, "./tests/selfhost-smoke.ts", "-o", stage4Smoke]);
  await requireArtifact(stage4Smoke);
  await runSmoke("stage 4 smoke executable", [stage4Smoke]);

  // Keep validating compiler-on-compiler output at the latest stage too.
  await run("stage 4 compiling Onde", [stage4, "./src/onde.ts", "-o", stage5]);
  await requireArtifact(stage5);
  await run("stage 5 compiling smoke test", [stage5, "./tests/selfhost-smoke.ts", "-o", stage5Smoke]);
  await requireArtifact(stage5Smoke);
  await runSmoke("stage 5 smoke executable", [stage5Smoke]);
}

try {
  await selfhost();
  console.log("source self-host passed: bootstrap -> stage 2 -> stage 3 -> stage 4 -> stage 5");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
