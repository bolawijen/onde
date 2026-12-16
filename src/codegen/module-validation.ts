import { readUtf8 } from "../name";
import { decodeStringLiteral } from "./module-resolution";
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
        const flags = dependency.ast.flags[node];
        const isConst = (flags & AST_FLAG_CONST) !== 0;
        if ((flags & (AST_FLAG_LET | AST_FLAG_VAR)) !== 0) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has mutable top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        if (!isConst) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }

        // A TypeScript VariableStatement contains a VariableDeclarationList,
        // which can hold multiple declarations. Validate every binding rather
        // than mistaking the list node for a single declaration.
        const declarations: number[] = [];
        for (let child = dependency.ast.firstChildren[node]; child !== -1; child = dependency.ast.nextSiblings[child]) {
          if (dependency.ast.kinds[child] === SyntaxKind.VariableDeclaration) {
            declarations.push(child);
          } else if (dependency.ast.kinds[child] === SyntaxKind.VariableDeclarationList) {
            for (let declaration = dependency.ast.firstChildren[child]; declaration !== -1; declaration = dependency.ast.nextSiblings[declaration]) {
              if (dependency.ast.kinds[declaration] === SyntaxKind.VariableDeclaration) declarations.push(declaration);
            }
          }
        }
        if (declarations.length === 0) {
          ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        for (const declaration of declarations) {
          const name = dependency.ast.firstChildren[declaration];
          const initializer = name === -1 ? -1 : dependency.ast.nextSiblings[name];
          if (name === -1 || dependency.ast.kinds[name] !== SyntaxKind.Identifier ||
              initializer === -1 || dependency.ast.nextSiblings[initializer] !== -1) {
            ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
            return false;
          }
          const stateName = readUtf8(dependency.ast.source, dependency.ast.starts[name], nodeLength(dependency.ast, name));
          const numericValue = dependency.ast.kinds[initializer] === SyntaxKind.NumericLiteral
            ? readUtf8(dependency.ast.source, dependency.ast.starts[initializer], nodeLength(dependency.ast, initializer))
            : undefined;
          const exported = (flags & AST_FLAG_EXPORTED) !== 0;
          const previousState = stateNames.get(stateName);
          if (previousState !== undefined) {
            if (!exported && !previousState.exported &&
                numericValue !== undefined && previousState.numericValue === numericValue) continue;
            if (!exported && !previousState.exported &&
                stateName.toUpperCase() === stateName &&
                numericValue !== undefined && previousState.numericValue !== undefined) {
              ctx.warnings.push(
                `linked modules "${previousState.specifier}" and "${dependency.specifier}" declare duplicate constant "${stateName}"; module-scoped constant storage is required`,
              );
            } else {
              ctx.warnings.push(
                `linked modules declare top-level state "${stateName}" in both "${previousState.specifier}" and "${dependency.specifier}"`,
              );
            }
            return false;
          }
          stateNames.set(stateName, { specifier: dependency.specifier, numericValue, exported });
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
      } else if (kind === SyntaxKind.ExportDeclaration) {
        let namespaceExport = false;
        let specifier = "";
        for (let child = dependency.ast.firstChildren[node]; child !== -1; child = dependency.ast.nextSiblings[child]) {
          if (dependency.ast.kinds[child] === SyntaxKind.NamespaceExport) {
            const exportedName = dependency.ast.firstChildren[child];
            namespaceExport = exportedName !== -1 &&
              dependency.ast.kinds[exportedName] === SyntaxKind.Identifier;
          } else if (dependency.ast.kinds[child] === SyntaxKind.StringLiteral) {
            specifier = decodeStringLiteral(readUtf8(
              dependency.ast.source, dependency.ast.starts[child], nodeLength(dependency.ast, child),
            ));
          }
        }
        if (namespaceExport) {
          ctx.warnings.push(`linked module "${dependency.specifier}" uses unsupported re-export from "${specifier}"`);
          return false;
        }
      } else if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.ImportDeclaration &&
          kind !== SyntaxKind.ExportAssignment && kind !== SyntaxKind.InterfaceDeclaration &&
          kind !== SyntaxKind.TypeAliasDeclaration) {
        ctx.warnings.push(`linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
        return false;
      }
    }
  }
  return true;
}
