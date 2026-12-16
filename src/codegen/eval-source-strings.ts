import * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import type { CompilerContext } from "./context";
import { astText } from "./ast-text";
import { evalString } from "./tables";

// Evaluate a source-table expression with TypeScript's literal/template text
// decoding, reusing the compiler's existing compile-time string bindings.
export function evalSourceString(
  table: AstTable, index: number, ctx: CompilerContext,
): string | undefined {
  const source = astText(table, index);
  const parsed = ts.createSourceFile(
    "onde-source-string.ts",
    `const __onde_source_string = (${source});`,
    ts.ScriptTarget.Latest,
    true,
  );
  const statement = parsed.statements[0];
  if (!statement || !ts.isVariableStatement(statement)) return undefined;
  const initializer = statement.declarationList.declarations[0]?.initializer;
  if (!initializer) return undefined;
  return evalString(initializer, ctx) ?? undefined;
}
