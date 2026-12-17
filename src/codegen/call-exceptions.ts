import type { CompilerContext } from "./context";
import { jccFalse, patchJump } from "./control-flow";
import { emitRuntimeException } from "./runtime-exception";
export { emitRuntimeException } from "./runtime-exception";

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

