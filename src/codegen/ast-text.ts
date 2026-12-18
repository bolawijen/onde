import { readUtf8, writeInternBytes } from "../name";
import type { CompilerContext } from "./context";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

/** Resolve an identifier directly from its AST byte span, without string decoding. */
export function astNameId(table: AstTable, index: number, ctx: CompilerContext): number {
  return writeInternBytes(table.source, table.starts[index], nodeLength(table, index), ctx);
}

/** Compare an AST byte span to a fixed compiler name without decoding it. */
export function astTextEquals(table: AstTable, index: number, value: string): boolean {
  const start = table.starts[index];
  const length = nodeLength(table, index);
  if (length !== new TextEncoder().encode(value).length) return false;
  const encoded = new TextEncoder().encode(value);
  for (let offset = 0; offset < length; offset++)
    if (table.source.getUint8(start + offset) !== encoded[offset]) return false;
  return true;
}
