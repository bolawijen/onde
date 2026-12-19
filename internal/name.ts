import type { CompilerContext } from "../node_modules/codegen/context";
import { Bytes } from "./bytes";



export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

// // Append UTF-8 payload bytes without a terminator, or append a C string with
// // exactly one trailing NUL. Return the payload's byte offset in the pool.
// export function appendBytes(text: string, pool: Bytes): number {
//   const offset = pool.length;
//   writeUtf8(text, pool);
//   return offset;
// }

// export function appendCString(text: string, pool: Bytes): number {
//   const offset = appendBytes(text, pool);
//   pool.push(0);
//   return offset;
// }

function readUtf8Byte(bytes: Bytes, index: number): number {
  return bytes.getUint8(index);
}

export function decodeUtf8(bytes: Bytes, start: number, length: number): string {
  let text = "";
  for (let i = start; i < start + length;) {
    const a = readUtf8Byte(bytes, i++);
    let cp = 0;
    if (a < 0x80) cp = a;
    else if (a < 0xe0 && i < start + length) cp = ((a & 0x1f) << 6) | (readUtf8Byte(bytes, i++) & 0x3f);
    else if (a < 0xf0 && i + 1 < start + length) cp = ((a & 0x0f) << 12) | ((readUtf8Byte(bytes, i++) & 0x3f) << 6) | (readUtf8Byte(bytes, i++) & 0x3f);
    else if (i + 2 < start + length) cp = ((a & 7) << 18) | ((readUtf8Byte(bytes, i++) & 0x3f) << 12) | ((readUtf8Byte(bytes, i++) & 0x3f) << 6) | (readUtf8Byte(bytes, i++) & 0x3f);
    else { text += "\ufffd"; break; }
    if (cp <= 0xffff) text += String.fromCharCode(cp);
    else {
      cp -= 0x10000;
      text += String.fromCharCode(0xd800 | (cp >> 10), 0xdc00 | (cp & 0x3ff));
    }
  }
  return text;
}

export function readUtf8(bytes: ByteSource, start: number, length: number): string {
  return decodeUtf8(bytes, start, length);
}

// ─── interned names ──────────────────────────────────────────────────────
// Interned names live as bytes in internPool, and each name's
// (start, length) is recorded in the parallel internStarts / internLengths
// arrays. A name's id is its index in those arrays, so resolution is a plain
// byte comparison — no separate JS string table to keep in step.

// Find an interned name's id, or -1 when it was never interned.
function findInternBytes(encoded: Uint8Array, ctx: CompilerContext): number {
  const ctxField_internPool = ctx.internPool;
  const encodedLength = encoded.length;
  for (let id = 0; id < ctx.internStarts.length; id++) {
    const start = ctx.internStarts[id];
    if (ctx.internLengths[id] !== encodedLength) continue;
    let same = true;
    for (let index = 0; index < encodedLength; index++) {
      if (ctxField_internPool.getUint8(start + index) !== encoded[index]) {
        same = false;
        break;
      }
    }
    if (same) return id;
  }
  return -1;
}

export function readIntern(name: string, ctx: CompilerContext): number {
  return findInternBytes(new TextEncoder().encode(name), ctx);
}

/** Look up a UTF-8 source slice in the intern pool without decoding it. */
export function readInternBytes(
  source: { getUint8(index: number): number },
  start: number,
  length: number,
  ctx: CompilerContext,
): number {
  const ctxField_internPool = ctx.internPool;
  for (let id = 0; id < ctx.internStarts.length; id++) {
    if (ctx.internLengths[id] !== length) continue;
    const internStart = ctx.internStarts[id];
    let same = true;
    for (let offset = 0; offset < length; offset++) {
      if (ctxField_internPool.getUint8(internStart + offset) !== source.getUint8(start + offset)) {
        same = false;
        break;
      }
    }
    if (same) return id;
  }
  return -1;
}

/** Intern a UTF-8 source slice without decoding it into a JavaScript string. */
export function writeInternBytes(
  source: { getUint8(index: number): number },
  start: number,
  length: number,
  ctx: CompilerContext,
): number {
  const ctxField_internStarts = ctx.internStarts;
  const ctxField_internLengths = ctx.internLengths;
  const ctxField_internPool = ctx.internPool;
  const existing = readInternBytes(source, start, length, ctx);
  if (existing !== -1) return existing;

  const encoded = new Uint8Array(length);
  for (let offset = 0; offset < length; offset++)
    encoded[offset] = source.getUint8(start + offset);
  const id = ctx.internStarts.length;
  ctxField_internStarts.push(ctx.internPool.length);
  ctxField_internLengths.push(length);
  ctxField_internPool.push(encoded);
  return id;
}

