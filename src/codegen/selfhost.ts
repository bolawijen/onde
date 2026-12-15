// Verify a complete source self-host bootstrap without overwriting the
// checked-in bootstrap compiler. A successful compiler exit is not enough:
// every generated stage must produce a runnable executable.
declare const Bun: {
  spawn(command: string[], options: { stdio: string[] }): { exited: Promise<number>; stdout: ReadableStream<Uint8Array> };
  nanoseconds(): number;
  file(path: string): { exists(): Promise<boolean>; arrayBuffer(): Promise<ArrayBuffer> };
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

async function requireSameArtifact(left: string, right: string): Promise<void> {
  const [leftBytes, rightBytes] = await Promise.all([
    Bun.file(left).arrayBuffer(),
    Bun.file(right).arrayBuffer(),
  ]);
  if (leftBytes.byteLength !== rightBytes.byteLength)
    throw new Error(`self-host did not reach a fixed point: ${left} and ${right} have different sizes`);
  const leftView = new Uint8Array(leftBytes);
  const rightView = new Uint8Array(rightBytes);
  for (let i = 0; i < leftView.length; i++)
    if (leftView[i] !== rightView[i])
      throw new Error(`self-host did not reach a fixed point: compiler artifacts differ at byte ${i}`);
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

  // Stage 2 and stage 3 must converge to the same compiler artifact.
  await requireSameArtifact(stage3, stage4);
}

try {
  await selfhost();
  console.log("source self-host passed: bootstrap -> stage 2 -> stage 3 -> stage 4 (fixed point)");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
