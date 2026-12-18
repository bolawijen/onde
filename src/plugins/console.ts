import type { CompilerContext } from "../codegen/context";
import type { OndeModule } from "../plugin";
import { SYS_WRITE } from "../codegen/syscall";
import { ARG_NUMBER, ARG_STRING, readArgCount, readArgKind, readArgString, readArgValue } from "../codegen/args";
import { utf8ByteLength } from "../name";
import { patchImm32 } from "../codegen/patch";

const STDOUT = 0x01;
const STDERR = 0x02;

function writeConsole(args: number, ctx: CompilerContext, fd: number): void {
  let length = 0;
  const count = readArgCount(args, ctx);
  if (count === undefined) return;
  const texts: string[] = [];
  for (let i = 0; i < count; i++) {
    const kind = readArgKind(args, i, ctx);
    if (kind !== ARG_STRING && kind !== ARG_NUMBER)
      throw new TypeError(`console.log argument ${i} must be a compile-time string or number`);
    const value = readArgValue(args, i, ctx);
    const text = kind === ARG_STRING ? readArgString(args, i, ctx) : String(value);
    if (text === undefined) throw new TypeError(`console.log argument ${i} has an invalid string id`);
    texts.push(text);
    length += utf8ByteLength(text) + 1;
    if (!Number.isSafeInteger(length) || length > 0xffffffff) return;
  }
  const index = ctx.internPool.length;
  if (count === 0) {
    ctx.internPool.push(0x0a);
    length = 1;
  }
  for (const text of texts) {
    ctx.internPool.writeUtf8(text);
    ctx.internPool.push(0x20);
  }

  // overwrite last whitespace
  if (count) { ctx.internPool.length -= 1; ctx.internPool.push(0x0a); }
  ctx.instructs.push(
    0xb8, SYS_WRITE, 0x00, 0x00, 0x00,
    0xbf, fd, 0x00, 0x00, 0x00,
    0xbe,
  );
  patchImm32(ctx, index);
  ctx.instructs.push(
    0xba, length & 0xff, (length >> 8) & 0xff, (length >> 16) & 0xff, (length >> 24) & 0xff,
    0x0f, 0x05,
  )
}

export function log(args: number, ctx: CompilerContext): void {
  writeConsole(args, ctx, STDOUT);
}

export function error(args: number, ctx: CompilerContext): void {
  writeConsole(args, ctx, STDERR);
}

export const api: OndeModule[] = [["console", "object", ["log", "error"], [log, error]]];
