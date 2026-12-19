import type * as ts from "typescript";
import { SyntaxKind, syntaxKindName, syntaxKindNames } from "../node_modules/parser/syntax";
import { identifierText } from "../node_modules/parser/identifier";
import type { CompilerContext } from "../node_modules/codegen/context";
import { readIntern, writeIntern } from "./name";
import { isModule } from "./plugin";
import { cmp, jccFalse, jmp, patchJump } from "../node_modules/codegen/control-flow";
import { collectFunctions, functionBlobs, inFunction, recordReturn } from "../node_modules/codegen/functions";
import { resetTables } from "../node_modules/codegen/tables";
import {
  R_RAX, declareVariables, assignment, expr, step,
  evalCall, resolveCondition,
} from "../node_modules/codegen/eval";
import { bindIteration, loopVarName, resolveKeys, resolveValues } from "../node_modules/codegen/iteration";
import { sourceCall } from "../node_modules/codegen/calls";
import { emitSwitch } from "../node_modules/codegen/switch";
import { notLowered, warnUnsupported } from "./diagnostic";
import { nodeLength } from "../node_modules/ast";
import type { AstTable } from "../node_modules/ast";

type UpstreamNode = ts.Node & { kinds?: number[] };

function sourceImport(index: number, table: AstTable): { spec: string; names: string[] } {
  let spec = "";
  const names: string[] = [];
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child]) {
    let text = "";
    for (let i = table.starts[child]; i < table.starts[child] + nodeLength(table, child); i++)
      text += String.fromCharCode(table.source.getUint8(i));
    if (table.kinds[child] === SyntaxKind.StringLiteral) spec = text.slice(1, -1);
    else if (table.kinds[child] === SyntaxKind.ImportSpecifier) {
      const alias = text.indexOf(" as ");
      names.push((alias < 0 ? text : text.slice(alias + 4)).trim());
    }
  }
  return { spec, names };
}

export default function (ctx: CompilerContext): { walk: (sf: ts.SourceFile | AstTable) => void } {
  // Intern only the members of the enabled extensions, so an extension that is
  // not enabled contributes no names (and no data bytes) to the output.
  for (const m of ctx.modules) {
    for (const [name, fn] of Object.entries(m.members)) {
      const id = writeIntern(name, ctx);
      ctx.builtins[id] = fn;
    }
  }
  return {
    walk: (sf) => {
      const kinds = (sf as AstTable).kinds;
      if (kinds) {
        resetTables(ctx);
        if (kinds.length) walk(0, sf, ctx);
      } else {
        const upstream = sf as UpstreamNode;
        upstream.kinds = [upstream.kind];
        walk(0, sf, ctx);
      }
    },
  };
}

function walkStatement(index, stmt: ts.Statement, ctx: CompilerContext): void {
  if (stmt.kind === SyntaxKind.Block)
    for (const s of (stmt as ts.Block).statements) walk(index, s, ctx);
  else
    walk(index, stmt, ctx);
}

function visitTableChildren(index: number, table: AstTable, ctx: CompilerContext): void {
  for (let child = table.firstChildren[index]; child !== -1; child = table.nextSiblings[child])
    if (table.kinds[child] !== SyntaxKind.FunctionDeclaration) walk(child, table, ctx);
}

function visitNodeChildren(index: number, nodes: readonly ts.Node[], ctx: CompilerContext): void {
  for (const stmt of nodes) {
    const indexedStmt = stmt as UpstreamNode;
    indexedStmt.kinds ??= [indexedStmt.kind];
    indexedStmt.kinds[index] ??= indexedStmt.kind;
    if (indexedStmt.kinds[index] !== SyntaxKind.FunctionDeclaration) walk(index, stmt, ctx);
  }
}

function beginLoop(ctx: CompilerContext): void {
  beginBreakScope(ctx);
  ctx.loopContinueStarts.push(ctx.loopContinueJumps.length);
}

function beginBreakScope(ctx: CompilerContext): void {
  ctx.loopBreakStarts.push(ctx.loopBreakJumps.length);
}

function endBreakScope(target: number, ctx: CompilerContext): void {
  const start = ctx.loopBreakStarts.pop()!;
  for (let i = start; i < ctx.loopBreakJumps.length; i++)
    patchJump(ctx.loopBreakJumps[i], target, ctx);
  ctx.loopBreakJumps.length = start;
}

