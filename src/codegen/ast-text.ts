import { readInternBytes, readUtf8, writeInternBytes } from "../name";
import type { CompilerContext } from "./context";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";

const utf8Encoder = new TextEncoder();

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

/** Resolve an identifier directly from its AST byte span, without string decoding. */
export function astNameId(table: AstTable, index: number, ctx: CompilerContext): number {
  return readInternBytes(table.source, table.starts[index], nodeLength(table, index), ctx);
}

/** Insert an identifier into the intern pool directly from its AST byte span. */
export function astInternId(table: AstTable, index: number, ctx: CompilerContext): number {
  return writeInternBytes(table.source, table.starts[index], nodeLength(table, index), ctx);
}

const internedTables = new WeakMap<CompilerContext, WeakSet<AstTable>>();

/** Intern every identifier once per source table and compiler context. */
export function internAstNames(table: AstTable, ctx: CompilerContext): void {
  let sources = internedTables.get(ctx);
  if (!sources) {
    sources = new WeakSet<AstTable>();
    internedTables.set(ctx, sources);
  }
  if (sources.has(table)) return;
  for (let index = 0; index < table.kinds.length; index++)
    if (table.kinds[index] === SyntaxKind.Identifier) astInternId(table, index, ctx);
  sources.add(table);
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
