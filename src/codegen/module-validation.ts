import { identifierTextForId, numericLiteralValue } from "../parser/ast";
import { decodeStringLiteral } from "./module-resolution";
import { SyntaxKind } from "../parser/syntax";
import type { AstTable } from "../parser/ast";
import { AST_FLAG_CONST, AST_FLAG_LET, AST_FLAG_VAR, AST_FLAG_EXPORTED } from "../parser/ast";
import type { CompilerContext } from "./context";
import { addWarning, recordWarning } from "../diagnostic";
import type { LinkedSource } from "./module-resolution";
import { validateUniqueExports } from "./module-symbols";

export function validateLinkedDependencies(dependencies: LinkedSource[], ctx: CompilerContext): boolean {
  ctx.localModuleSpecs.length = 0;
  const sourceIds = new Set<string>();
  const stateNames = new Map<string, { specifier: string; numericValue?: string; exported: boolean }>();
  for (let __dependencyIndex = 0; __dependencyIndex < dependencies.length; __dependencyIndex++) {
    const dependency = dependencies[__dependencyIndex];
    if (!validateUniqueExports(dependency.ast, dependency.specifier, ctx)) return false;
    if (dependency.sourceId !== undefined) {
      if (sourceIds.has(dependency.sourceId)) {
        recordWarning(ctx, `duplicate linked module identity "${dependency.sourceId}"`);
        return false;
      }
      sourceIds.add(dependency.sourceId);
    } else if (ctx.localModuleSpecs.includes(dependency.specifier)) {
      recordWarning(ctx, `duplicate linked module specifier "${dependency.specifier}"`);
      return false;
    }
    ctx.localModuleSpecs.push(dependency.specifier);
    for (let node = dependency.ast.firstChildren[0]; node !== -1; node = dependency.ast.nextSiblings[node]) {
      const kind = dependency.ast.kinds[node];
      if (kind === SyntaxKind.VariableStatement) {
        const flags = dependency.ast.flags[node];
        const isConst = (flags & AST_FLAG_CONST) !== 0;
        if ((flags & (AST_FLAG_LET | AST_FLAG_VAR)) !== 0) {
          recordWarning(ctx, `linked module "${dependency.specifier}" has mutable top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        if (!isConst) {
          recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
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
          recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
        for (let __declarationIndex = 0; __declarationIndex < declarations.length; __declarationIndex++) {
          const declaration = declarations[__declarationIndex];
          const name = dependency.ast.firstChildren[declaration];
          const initializer = name === -1 ? -1 : dependency.ast.nextSiblings[name];
          if (name === -1 || dependency.ast.kinds[name] !== SyntaxKind.Identifier ||
              initializer === -1 || dependency.ast.nextSiblings[initializer] !== -1) {
            recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
            return false;
          }
          const stateName = identifierTextForId(dependency.ast.nameIds[name]) ?? "";
          const numericValue = dependency.ast.kinds[initializer] === SyntaxKind.NumericLiteral
            ? String(numericLiteralValue(dependency.ast, initializer))
            : undefined;
          const exported = (flags & AST_FLAG_EXPORTED) !== 0;
          const previousState = stateNames.get(stateName);
          if (previousState !== undefined) {
            if (!exported && !previousState.exported &&
                numericValue !== undefined && previousState.numericValue === numericValue) continue;
            if (!exported && !previousState.exported &&
                stateName.toUpperCase() === stateName &&
                numericValue !== undefined && previousState.numericValue !== undefined) {
              addWarning(ctx, 
                `linked modules "${previousState.specifier}" and "${dependency.specifier}" declare duplicate constant "${stateName}"; module-scoped constant storage is required`,
              );
            } else {
              addWarning(ctx, 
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
          identifierTextForId(dependency.ast.nameIds[callee]) ?? "";
        if (expression === -1 || dependency.ast.kinds[expression] !== SyntaxKind.CallExpression ||
            callee === -1 || dependency.ast.kinds[callee] !== SyntaxKind.Identifier || calleeName !== "plugin") {
          recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind === SyntaxKind.EnumDeclaration) {
        const name = dependency.ast.firstChildren[node];
        const enumName = name === -1 ? "" :
          identifierTextForId(dependency.ast.nameIds[name]) ?? "";
        if (enumName !== "AstColumn") {
          recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level enum "${enumName}" at byte ${dependency.ast.starts[node]}`);
          return false;
        }
      } else if (kind === SyntaxKind.ClassDeclaration) {
        const name = dependency.ast.firstChildren[node];
        const className = name === -1 ? "" :
          identifierTextForId(dependency.ast.nameIds[name]) ?? "";
        if (className !== "Bytes") {
          recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level class "${className}" at byte ${dependency.ast.starts[node]}`);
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
            specifier = decodeStringLiteral(dependency.ast, child);
          }
        }
        if (namespaceExport) {
          recordWarning(ctx, `linked module "${dependency.specifier}" uses unsupported re-export from "${specifier}"`);
          return false;
        }
      } else if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.ImportDeclaration &&
          kind !== SyntaxKind.ExportAssignment && kind !== SyntaxKind.InterfaceDeclaration &&
          kind !== SyntaxKind.TypeAliasDeclaration) {
        recordWarning(ctx, `linked module "${dependency.specifier}" has unsupported top-level state at byte ${dependency.ast.starts[node]}`);
        return false;
      }
    }
  }
  return true;
}
