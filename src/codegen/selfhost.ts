// Build the compiler with the current native compiler without overwriting it.
// Run this via `bun run selfhost`; keep orchestration outside src/onde.ts so
// it is not part of the program that must itself be lowered.
declare const Bun: {
  spawn(command: string[], options: { stdio: string[] }): { exited: Promise<number> };
  nanoseconds(): number;
};
declare const process: { exit(code: number): never };

const proc = Bun.spawn(["./bin/onde", "./src/onde.ts", "-o", "./bin/onde-stage2-" + Bun.nanoseconds()], {
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await proc.exited);
