import { readInternBytes, readUtf8, writeInternBytes } from "../name";
import type { CompilerContext } from "./context";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";

const utf8Encoder = new TextEncoder();

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

/** Resolve an identifier directly from its AST byte span, without string decoding. */
export function astNameId(table: AstTable, index: number, ctx: CompilerContext): number {
  const start = table.starts[index];
  const length = nodeLength(table, index);
  const existing = readInternBytes(table.source, start, length, ctx);
  return existing !== -1 ? existing : writeInternBytes(table.source, start, length, ctx);
}

/** Insert an identifier into the intern pool directly from its AST byte span. */
export function astInternId(table: AstTable, index: number, ctx: CompilerContext): number {
  return writeInternBytes(table.source, table.starts[index], nodeLength(table, index), ctx);
}

/** Compare an AST byte span to a fixed compiler name without decoding it. */
export function astTextEquals(table: AstTable, index: number, value: string): boolean {
  const start = table.starts[index];
  const length = nodeLength(table, index);

  // Compiler keywords and builtin names are ASCII. Keep their hot path
  // allocation-free; only use UTF-8 encoding for non-ASCII caller strings.
  if (value.length === length) {
    let ascii = true;
    for (let offset = 0; offset < length; offset++) {
      const code = value.charCodeAt(offset);
      if (code > 0x7f) {
        ascii = false;
        break;
      }
      if (table.source.getUint8(start + offset) !== code) return false;
    }
    if (ascii) return true;
  }

  const encoded = utf8Encoder.encode(value);
  if (length !== encoded.length) return false;
  for (let offset = 0; offset < length; offset++)
    if (table.source.getUint8(start + offset) !== encoded[offset]) return false;
  return true;
}
