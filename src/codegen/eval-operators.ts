import { SyntaxKind } from "../parser/syntax";
import { binOpOf } from "./ops";
import type { BinOp } from "./ops";

export function binOpFromTokenKind(kind: number): BinOp | undefined {
  return binOpOf(kind as never);
}

// Compatibility adapter for the TypeScript-AST frontend. Native source-table
// lowering calls binOpFromTokenKind directly and never renders operators.
export function binOpFromOperator(operator: string): BinOp | undefined {
  switch (operator) {
    case "+": return binOpFromTokenKind(SyntaxKind.PlusToken);
    case "-": return binOpFromTokenKind(SyntaxKind.MinusToken);
    case "*": return binOpFromTokenKind(SyntaxKind.AsteriskToken);
    case "/": return binOpFromTokenKind(SyntaxKind.SlashToken);
    case "%": return binOpFromTokenKind(SyntaxKind.PercentToken);
    case "&": return binOpFromTokenKind(SyntaxKind.AmpersandToken);
    case "|": return binOpFromTokenKind(SyntaxKind.BarToken);
    case "^": return binOpFromTokenKind(SyntaxKind.CaretToken);
    case "<<": return binOpFromTokenKind(SyntaxKind.LessThanLessThanToken);
    case ">>": return binOpFromTokenKind(SyntaxKind.GreaterThanGreaterThanToken);
    case ">>>": return binOpFromTokenKind(SyntaxKind.GreaterThanGreaterThanGreaterThanToken);
    default: return undefined;
  }
}
