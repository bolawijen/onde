import type { CompilerContext } from "./context";
import { createObjectLayout, PROP_NUMBER, PROP_OBJECT } from "./tables";
import { writeIntern } from "../name";

// Shared instance shape for Bytes and Uint8Array values stored as objects.
// The object itself contains a pointer to its byte allocation and its logical
// length; capacity is represented by the allocation size, not this field.
export function ensureByteInstanceLayout(ctx: CompilerContext, existing = -1): number | undefined {
  const bufferName = writeIntern("buffer", ctx);
  const lengthName = writeIntern("length", ctx);

  if (existing >= 0) {
    const start = ctx.objectPropStarts[existing];
    if (start === undefined || ctx.objectPropCounts[existing] !== 2 ||
        ctx.objectPropNames[start] !== bufferName ||
        ctx.objectPropNames[start + 1] !== lengthName ||
        ctx.objectPropValueTypes[start] !== PROP_OBJECT ||
        ctx.objectPropValueTypes[start + 1] !== PROP_NUMBER) return undefined;
    return existing;
  }

  const layout = createObjectLayout([bufferName, lengthName], ctx);
  const start = ctx.objectPropStarts[layout];
  ctx.objectPropValueTypes[start] = PROP_OBJECT;
  ctx.objectPropValueTypes[start + 1] = PROP_NUMBER;
  ctx.objectPropValues[start + 1] = 0;
  return layout;
}