function patchContinues(start: number, target: number, ctx: CompilerContext): void {
  for (let i = start; i < ctx.loopContinueJumps.length; i++)
    patchJump(ctx.loopContinueJumps[i], target, ctx);
  ctx.loopContinueJumps.length = start;
}

function endLoop(target: number, ctx: CompilerContext): void {
  endBreakScope(target, ctx);
  const continueStart = ctx.loopContinueStarts.pop()!;
  ctx.loopContinueJumps.length = continueStart;
}

function parent(node, index) {
  const table = node as AstTable;
  if (table.source) {
    for (let child = table.firstChildren[0]; child !== -1; child = table.nextSiblings[child])
      if (child === index) return SyntaxKind.SourceFile;
    return -1;
  }
  return (node as ts.Node).parent.kind
}

function walk(index: number, node: ts.Node | AstTable, ctx: CompilerContext): void {
  const indexedNode = node as UpstreamNode;
  indexedNode.kinds ??= [indexedNode.kind];
  indexedNode.kinds[index] ??= indexedNode.kind;

  switch (indexedNode.kinds[index]) {
    case SyntaxKind.SourceFile: {
      const sf = node as ts.SourceFile & AstTable;
      if (sf.fileName === "onde.ts") ctx.deferPluginErrors = true;
      resetTables(ctx);

      collectFunctions(sf, ctx);
      if (sf.source) visitTableChildren(index, sf, ctx);
      else visitNodeChildren(index, sf.statements, ctx);

      functionBlobs(index, sf, walkStatement, ctx);
      return;
    }

    // Top-level functions are emitted as blobs from the SourceFile case.
    case SyntaxKind.FunctionDeclaration:
      if (parent(node, index) !== SyntaxKind.SourceFile)
        warnUnsupported(node, "nested function declarations are not supported", ctx);
      return;

    case SyntaxKind.Block:
      const table = node as AstTable;
      if (table.source) visitTableChildren(index, table, ctx);
      else visitNodeChildren(index, (node as ts.Block).statements, ctx);
      return;

    case SyntaxKind.ReturnStatement: {
      const rs = node as ts.ReturnStatement;
      if (!inFunction(ctx)) {
        warnUnsupported(node, "return outside a function is not supported", ctx);
        return;
      }
      if (rs.expression && !expr(R_RAX, rs.expression, ctx)) return;
      recordReturn(jmp(ctx), ctx);
      return;
    }

    case SyntaxKind.ImportDeclaration: {
      const imp = node as ts.ImportDeclaration;
      const table = node as AstTable;
      const isSourceTable = table.source !== undefined;
      const source = isSourceTable ? sourceImport(index, table) : undefined;
      // Type-only imports disappear before runtime and must not require a
      // plugin module or become dependencies of the emitted program.
      if (imp.importClause?.isTypeOnly) return;
      const spec = source?.spec;
      if (spec === undefined) {
        warnUnsupported(node, "TypeScript AST import specifiers are not supported by the native compiler", ctx);
        return;
      }

      const specModule = isModule(spec, ctx)
      if (!specModule) {
        if (isSourceTable) ctx.warnings.push(`source selfhost cannot lower import from \"${spec}\"`);
        else warnUnsupported(node, `import from unsupported module \"${spec}\" is ignored`, ctx);
        return;
      }

      const bindings = (imp.importClause?.namedBindings as ts.NamedImports)?.elements;
      if (!bindings && imp.importClause && !imp.importClause.name)
        warnUnsupported(node, "only named plugin imports are supported", ctx);
      if (source) {
        for (const name of source.names) ctx.imports.push(readIntern(name, ctx));
      } else if (bindings) {
        for (const elem of bindings) {
          const namedImport = identifierText(elem.name)
          ctx.imports.push(readIntern(namedImport, ctx))
        }
      }
      return;
    }

    // const x = 42 or const x = fn(...) or const y = x or const s = "a" + "b"
    case SyntaxKind.VariableStatement: {
      const table = node as AstTable;
      if (table.source) declareVariables(table, ctx, index);
      else declareVariables((node as ts.VariableStatement).declarationList, ctx);
      return;
    }

    case SyntaxKind.ForStatement: {
      const table = node as AstTable;
      const source = !!table.source;
      const fs = source ? undefined : node as ts.ForStatement;
      let init = -1, conditionIndex = -1, increment = -1, body = -1;
      if (source) {
        let child = table.firstChildren[index];
        if (child !== -1 && (table.kinds[child] === SyntaxKind.VariableStatement || table.kinds[child] === SyntaxKind.ExpressionStatement)) {
          init = child;
          child = table.nextSiblings[child];
        }
        conditionIndex = child;
        increment = child === -1 ? -1 : table.nextSiblings[child];
        body = increment === -1 ? -1 : table.nextSiblings[increment];
      }

      // ─── init
      if (source) {
        if (init !== -1) {
          if (table.kinds[init] === SyntaxKind.VariableStatement) walk(init, table, ctx);
          else step(table, ctx, table.firstChildren[init]);
        }
      } else if (fs!.initializer) {
        if (fs!.initializer.kind === SyntaxKind.VariableDeclarationList)
          declareVariables(fs!.initializer as ts.VariableDeclarationList, ctx);
        else
          step(fs!.initializer as ts.Expression, ctx);
      }

      // ─── condition check
      const head = ctx.instructs.length;
      let exit = -1;
      const condition = source ? conditionIndex !== -1 : !!fs!.condition;
      if (condition) {
        const cond = source ? resolveCondition(table, ctx, conditionIndex) : resolveCondition(fs!.condition!, ctx);
        if (!cond) {
          if (source) ctx.warnings.push(`source for-loop condition at byte ${table.starts[conditionIndex]} is not lowered`);
          else warnUnsupported(fs!.condition!, "for-loop condition is not supported; loop omitted", ctx);
          return;
        }
        cmp(cond.left, cond.right, ctx);
        exit = jccFalse(cond.jcc, ctx);
      }

      // ─── body + increment
      beginLoop(ctx);
      if (source) { if (body !== -1) walk(body, table, ctx); }
      else walkStatement(index, fs!.statement, ctx);
      const hasIncrement = source ? increment !== -1 : !!fs!.incrementor;
      const continueTarget = hasIncrement ? ctx.instructs.length : head;
      patchContinues(ctx.loopContinueStarts[ctx.loopContinueStarts.length - 1], continueTarget, ctx);
      if (source) { if (increment !== -1) step(table, ctx, increment); }
      else if (fs!.incrementor) step(fs!.incrementor, ctx);

      // ─── back-edge
      const back = jmp(ctx);
      patchJump(back, head, ctx);
      if (exit !== -1) patchJump(exit, ctx.instructs.length, ctx);
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    // for (x of [..]) / for (x of "abc") — unrolled at compile time
    case SyntaxKind.ForOfStatement: {
      const fo = node as ts.ForOfStatement;
      const name = loopVarName(fo.initializer);
      const values = name !== undefined ? resolveValues(fo.expression, ctx) : undefined;
      if (name === undefined || !values) {
        warnUnsupported(node, "for-of initializer or iterable is not supported", ctx);
        return;
      }
      beginLoop(ctx);
      for (const v of values) {
        bindIteration(name, v, ctx);
        const continueStart = ctx.loopContinueJumps.length;
        walkStatement(index, fo.statement, ctx);
        patchContinues(continueStart, ctx.instructs.length, ctx);
      }
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    // for (x in {..}) / for (x in [..]) — keys unrolled at compile time
    case SyntaxKind.ForInStatement: {
      const fi = node as ts.ForInStatement;
      const name = loopVarName(fi.initializer);
      const keys = name !== undefined ? resolveKeys(fi.expression) : undefined;
      if (name === undefined || !keys) {
        warnUnsupported(node, "for-in initializer or iterable is not supported", ctx);
        return;
      }
      beginLoop(ctx);
      for (const k of keys) {
        bindIteration(name, { str: k }, ctx);
        const continueStart = ctx.loopContinueJumps.length;
        walkStatement(index, fi.statement, ctx);
        patchContinues(continueStart, ctx.instructs.length, ctx);
      }
      endLoop(ctx.instructs.length, ctx);
      return;
    }

    case SyntaxKind.BreakStatement:
      if (ctx.loopBreakStarts.length)
        ctx.loopBreakJumps.push(jmp(ctx));
      else warnUnsupported(node, "break outside a loop or switch is ignored", ctx);
      return;

    case SyntaxKind.ContinueStatement:
      if (ctx.loopContinueStarts.length)
        ctx.loopContinueJumps.push(jmp(ctx));
      else warnUnsupported(node, "continue outside a loop is ignored", ctx);
      return;

    case SyntaxKind.IfStatement: {
      const is = node as ts.IfStatement;
      const table = node as AstTable;
      if (table.source) {
        const conditionIndex = table.firstChildren[index];
        const cond = resolveCondition(table, ctx, conditionIndex);
        if (!cond) {
          // ctx.warnings.push(`source IfStatement condition at byte ${table.starts[conditionIndex]} is not lowered`);
          ctx.warnings.push(notLowered(table, index, {
            what: `IfStatement condition at byte ${table.starts[conditionIndex]}`,
            kindNames: syntaxKindNames,
          }).message)
          return;
        }
        cmp(cond.left, cond.right, ctx);
        const skip = jccFalse(cond.jcc, ctx);
        const body = table.nextSiblings[conditionIndex];
        const otherwise = body === -1 ? -1 : table.nextSiblings[body];
        if (body !== -1) walk(body, table, ctx);
        if (otherwise !== -1) {
          const done = jmp(ctx);
          patchJump(skip, ctx.instructs.length, ctx);
          walk(otherwise, table, ctx);
          patchJump(done, ctx.instructs.length, ctx);
        } else {
          patchJump(skip, ctx.instructs.length, ctx);
        }
        return;
      }

      const cond = resolveCondition(is.expression, ctx);
      if (!cond) {
        warnUnsupported(is.expression, "IfStatement condition is not supported; branch omitted", ctx);
        return;
      }

      // cmp <left>, <right>; j<not> end/else
      cmp(cond.left, cond.right, ctx);
      const skip = jccFalse(cond.jcc, ctx);

      walkStatement(index, is.thenStatement, ctx);

      if (is.elseStatement) {
        const done = jmp(ctx);
        patchJump(skip, ctx.instructs.length, ctx);
        walkStatement(index, is.elseStatement, ctx);
        patchJump(done, ctx.instructs.length, ctx);
      } else {
        patchJump(skip, ctx.instructs.length, ctx);
      }
      return;
    }

    case SyntaxKind.SwitchStatement:
      switch(node as ts.SwitchStatement, (child, childCtx) => walk(index, child, childCtx), ctx);
      return;

    case SyntaxKind.ExpressionStatement: {
      const table = node as AstTable;
      if (table.source) {
        const expression = table.firstChildren[index];
        if (table.kinds[expression] === SyntaxKind.CallExpression) {
          if (!sourceCall(R_RAX, table, expression, ctx, true))
            ctx.warnings.push(`source call at byte ${table.starts[expression]} is not lowered`);
        }
        else if (table.kinds[expression] === SyntaxKind.BinaryExpression && !assignment(table, ctx, expression))
          ctx.warnings.push(`source assignment at byte ${table.starts[expression]} is not lowered`);
        else if (table.kinds[expression] !== SyntaxKind.BinaryExpression)
          ctx.warnings.push(`source ExpressionStatement at byte ${table.starts[index]} is not lowered`);
        return;
      }
      const es = node as ts.ExpressionStatement;
      if (es.expression.kind === SyntaxKind.CallExpression) {
        evalCall(es.expression as ts.CallExpression, ctx);
      } else if (es.expression.kind === SyntaxKind.BinaryExpression) {
        if (!assignment(es.expression as ts.BinaryExpression, ctx))
          warnUnsupported(es.expression, "assignment form is not supported", ctx);
      } else warnUnsupported(es.expression, "expression statement is not supported", ctx);
      return;
    }

    case SyntaxKind.EmptyStatement:
    case SyntaxKind.InterfaceDeclaration:
    case SyntaxKind.TypeAliasDeclaration:
    case SyntaxKind.TypeLiteral:
    case SyntaxKind.ImportDeclaration:
      return;

    default:
      if ((node as AstTable).source)
        ctx.warnings.push(`source ${syntaxKindName(indexedNode.kinds[index])} at byte ${(node as AstTable).starts[index]} is not lowered`);
      else
        warnUnsupported(node, "statement or declaration is not implemented and was ignored", ctx);
      return;
  }
}
