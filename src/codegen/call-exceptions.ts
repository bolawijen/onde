import type { CompilerContext } from "./context";
import { jccFalse, patchJump } from "./control-flow";
import { exitProcess } from "./syscall";

// A source-function call returns its value in RAX and its exception status in
// EDX. The normal path skips the inline unwind/handler path.
export function checkCallException(ctx: CompilerContext): void {
  const handle = ctx.callExceptionHandler;
  if (!handle) return;
  ctx.instructs.push(0x85, 0xd2); // test edx, edx
  const normal = jccFalse(0x84, ctx); // jz normal continuation
  handle();
  patchJump(normal, ctx.instructs.length, ctx);
}


// Route a failing inline runtime operation (for example, a Linux syscall
// emitted by an API plugin) through the active language-level catch/finally
// stack. RAX carries the failure payload into the shared unwinder.
export function emitRuntimeException(ctx: CompilerContext): void {
  // Restore argument registers saved by the plugin-call wrapper before
  // entering catch/finally. Clear the callback while emitting the unwind so
  // a nested plugin in a finally block cannot run the outer cleanup twice.
  const cleanup = ctx.runtimeExceptionCleanup;
  ctx.runtimeExceptionCleanup = null;
  try {
    cleanup?.();
    const handle = ctx.callExceptionHandler;
    if (handle) handle();
    else exitProcess(ctx, 1);
  } finally {
    ctx.runtimeExceptionCleanup = cleanup;
  }
}
