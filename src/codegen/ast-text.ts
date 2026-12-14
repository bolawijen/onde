import { readUtf8 } from "../name";
import { AstTable, nodeLength } from "../parser/ast";

export function astText(table: AstTable, index: number): string {
  return readUtf8(table.source, table.starts[index], nodeLength(table, index));
}