// Intern a name, returning its id. Idempotent: an already-interned name keeps
// its id.
export function writeIntern(name: string | Uint8Array, ctx: CompilerContext): number {
  const ctxField_internStarts = ctx.internStarts;
  const ctxField_internLengths = ctx.internLengths;
  const ctxField_internPool = ctx.internPool;
  let encoded: Uint8Array;
  if (typeof name === "string") encoded = new TextEncoder().encode(name);
  else encoded = name;
  const existing = findInternBytes(encoded, ctx);
  if (existing !== -1) return existing;
  const id = ctx.internStarts.length;
  ctxField_internStarts.push(ctx.internPool.length);
  ctxField_internLengths.push(encoded.byteLength);
  ctxField_internPool.push(encoded);
  return id;
}

/** Compare an interned UTF-8 name with a fixed string without decoding it. */
export function internTextEquals(id: number, text: string, ctx: CompilerContext): boolean {
  const ctxField_internPool = ctx.internPool;
  const start = ctx.internStarts[id];
  const length = ctx.internLengths[id];
  if (start === undefined || length === undefined) return false;

  if (text.length === length) {
    let ascii = true;
    for (let offset = 0; offset < length; offset++) {
      const code = text.charCodeAt(offset);
      if (code > 0x7f) {
        ascii = false;
        break;
      }
      if (ctxField_internPool.getUint8(start + offset) !== code) return false;
    }
    if (ascii) return true;
  }

  const encoded = new TextEncoder().encode(text);
  if (length !== encoded.length) return false;
  for (let offset = 0; offset < length; offset++)
    if (ctxField_internPool.getUint8(start + offset) !== encoded[offset]) return false;
  return true;
}

/** Resolve an already-interned `left.right` symbol using the two component ids. */
export function readQualifiedInternId(leftId: number, rightId: number, ctx: CompilerContext): number {
  const ctxField_internPool = ctx.internPool;
  const leftStart = ctx.internStarts[leftId];
  const leftLength = ctx.internLengths[leftId];
  const rightStart = ctx.internStarts[rightId];
  const rightLength = ctx.internLengths[rightId];
  if (leftStart === undefined || leftLength === undefined ||
      rightStart === undefined || rightLength === undefined) return -1;

  const qualifiedLength = leftLength + 1 + rightLength;
  for (let id = 0; id < ctx.internStarts.length; id++) {
    if (ctx.internLengths[id] !== qualifiedLength) continue;
    const start = ctx.internStarts[id];
    let same = true;
    for (let offset = 0; offset < leftLength; offset++) {
      if (ctxField_internPool.getUint8(start + offset) !== ctxField_internPool.getUint8(leftStart + offset)) {
        same = false;
        break;
      }
    }
    if (!same || ctxField_internPool.getUint8(start + leftLength) !== 0x2e) continue;
    for (let offset = 0; offset < rightLength; offset++) {
      if (ctxField_internPool.getUint8(start + leftLength + 1 + offset) !==
          ctxField_internPool.getUint8(rightStart + offset)) {
        same = false;
        break;
      }
    }
    if (same) return id;
  }
  return -1;
}

/** Find a fixed compiler field name by its intern id, without string decoding. */
export function internTextIndex(
  id: number, values: readonly string[], ctx: CompilerContext,
): number {
  for (let index = 0; index < values.length; index++)
    if (internTextEquals(id, values[index], ctx)) return index;
  return -1;
}

export function readInternText(id: number, ctx: CompilerContext): string | undefined {
  const start = ctx.internStarts[id];
  const length = ctx.internLengths[id];
  if (start === undefined || length === undefined) return undefined;
  return decodeUtf8(ctx.internPool, start, length);
}


export const NAME_VAR_COUNT = 6;

export function nameVarRegister(index: number): number {
  switch (index) {
    case 0: return 12;
    case 1: return 13;
    case 2: return 14;
    case 3: return 15;
    case 4: return 3;
    case 5: return 5;
    default: throw new RangeError("variable register index out of range");
  }
}

