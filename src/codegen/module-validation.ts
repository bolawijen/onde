import { readUtf8 } from "../name";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_CONST, AST_FLAG_LET, AST_FLAG_VAR, AST_FLAG_EXPORTED, nodeLength } from "../parser/ast";
import type { CompilerContext } from "./context";
import type { LinkedSource } from "./module-resolution";
import { validateUniqueExports } from "./module-symbols";

export function validateLinkedDependencies(dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  ctx.localModuleSpecs.length = 0;
  const sourceIds = new Set<string>();
  const stateNames = new Map<string, { specifier: string; numericValue?: string; exported: boolean }>();
  for (const dependency of dependencies) {
    if (!validateUniqueExports(dependency.ast, dependency.specifier, ctx)) return false;
    if (dependency.sourceId !== undefined) {
      if (sourceIds.has(dependency.sourceId)) {
        ctx.warnings.push(`duplicate linked module identity "${dependency.sourceId}"`);
        return false;
      }
      sourceIds.add(dependency.sourceId);
    } else if (ctx.localModuleSpecs.includes(dependency.specifier)) {
      ctx.warnings.push(`duplicate linked module specifier "${dependency.specifier}"`);
      return false;
    }
    ctx.localModuleSpecs.push(dependency.specifier);
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node]) {
      const kind = dependency.ast.kinds[node];
      if (kind === SyntaxKind.VariableStatement) {
        const declaration = dependency.ast.firstChildren[node];
        const name = declaration === -1 ? -1 : dependency.ast.firstChildren[declaration];
        const initializer = name === -1 ? -1 : dependency.ast.nextSiblings[name];
        // Module state is a single const binding with an initializer. Whether
        // the initializer itself can be lowered is decided by the ordinary
        // variable lowering, which reports its own warning.
        //
        // let/var are rejected: variables live in r12-r15 and every function
        // restores the caller's registers on return, so writes would be lost.
        const flags = dependency.ast.flags[node];
        const isConst = (flags & AST_FLAG_CONST) !== 0;
        if ((flags & (AST_FLAG_LET | AST_FLAG_VAR)) !== 0) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has mutable top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        if (!isConst || declaration === -1 ||
            dependency.ast.nextSiblings[declaration] !== -1 || name === -1 ||
            dependency.ast.kinds[name] !== SyntaxKind.Identifier || initializer === -1) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        // Linked modules share one flat name table, so two bindings with the
        // same name would silently alias each other.
        const stateName = readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
        const numericValue = dependency.ast.kinds[initializer] === SyntaxKind.NumericLiteral
          ? readUtf8(dependency.ast.source, dependency.ast.starts[initializer], nodeLength(dependency.ast, initializer))
          : undefined;
        const exported = (flags & AST_FLAG_EXPORTED) !== 0;
        const previousState = stateNames.get(stateName);
        if (previousState !== undefined) {
          // Equal numeric constants can share one flat binding only when
          // at most one declaration is exported. Two same-named exports remain
          // ambiguous even when their values happen to match.
          if (!(exported && previousState.exported) &&
              numericValue !== undefined && previousState.numericValue === numericValue) continue;
          ctx.warnings.push(
            `linked modules declare top-level state "${stateName}" in both "${previousState.specifier}" and "${dependency.specifier}"`,
          );
          return false;
        }
        stateNames.set(stateName, { specifier: dependency.specifier, numericValue, exported });
      } else if (kind === SyntaxKind.ExportDeclaration) {
        let reexportSpecifier = -1;
        for (let child = dependency.ast.firstChildren[node]; child !== -1; child = dependency.ast.nextSiblings[child]) {
          if (dependency.ast.kinds[child] === SyntaxKind.StringLiteral) {
            reexportSpecifier = child;
            break;
          }
        }
        if (reexportSpecifier !== -1) {
          const specifier = readUtf8(
            dependency.ast.source,
            dependency.ast.starts[reexportSpecifier],
            nodeLength(dependency.ast, reexportSpecifier),
          );
          ctx.warnings.push(`linked module "${dependency.specifier}" uses unsupported re-export from ${specifier}`);
          return false;
        }
      } else if (kind === SyntaxKind.ExpressionStatement) {
        const expression = dependency.ast.firstChildren[node];
        const callee = expression === -1 ? -1 : dependency.ast.firstChildren[expression];
        const calleeName = callee === -1 ? "" :
          readUtf8(dependency.ast.source, dependency.ast.starts[callee], nodeLength(dependency.ast, callee));
        if (expression === -1 || dependency.ast.kinds[expression] !== SyntaxKind.CallExpression ||
            callee === -1 || dependency.ast.kinds[callee] !== SyntaxKind.Identifier || calleeName !== "plugin") {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind === SyntaxKind.EnumDeclaration) {
        const name = dependency.ast.firstChildren[node];
        const enumName = name === -1 ? "" :
          readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
        if (enumName !== "AstColumn") {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level enum "${enumName}" at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind === SyntaxKind.ClassDeclaration) {
        const name = dependency.ast.firstChildren[node];
        const className = name === -1 ? "" :
          readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
        if (className !== "Bytes") {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level class "${className}" at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.ImportDeclaration &&
          kind !== SyntaxKind.ExportDeclaration && kind !== SyntaxKind.ExportAssignment && kind !== SyntaxKind.InterfaceDeclaration &&
          kind !== SyntaxKind.TypeAliasDeclaration) {
        ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
        return false;
      }
    }
  }
  return true;
}
