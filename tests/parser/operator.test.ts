// import { test, expect } from "bun:test";
// import { SyntaxKind } from "../../src/parser/syntax";
// import { parse } from "../../src/parser/parse";
// import { readUtf8 } from "../../src/name";
// import { toBytes } from "../harness";

// describe("operators", () => {
//   test("parses unary minus, plus, and not", () => {
//     const ast = parse(toBytes("const neg = -1244; const pos = +121; const invert = !flag;"));
//     const operators = ast.kinds.flatMap((kind, index) =>
//       kind === SyntaxKind.PrefixUnaryExpression
//         ? [readUtf8(ast.source, ast.operatorStarts[index], ast.operatorLengths[index])]
//         : [],
//     );
//     expect(operators).toEqual(["-", "+", "!"]);
//   });

//   test("parses instanceof and ternary operators", () => {
//     const ast = parse(toBytes("const message = error instanceof Error ? error.message : fallback;"));
//     const conditional = ast.kinds.indexOf(SyntaxKind.ConditionalExpression);
//     const condition = ast.firstChildren[conditional];
//     expect(ast.kinds[condition]).toBe(SyntaxKind.BinaryExpression);
//     expect(readUtf8(ast.source, ast.operatorStarts[condition], ast.operatorLengths[condition])).toBe("instanceof");
//     expect(ast.nextSiblings[ast.nextSiblings[condition]]).not.toBe(-1);
//   });

//   test("preserves logical, comparison, and shift operators", () => {
//     for (const operator of ["??", "||", "<<", ">>", "<", ">", "&&"]) {
//       const ast = parse(toBytes(`left ${operator} right;`));
//       const expression = ast.kinds.indexOf(SyntaxKind.BinaryExpression);
//       expect(expression).toBeGreaterThan(0);
//       expect(readUtf8(ast.source, ast.operatorStarts[expression], ast.operatorLengths[expression])).toBe(operator);
//     }
//   });

//   test("parses increment, decrement, and compound assignment", () => {
//     const ast = parse(toBytes("count++; count--; count += 1; count -= 1;"));
//     const operators = ast.kinds.flatMap((kind, index) =>
//       kind === SyntaxKind.PostfixUnaryExpression || kind === SyntaxKind.BinaryExpression
//         ? [readUtf8(ast.source, ast.operatorStarts[index], ast.operatorLengths[index])]
//         : [],
//     );
//     expect(operators).toEqual(["++", "--", "+=", "-="]);
//   });

//   test("parses optional property access", () => {
//     const ast = parse(toBytes("value?.property;"));
//     const access = ast.kinds.indexOf(SyntaxKind.PropertyAccessExpression);
//     expect(access).toBeGreaterThan(0);
//     expect(readUtf8(ast.source, ast.operatorStarts[access], ast.operatorLengths[access])).toBe("?.");
//     expect(ast.kinds[ast.lastChildren[access]]).toBe(SyntaxKind.Identifier);
//   });
// });
