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
  const sourceIds: string[] = [];
  const stateNames: string[] = [];
  const stateSpecifiers: string[] = [];
  const stateNumericValues: number[] = [];
  const stateHasNumeric: boolean[] = [];
  const stateExported: boolean[] = [];

  for (const dependency of dependencies) {
    const ast = dependency.ast;
    if (!validateUniqueExports(ast, dependency.specifier, ctx)) return false;

    if (dependency.sourceId !== undefined) {
      let duplicateSourceId = false;
      for (let index = 0; index < sourceIds.length; index++) {
        if (sourceIds[index] === dependency.sourceId) {
          duplicateSourceId = true;
          break;
        }
      }
      if (duplicateSourceId) {
        recordWarning(ctx, "duplicate linked module identity");
        return false;
      }
      sourceIds[sourceIds.length] = dependency.sourceId;
    } else {
      let duplicateSpecifier = false;
      for (let index = 0; index < ctx.localModuleSpecs.length; index++) {
        if (ctx.localModuleSpecs[index] === dependency.specifier) {
          duplicateSpecifier = true;
          break;
        }
      }
      if (duplicateSpecifier) {
        recordWarning(ctx, "duplicate linked module specifier");
        return false;
      }
    }
    ctx.localModuleSpecs[ctx.localModuleSpecs.length] = dependency.specifier;

    for (let node = ast.firstChildren[0]; node !== -1; node = ast.nextSiblings[node]) {
      const kind = ast.kinds[node];
      if (kind === SyntaxKind.VariableStatement) {
        const flags = ast.flags[node];
        const isConst = (flags & AST_FLAG_CONST) !== 0;
        if ((flags & (AST_FLAG_LET | AST_FLAG_VAR)) !== 0) {
          recordWarning(ctx, "linked module has mutable top-level state");
          return false;
        }
        if (!isConst) {
          recordWarning(ctx, "linked module has unsupported top-level state");
          return false;
        }

        const declarations: number[] = [];
        for (let child = ast.firstChildren[node]; child !== -1; child = ast.nextSiblings[child]) {
          if (ast.kinds[child] === SyntaxKind.VariableDeclaration) {
            declarations[declarations.length] = child;
          } else if (ast.kinds[child] === SyntaxKind.VariableDeclarationList) {
            for (let declaration = ast.firstChildren[child]; declaration !== -1; declaration = ast.nextSiblings[declaration]) {
              if (ast.kinds[declaration] === SyntaxKind.VariableDeclaration)
                declarations[declarations.length] = declaration;
            }
          }
        }
        if (declarations.length === 0) {
          recordWarning(ctx, "linked module has unsupported top-level state");
          return false;
        }

        for (let declarationIndex = 0; declarationIndex < declarations.length; declarationIndex++) {
          const declaration = declarations[declarationIndex];
          const name = ast.firstChildren[declaration];
          const initializer = name === -1 ? -1 : ast.nextSiblings[name];
          if (name === -1 || ast.kinds[name] !== SyntaxKind.Identifier ||
              initializer === -1 || ast.nextSiblings[initializer] !== -1) {
            recordWarning(ctx, "linked module has unsupported top-level state");
            return false;
          }

          const stateName = identifierTextForId(ast.nameIds[name]) ?? "";
          const hasNumeric = ast.kinds[initializer] === SyntaxKind.NumericLiteral;
          const numericValue = hasNumeric ? numericLiteralValue(ast, initializer) : 0;
          const exported = (flags & AST_FLAG_EXPORTED) !== 0;
          let previousState = -1;
          for (let stateIndex = 0; stateIndex < stateNames.length; stateIndex++) {
            if (stateNames[stateIndex] === stateName) {
              previousState = stateIndex;
              break;
            }
          }

          if (previousState !== -1) {
            if (!exported && !stateExported[previousState] &&
                hasNumeric && stateHasNumeric[previousState] &&
                numericValue === stateNumericValues[previousState]) continue;
            addWarning(ctx, "linked modules declare duplicate top-level state");
            return false;
          }

          const nextState = stateNames.length;
          stateNames[nextState] = stateName;
          stateSpecifiers[nextState] = dependency.specifier;
          stateNumericValues[nextState] = numericValue;
          stateHasNumeric[nextState] = hasNumeric;
          stateExported[nextState] = exported;
        }
      } else if (kind === SyntaxKind.ExpressionStatement) {
        const expression = ast.firstChildren[node];
        const callee = expression === -1 ? -1 : ast.firstChildren[expression];
        const calleeName = callee === -1 ? "" :
          identifierTextForId(ast.nameIds[callee]) ?? "";
        if (expression === -1 || ast.kinds[expression] !== SyntaxKind.CallExpression ||
            callee === -1 || ast.kinds[callee] !== SyntaxKind.Identifier || calleeName !== "plugin") {
          recordWarning(ctx, "linked module has unsupported top-level state");
          return false;
        }
      } else if (kind === SyntaxKind.EnumDeclaration) {
        const name = ast.firstChildren[node];
        const enumName = name === -1 ? "" :
          identifierTextForId(ast.nameIds[name]) ?? "";
        if (enumName !== "AstColumn") {
          recordWarning(ctx, "linked module has unsupported top-level enum");
          return false;
        }
      } else if (kind === SyntaxKind.ClassDeclaration) {
        const name = ast.firstChildren[node];
        const className = name === -1 ? "" :
          identifierTextForId(ast.nameIds[name]) ?? "";
        if (className !== "Bytes") {
          recordWarning(ctx, "linked module has unsupported top-level class");
          return false;
        }
      } else if (kind === SyntaxKind.ExportDeclaration) {
        let namespaceExport = false;
        for (let child = ast.firstChildren[node]; child !== -1; child = ast.nextSiblings[child]) {
          if (ast.kinds[child] === SyntaxKind.NamespaceExport) {
            const exportedName = ast.firstChildren[child];
            namespaceExport = exportedName !== -1 &&
              ast.kinds[exportedName] === SyntaxKind.Identifier;
          }
        }
        if (namespaceExport) {
          recordWarning(ctx, "linked module uses unsupported namespace re-export");
          return false;
        }
      } else if (kind !== SyntaxKind.FunctionDeclaration && kind !== SyntaxKind.ImportDeclaration &&
          kind !== SyntaxKind.ExportAssignment && kind !== SyntaxKind.InterfaceDeclaration &&
          kind !== SyntaxKind.TypeAliasDeclaration) {
        recordWarning(ctx, "linked module has unsupported top-level state");
        return false;
      }
    }
  }
  return true;
}
