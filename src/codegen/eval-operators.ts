import { binOpOf } from "./ops";
import type { BinOp } from "./ops";

export function binOpFromTokenKind(kind: number): BinOp | undefined {
  return binOpOf(kind as never);
}
