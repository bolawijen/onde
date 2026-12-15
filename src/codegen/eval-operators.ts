import { BIN_ADD, BIN_DIV, BIN_MOD, BIN_MUL, BIN_SUB } from "./ops";
import type { BinOp } from "./ops";

export function binOpFromOperator(operator: string): BinOp | undefined {
  switch (operator) {
    case "+": return BIN_ADD;
    case "-": return BIN_SUB;
    case "*": return BIN_MUL;
    case "/": return BIN_DIV;
    case "%": return BIN_MOD;
    default: return undefined;
  }
}
