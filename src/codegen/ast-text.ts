import { readUtf8 } from "../name";
import { nodeLength } from "../parser/ast";
import type { AstTable } from "../parser/ast";

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}
