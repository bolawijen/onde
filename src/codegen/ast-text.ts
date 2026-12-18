export { astLiteralText, astLiteralIsValid } from "../parser/ast";
import { readIntern, readUtf8, writeIntern } from "../name";
import type { CompilerContext } from "./context";
import { internIdentifierText, identifierTextForId, nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";
import { SyntaxKind } from "../parser/syntax";

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}

function nameIdsFor(ctx: CompilerContext): number[] {
  if (ctx.astNameIds !== undefined) return ctx.astNameIds;
  const ids: number[] = [];
  ctx.astNameIds = ids;
  return ids;
}

/** Resolve an identifier through its parser-assigned symbol ID. */
export function astNameId(table: AstTable, index: number, ctx: CompilerContext): number {
  const symbol = table.nameIds[index];
  if (symbol < 0) return -1;
  const cached = nameIdsFor(ctx)[symbol];
  if (cached !== undefined) return cached;
  const text = identifierTextForId(symbol);
  if (text === undefined) return -1;
  const id = readIntern(text, ctx);
  nameIdsFor(ctx)[symbol] = id;
  return id;
}

/** Insert an identifier selected by its parser-assigned symbol ID. */
export function astInternId(table: AstTable, index: number, ctx: CompilerContext): number {
  const symbol = table.nameIds[index];
  if (symbol < 0) return -1;
  const cached = nameIdsFor(ctx)[symbol];
  if (cached !== undefined && cached >= 0) return cached;
  const text = identifierTextForId(symbol);
  if (text === undefined) return -1;
  const id = writeIntern(text, ctx);
  nameIdsFor(ctx)[symbol] = id;
  return id;
}

/** Intern every identifier in a source table into this compiler context. */
export function internAstNames(table: AstTable, ctx: CompilerContext): void {
  for (let index = 0; index < table.kinds.length; index++)
    if (table.kinds[index] === SyntaxKind.Identifier) astInternId(table, index, ctx);
}

/** Compare an AST byte span to a fixed compiler name without decoding it. */
export function astTextEquals(table: AstTable, index: number, value: string): boolean {
  if (table.kinds[index] === SyntaxKind.Identifier)
    return table.nameIds[index] === internIdentifierText(value);

  return readUtf8(table.source, table.starts[index], nodeLength(table, index)) === value;
}