export function isNameVarRegister(reg: number): boolean {
  return reg === 12 || reg === 13 || reg === 14 || reg === 15 || reg === 3 || reg === 5;
}

export function writeName(name: string, ctx: CompilerContext): number | undefined {
  const id = writeIntern(name, ctx)
}

/** Begin a lexical scope for function-local bindings and return its stable record. */
export function pushLocalNameScope(
  ctx: CompilerContext,
): { nameIds: number[]; slots: number[] } {
  const ctxField_localNameScopes = ctx.localNameScopes;
  if (!ctx.localNames)
    throw new Error("local name scopes can only be used while emitting a function");
  const scope = { nameIds: [], slots: [] };
  ctxField_localNameScopes.push(scope);
  return scope;
}

/** Leave the current lexical scope while keeping allocated frame slots stable. */
export function popLocalNameScope(ctx: CompilerContext): void {
  const ctxField_localNameScopes = ctx.localNameScopes;
  if (!ctx.localNames || ctx.localNameScopes.length === 0)
    throw new Error("no active local name scope");
  ctxField_localNameScopes.pop();
}

/** Allocate a stable stack slot for a binding in the current lexical scope. */
export function writeLocalNameSlot(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_localNames = ctx.localNames;
  if (id < 0) return undefined;
  if (!ctxField_localNames)
    throw new Error("local stack slots can only be allocated while emitting a function");
  if (ctx.localNameScopes.length === 0) pushLocalNameScope(ctx);
  const scope = ctx.localNameScopes[ctx.localNameScopes.length - 1];
  const existing = scope.nameIds.indexOf(id);
  if (existing !== -1) return scope.slots[existing];
  const slot = ctx.localNames.length;
  ctxField_localNames.push(id);
  scope.nameIds.push(id);
  scope.slots.push(slot);
  return slot;
}

/** Resolve the nearest visible local binding without creating a new slot. */
export function readLocalNameSlot(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_localNames = ctx.localNames;
  if (id < 0 || !ctxField_localNames) return undefined;
  for (let i = ctx.localNameScopes.length - 1; i >= 0; i--) {
    const scope = ctx.localNameScopes[i];
    const binding = scope.nameIds.lastIndexOf(id);
    if (binding !== -1) return scope.slots[binding];
  }
  // Compatibility for direct API users that predate explicit scope setup.
  if (ctx.localNameScopes.length === 0) {
    const slot = ctxField_localNames.indexOf(id);
    return slot === -1 ? undefined : slot;
  }
  return undefined;
}

/** Allocate or look up a legacy register-backed local binding. */
function formatInternNames(values: number[], ctx: CompilerContext): string {
  let result = "";
  for (let index = 0; index < values.length; index++) {
    if (index > 0) result += ", ";
    const value = readInternText(values[index], ctx);
    result += value ?? String(values[index]);
  }
  return result;
}

export function writeLocalNameRegister(id: number, ctx: CompilerContext): number | undefined {
  const slot = writeLocalNameSlot(id, ctx);
  if (slot === undefined) return undefined;
  if (slot >= NAME_VAR_COUNT) {
    const name = readInternText(id, ctx) ?? String(id);
    throw new RangeError(`cannot allocate local variable "${name}": legacy register-backed locals exhausted; locals=[${formatInternNames(ctx.localNames!, ctx)}]`);
  }
  return nameVarRegister(slot);
}

/** Resolve a local through the temporary register-backed compatibility path. */
export function readLocalNameRegister(id: number, ctx: CompilerContext): number | undefined {
  const slot = readLocalNameSlot(id, ctx);
  return slot !== undefined && slot < NAME_VAR_COUNT ? nameVarRegister(slot) : undefined;
}

/** Global bindings retain their own table and never consume local stack slots. */
export function writeGlobalNameRegister(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_vars = ctx.vars;
  const ctxField_constantIds = ctx.constantIds;
  const ctxField_identifiers = ctx.identifiers;
  if (id < 0) return undefined;
  let index = ctxField_vars.indexOf(id);
  if (index === -1) {
    if (ctx.vars.length >= NAME_VAR_COUNT) {
      const name = readInternText(id, ctx) ?? String(id);
      throw new RangeError(`cannot allocate global variable "${name}": legacy global registers exhausted; globals=[${formatInternNames(ctx.vars, ctx)}]; numericConstant=${ctxField_constantIds.indexOf(id)}`);
    }
    index = ctx.vars.length;
    ctxField_vars.push(id);
    ctxField_identifiers.push(id);
  }
  return nameVarRegister(index);
}

