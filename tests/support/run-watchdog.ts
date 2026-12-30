import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finishBuild } from "../../node_modules/compiler/build-internals";
import { PATCH_RIP_REL32_TAIL4 } from "../../node_modules/codegen/patch";
import type { CompileContext } from "../../node_modules/codegen/context";
import { compile } from "../harness";

function stackReservation(ctx: CompileContext): number {
  for (let index = 0; index < ctx.patchKinds.length; index++)
    if (ctx.patchKinds[index] === PATCH_RIP_REL32_TAIL4 &&
        ctx.patchIndexes[index] === ctx.functionStackOffset)
      return ctx.instructs.getUint32(ctx.patchOffsets[index] + 4);
  throw new Error("function stack reservation was not generated");
}

function setStackBudget(ctx: CompileContext, multiplier: bigint): number {
  if (multiplier < 1n) throw new RangeError("mock stack budget multiplier must be positive");
  const reservation = stackReservation(ctx);
  const budget = BigInt(reservation) * multiplier;
  for (let index = 0; index < 8; index++)
    ctx.internPool.buffer[ctx.functionStackOffset + index] =
      Number((budget >> BigInt(index * 8)) & 0xffn);
  return reservation;
}

async function runContext(ctx: CompileContext): Promise<{ exitCode: number; elapsedMs: number }> {
  const directory = mkdtempSync(join(tmpdir(), "onde-watchdog-"));
  const executable = join(directory, "program.elf");
  try {
    finishBuild(ctx, executable);
    const start = Bun.nanoseconds();
    const process = Bun.spawn(
      ["timeout", "--preserve-status", "--kill-after=1s", "8s", executable],
      { stdout: "ignore", stderr: "ignore" },
    );
    const exitCode = await process.exited;
    return { exitCode, elapsedMs: (Bun.nanoseconds() - start) / 1_000_000 };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function runInfiniteSourceWithElapsed(
  source: string,
): Promise<{ exitCode: number; elapsedMs: number }> {
  return runContext(compile(source));
}

/** Run native code with its emitted initial frame budget reduced for deterministic tests. */
export async function runWithFunctionStackBudget(
  source: string, multiplier: bigint,
): Promise<{ exitCode: number; elapsedMs: number; reservationBytes: number }> {
  const ctx = compile(source);
  const reservationBytes = setStackBudget(ctx, multiplier);
  return { ...await runContext(ctx), reservationBytes };
}

export async function runInfiniteSource(source: string): Promise<number> {
  return (await runInfiniteSourceWithElapsed(source)).exitCode;
}
