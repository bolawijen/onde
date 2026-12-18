import { Bytes } from "../bytes";
import type { AstTable } from "./ast";
import { parse } from "./parse";

/** Parse source text exclusively with Onde's native lexer and parser. */
export function parseSourceText(source: string): AstTable {
  const bytes = new Bytes(source.length);
  bytes.writeUtf8(source);
  return parse(bytes);
}
