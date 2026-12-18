export { astLiteralText, astLiteralIsValid } from "../parser/ast";
import { readIntern, readUtf8, writeIntern } from "../name";
import type { CompilerContext } from "./context";
import { internIdentifierText, identifierTextForId, nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";

const utf8Encoder = new TextEncoder();

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

const contextNameIds = new WeakMap<CompilerContext, Map<number, number>>();

function nameIdsFor(ctx: CompilerContext): Map<number, number> {
  let ids = contextNameIds.get(ctx);
  if (!ids) {
    ids = new Map<number, number>();
    contextNameIds.set(ctx, ids);
  }
  return ids;
}

/** Resolve an identifier through its parser-assigned symbol ID. */
export function astNameId(table: AstTable, index: number, ctx: CompilerContext): number {
  const symbol = table.nameIds[index];
  if (symbol < 0) return -1;
  const ids = nameIdsFor(ctx);
  const cached = ids.get(symbol);
  if (cached !== undefined) return cached;
  const text = identifierTextForId(symbol);
  if (text === undefined) return -1;
  const id = readIntern(text, ctx);
  ids.set(symbol, id);
  return id;
}

/** Insert an identifier selected by its parser-assigned symbol ID. */
export function astInternId(table: AstTable, index: number, ctx: CompilerContext): number {
  const symbol = table.nameIds[index];
  if (symbol < 0) return -1;
  const ids = nameIdsFor(ctx);
  const cached = ids.get(symbol);
  if (cached !== undefined && cached >= 0) return cached;
  const text = identifierTextForId(symbol);
  if (text === undefined) return -1;
  const id = writeIntern(text, ctx);
  ids.set(symbol, id);
  return id;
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
  if (table.kinds[index] === SyntaxKind.Identifier)
    return table.nameIds[index] === internIdentifierText(value);

  const start = table.starts[index];
  const length = nodeLength(table, index);
  const encoded = utf8Encoder.encode(value);
  if (length !== encoded.length) return false;
  for (let offset = 0; offset < length; offset++)
    if (table.source.getUint8(start + offset) !== encoded[offset]) return false;
  return true;
}
