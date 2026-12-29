import * as ts from "typescript";
import {
  createContext,
  configureBuildContext,
} from "../node_modules/codegen/context";
import type { CompilerContext } from "../node_modules/codegen/context";
import { declareVariables } from "../node_modules/codegen/eval";
import { visitExpressionStatement } from "../node_modules/codegen/expression";
import { resolveCondition } from "../node_modules/codegen/conditions";
import { switchStatement } from "../node_modules/codegen/switch";
import { cmp, jccFalse, jmp, patchJump } from "../node_modules/codegen/control-flow";
import { exitProcess } from "../node_modules/codegen/syscall";
import { writeOndeElfImage } from "../node_modules/compiler/build-internals";

type DirectWalk = (node: ts.Node, ctx: CompilerContext) => boolean;

// Stage0 owns this bridge: its TypeScript SourceFile nodes go straight to
// codegen's TypeScript-aware entry helpers. The adapter never builds a node
// table or changes the selfhost compiler.
export function compileStage0Ast(source: ts.SourceFile, outputPath: string): boolean {
  const ctx = createContext();
  configureBuildContext(ctx);
  const walk: DirectWalk = (node, context) => walkNode(node, context, walk);
  for (const statement of source.statements) {
    if (!walk(statement, ctx)) return false;
  }
  if (ctx.warnings.size > 0 || ctx.pluginErrors.length > 0) return false;
  exitProcess(ctx, 0);
  writeOndeElfImage(ctx, outputPath);
  return true;
}

function walkNode(node: ts.Node, ctx: CompilerContext, walk: DirectWalk): boolean {
  switch (node.kind) {
    case ts.SyntaxKind.EmptyStatement:
      return true;
    case ts.SyntaxKind.Block:
      for (const statement of (node as ts.Block).statements)
        if (!walk(statement, ctx)) return false;
      return true;
    case ts.SyntaxKind.VariableStatement:
      declareVariables((node as ts.VariableStatement).declarationList, ctx);
      return ctx.warnings.size === 0;
    case ts.SyntaxKind.ExpressionStatement:
      return visitExpressionStatement(-1, (node as ts.ExpressionStatement).expression, ctx) &&
        ctx.warnings.size === 0;
    case ts.SyntaxKind.IfStatement: {
      const statement = node as ts.IfStatement;
      const condition = resolveCondition(statement.expression, ctx);
      if (!condition) return false;
      cmp(condition.left, condition.right, ctx);
      const skip = jccFalse(condition.jcc, ctx);
      if (!walk(statement.thenStatement, ctx)) return false;
      if (!statement.elseStatement) {
        patchJump(skip, ctx.instructs.length, ctx);
        return true;
      }
      const done = jmp(ctx);
      patchJump(skip, ctx.instructs.length, ctx);
      if (!walk(statement.elseStatement, ctx)) return false;
      patchJump(done, ctx.instructs.length, ctx);
      return true;
    }
    case ts.SyntaxKind.SwitchStatement:
      try {
        switchStatement(node as ts.SwitchStatement, -1, (_index, child, context) => {
          if (!walk(child, context)) throw new UnsupportedStage0Node(child.kind);
        }, ctx);
      } catch (error) {
        if (error instanceof UnsupportedStage0Node) return false;
        throw error;
      }
      return ctx.warnings.size === 0;
    default:
      return false;
  }
}

class UnsupportedStage0Node extends Error {
  constructor(kind: ts.SyntaxKind) {
    super(`Stage0 direct codegen does not support ${ts.SyntaxKind[kind]}`);
  }
}
