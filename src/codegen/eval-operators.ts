import { BIN_ADD, BIN_AND, BIN_DIV, BIN_MOD, BIN_MUL, BIN_OR, BIN_POW, BIN_SUB, BIN_XOR } from "./ops";
import type { BinOp } from "./ops";

export function binOpFromOperator(operator: string): BinOp | undefined {
  switch (operator) {
    case "+": return BIN_ADD;
    case "-": return BIN_SUB;
    case "*": return BIN_MUL;
    case "**": return BIN_POW;
    case "/": return BIN_DIV;
    case "%": return BIN_MOD;
    case "&": return BIN_AND;
    case "|": return BIN_OR;
    case "^": return BIN_XOR;
    default: return undefined;
  }
}
