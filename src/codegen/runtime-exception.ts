import type { CompilerContext } from "./context";
import { handleCallException } from "./codegen";
import { popReg } from "./control-flow";

// Shared runtime exception edge used by syscall helpers and API plugins.
// RAX carries the failing operation's return value (e.g. -errno).
export function emitRuntimeException(ctx: CompilerContext): void {
  // Restore argument registers saved by the plugin-call wrapper before
  // entering catch/finally. Clear the callback while emitting the unwind so
  // a nested plugin in a finally block cannot run the outer cleanup twice.
  const savedRegisters = ctx.runtimeExceptionSavedRegisters;
  ctx.runtimeExceptionSavedRegisters = null;
  try {
    if (savedRegisters) {
      for (let index = savedRegisters.length - 1; index >= 0; index--)
        popReg(savedRegisters[index], ctx);
    }
    if (ctx.callExceptionHandlerEnabled) handleCallException(ctx);
    else {
      // SYS_exit(1), kept local to avoid coupling the exception dispatcher
      // back to syscall.ts (which also uses this module).
      ctx.instructs.push(
        0xb8, 0x3c, 0, 0, 0,
        0xbf, 1, 0, 0, 0,
        0x0f, 0x05,
      );
    }
  } finally {
    ctx.runtimeExceptionSavedRegisters = savedRegisters;
  }
}
