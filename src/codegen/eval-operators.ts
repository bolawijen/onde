import {
  BIN_ADD, BIN_AND, BIN_DIV, BIN_MOD, BIN_MUL, BIN_OR, BIN_SUB, BIN_XOR,
  BIN_SHL, BIN_SHR, BIN_USHR,
} from "./ops";
import type { BinOp } from "./ops";

export function binOpFromOperator(operator: string): BinOp | undefined {
  switch (operator) {
    case "+": return BIN_ADD;
    case "-": return BIN_SUB;
    case "*": return BIN_MUL;
    case "/": return BIN_DIV;
    case "%": return BIN_MOD;
    case "&": return BIN_AND;
    case "|": return BIN_OR;
    case "^": return BIN_XOR;
    case "<<": return BIN_SHL;
    case ">>": return BIN_SHR;
    case ">>>": return BIN_USHR;
    default: return undefined;
  }
}