export function readGlobalNameRegister(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_vars = ctx.vars;
  if (id < 0) return undefined;
  const index = ctxField_vars.indexOf(id);
  return index === -1 ? undefined : nameVarRegister(index);
}

/** Allocate an addressable eight-byte data slot for a global binding. */
export function writeGlobalNameOffset(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_globalNameIds = ctx.globalNameIds;
  const ctxField_internPool = ctx.internPool;
  const ctxField_globalOffsets = ctx.globalOffsets;
  if (id < 0) return undefined;
  const existing = ctxField_globalNameIds.indexOf(id);
  if (existing !== -1) return ctx.globalOffsets[existing];
  const offset = ctx.internPool.length;
  ctxField_internPool.push(new Uint8Array(8));
  ctxField_globalNameIds.push(id);
  ctxField_globalOffsets.push(offset);
  return offset;
}

/** Resolve an existing addressable global slot without allocating it. */
export function readGlobalNameOffset(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_globalNameIds = ctx.globalNameIds;
  if (id < 0) return undefined;
  const index = ctxField_globalNameIds.indexOf(id);
  return index === -1 ? undefined : ctx.globalOffsets[index];
}

/** A binding's storage identity, independent of the register used to access it. */
export type NameLocation =
  | { kind: "local"; slot: number }
  | { kind: "global"; offset: number; register?: number };

/** Allocate a binding and return its canonical storage location. */
export function writeNameLocation(id: number, ctx: CompilerContext): NameLocation | undefined {
  if (id < 0) return undefined;
  if (ctx.localNames) {
    const slot = writeLocalNameSlot(id, ctx);
    return slot === undefined ? undefined : { kind: "local", slot };
  }
  const offset = writeGlobalNameOffset(id, ctx);
  if (offset === undefined) return undefined;
  const register = readGlobalNameRegister(id, ctx) ??
    (ctx.vars.length < NAME_VAR_COUNT ? writeGlobalNameRegister(id, ctx) : undefined);
  return { kind: "global", offset, register };
}

/** Resolve an existing binding without changing its storage identity. */
export function readNameLocation(id: number, ctx: CompilerContext): NameLocation | undefined {
  if (id < 0) return undefined;
  if (ctx.localNames) {
    const slot = readLocalNameSlot(id, ctx);
    if (slot !== undefined) return { kind: "local", slot };
  }
  const offset = readGlobalNameOffset(id, ctx);
  if (offset === undefined) return undefined;
  const register = readGlobalNameRegister(id, ctx);
  // rbp is a valid legacy global cache register at module scope, but an active
  // function frame owns it as the frame pointer. In that case globals must be
  // loaded from their addressable data slots instead.
  return {
    kind: "global",
    offset,
    register: ctx.functionFrame && register === 5 ? undefined : register,
  };
}

/** Compatibility adapter for existing expression emitters. */
export function writeNameId(id: number, ctx: CompilerContext): number | undefined {
  return ctx.localNames
    ? writeLocalNameRegister(id, ctx)
    : writeGlobalNameRegister(id, ctx);
}

export function readNameId(id: number, ctx: CompilerContext): number | undefined {
  if (id < 0) return undefined;
  if (ctx.localNames) {
    const local = readLocalNameRegister(id, ctx);
    if (local !== undefined) return local;
  }
  return readGlobalNameRegister(id, ctx);
}

/** Resolve a legacy register-backed name argument without allocating a binding. */
export function readNameArg(val: string, ctx: CompilerContext): number | undefined {
  const ctxField_identifiers = ctx.identifiers;
  const id = readIntern(val, ctx);
  if (id === -1 || ctx.localNames) return undefined;
  const index = ctxField_identifiers.indexOf(id);
  if (index < 0 || index >= NAME_VAR_COUNT) return undefined;
  return nameVarRegister(index);
}


export function readNumericConstant(id: number, ctx: CompilerContext): number | undefined {
  const ctxField_constantIds = ctx.constantIds;
  const index = ctxField_constantIds.indexOf(id);
  return index < 0 ? undefined : ctx.constantValues[index];
}
