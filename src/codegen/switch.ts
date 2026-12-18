import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import { addImm, cmp, jccFalse, jmp, load, patchJump, store, subImm } from "./control-flow";
import { expr } from "./eval";


type Walk = (index: number, node: ts.Node, ctx: CompilerContext) => void;

// R10 contains the switch selector. Expression lowering is free to use R10
// as scratch (including nested arithmetic and calls), so spill it in an
// aligned stack slot while computing each case value in R11.
function comparePreservingSwitchSelector(
  evaluate: () => boolean,
  ctx: CompilerContext,
): boolean {
  const checkpoint = ctx.instructs.length;
  subImm(4, 16, ctx);
  store(4, 0, 10, ctx);
  if (!evaluate()) {
    ctx.instructs.length = checkpoint;
    return false;
  }
  load(10, 4, 0, ctx);
  addImm(4, 16, ctx);
  cmp({ reg: 10 }, { reg: 11 }, ctx);
  return true;
}

function isDefaultClause(clause: ts.CaseOrDefaultClause): clause is ts.DefaultClause {
  return clause.kind === SyntaxKind.DefaultClause;
}

function clearTypeScriptSwitch(ctx: CompilerContext): void {
  ctx.switchDispatchJumps.length = ctx.switchDispatchStarts.pop()!;
  ctx.switchClauseStarts.length = ctx.switchClauseStartStarts.pop()!;
  ctx.switchDefaultIndexes.pop();
  ctx.switchCurrentClauses.pop();
}

function emitTypeScriptSwitchDispatch(sw: ts.SwitchStatement, ctx: CompilerContext): boolean {
  ctx.switchDispatchStarts.push(ctx.switchDispatchJumps.length);
  ctx.switchClauseStartStarts.push(ctx.switchClauseStarts.length);
  ctx.switchDefaultIndexes.push(-1);
  ctx.switchCurrentClauses.push(ctx.switchDispatchJumps.length);
  for (let i = 0; i < sw.caseBlock.clauses.length; i++) {
    if (isDefaultClause(sw.caseBlock.clauses[i])) {
      ctx.switchDefaultIndexes[ctx.switchDefaultIndexes.length - 1] = i;
      continue;
    }
    if (!comparePreservingSwitchSelector(
      () => expr(11, sw.caseBlock.clauses[i].expression, ctx), ctx,
    )) return false;
    const next = jccFalse(0x85, ctx);
    ctx.switchDispatchJumps.push(jmp(ctx));
    patchJump(next, ctx.instructs.length, ctx);
  }
  ctx.switchDispatchJumps.push(jmp(ctx));
  return true;
}

function emitTypeScriptSwitchBodies(sw: ts.SwitchStatement, sourceIndex: number, walk: Walk, ctx: CompilerContext): void {
  ctx.loopBreakStarts.push(ctx.loopBreakJumps.length);
  for (let i = 0; i < sw.caseBlock.clauses.length; i++) {
    ctx.switchClauseStarts.push(ctx.instructs.length);
    for (const stmt of sw.caseBlock.clauses[i].statements) walk(sourceIndex, stmt, ctx);
  }
  const end = ctx.instructs.length;
  for (let i = ctx.loopBreakStarts[ctx.loopBreakStarts.length - 1]; i < ctx.loopBreakJumps.length; i++)
    patchJump(ctx.loopBreakJumps[i], end, ctx);
  ctx.loopBreakJumps.length = ctx.loopBreakStarts.pop()!;

  for (let i = 0; i < sw.caseBlock.clauses.length; i++) {
    if (isDefaultClause(sw.caseBlock.clauses[i])) continue;
    patchJump(
      ctx.switchDispatchJumps[ctx.switchCurrentClauses.length - 1 >= 0
        ? ctx.switchCurrentClauses[ctx.switchCurrentClauses.length - 1] : 0],
      ctx.switchClauseStarts[ctx.switchClauseStartStarts[ctx.switchClauseStartStarts.length - 1] + i],
      ctx,
    );
    ctx.switchCurrentClauses[ctx.switchCurrentClauses.length - 1]++;
  }
  patchJump(
    ctx.switchDispatchJumps[ctx.switchCurrentClauses[ctx.switchCurrentClauses.length - 1]],
    ctx.switchDefaultIndexes[ctx.switchDefaultIndexes.length - 1] === -1
      ? end
      : ctx.switchClauseStarts[ctx.switchClauseStartStarts[ctx.switchClauseStartStarts.length - 1] +
        ctx.switchDefaultIndexes[ctx.switchDefaultIndexes.length - 1]],
    ctx,
  );
  ctx.switchDispatchJumps.length = ctx.switchDispatchStarts.pop()!;
  ctx.switchCurrentClauses.pop();
  ctx.switchClauseStarts.length = ctx.switchClauseStartStarts.pop()!;
  ctx.switchDefaultIndexes.pop();
}

// Emit numeric/identifier switches with sequential clause bodies for fallthrough.
export function switchStatement(sw: ts.SwitchStatement, sourceIndex: number, walk: Walk, ctx: CompilerContext): void {
  if (!expr(10, sw.expression, ctx)) return;
  if (!emitTypeScriptSwitchDispatch(sw, ctx)) {
    clearTypeScriptSwitch(ctx);
    return;
  }
  emitTypeScriptSwitchBodies(sw, sourceIndex, walk, ctx);
}

import type { AstTable } from "../parser/ast";

type WalkTable = (index: number, table: AstTable, ctx: CompilerContext) => void;

function clearTableSwitch(ctx: CompilerContext): void {
  ctx.loopBreakJumps.length = ctx.loopBreakStarts.pop()!;
  ctx.switchDispatchJumps.length = ctx.switchDispatchStarts.pop()!;
  ctx.switchClauseStarts.length = ctx.switchClauseStartStarts.pop()!;
  ctx.switchDefaultNodes.pop();
  ctx.switchDefaultIndexes.pop();
  ctx.switchCurrentClauses.pop();
  ctx.switchNodes.pop();
}

// Lower the structure-of-arrays AST without manufacturing TypeScript nodes.
// Scratch arrays live on the context so this helper stays within the compiler's
// small local-register budget and nested switches keep independent ranges.
export function switchStatementTable(
  index: number,
  table: AstTable,
  walk: WalkTable,
  ctx: CompilerContext,
): void {
  ctx.switchNodes.push(index);
  ctx.switchDispatchStarts.push(ctx.switchDispatchJumps.length);
  ctx.switchClauseStartStarts.push(ctx.switchClauseStarts.length);
  ctx.switchDefaultNodes.push(-1);
  ctx.switchDefaultIndexes.push(-1);
  ctx.switchCurrentClauses.push(-1);
  ctx.loopBreakStarts.push(ctx.loopBreakJumps.length);
  index = ctx.switchNodes.length - 1;

  if (!expr(10, table, ctx, table.firstChildren[ctx.switchNodes[index]])) {
    clearTableSwitch(ctx);
    return;
  }

  index = table.firstChildren[table.nextSiblings[table.firstChildren[ctx.switchNodes[index]]]];
  while (index !== -1) {
    if (table.kinds[index] === SyntaxKind.DefaultClause) {
      ctx.switchDefaultNodes[ctx.switchNodes.length - 1] = index;
      ctx.switchDefaultIndexes[ctx.switchNodes.length - 1] =
        ctx.switchDispatchJumps.length - ctx.switchDispatchStarts[ctx.switchNodes.length - 1];
      ctx.switchDispatchJumps.push(jmp(ctx));
    } else if (table.kinds[index] === SyntaxKind.CaseClause) {
      if (!comparePreservingSwitchSelector(
        () => expr(11, table, ctx, table.firstChildren[index]), ctx,
      )) {
        clearTableSwitch(ctx);
        return;
      }
      const next = jccFalse(0x85, ctx);
      ctx.switchDispatchJumps.push(jmp(ctx));
      patchJump(next, ctx.instructs.length, ctx);
    } else {
      clearTableSwitch(ctx);
      return;
    }
    index = table.nextSiblings[index];
  }
  if (ctx.switchDefaultNodes[ctx.switchNodes.length - 1] === -1) {
    ctx.switchDefaultIndexes[ctx.switchNodes.length - 1] =
      ctx.switchDispatchJumps.length - ctx.switchDispatchStarts[ctx.switchNodes.length - 1];
    ctx.switchDispatchJumps.push(jmp(ctx));
  }

  index = table.firstChildren[table.nextSiblings[table.firstChildren[ctx.switchNodes[ctx.switchNodes.length - 1]]]];
  while (index !== -1) {
    ctx.switchClauseStarts.push(ctx.instructs.length);
    if (index === ctx.switchDefaultNodes[ctx.switchNodes.length - 1])
      patchJump(ctx.switchDispatchJumps[ctx.switchDispatchStarts[ctx.switchNodes.length - 1] +
        ctx.switchDefaultIndexes[ctx.switchNodes.length - 1]], ctx.instructs.length, ctx);
    ctx.switchCurrentClauses[ctx.switchNodes.length - 1] = index;
    index = table.firstChildren[index];
    if (table.kinds[ctx.switchCurrentClauses[ctx.switchNodes.length - 1]] === SyntaxKind.CaseClause)
      index = table.nextSiblings[index];
    while (index !== -1) {
      walk(index, table, ctx);
      index = table.nextSiblings[index];
    }
    index = table.nextSiblings[ctx.switchCurrentClauses[ctx.switchNodes.length - 1]];
  }

  index = 0;
  while (index < ctx.switchClauseStarts.length - ctx.switchClauseStartStarts[ctx.switchNodes.length - 1]) {
    patchJump(
      ctx.switchDispatchJumps[ctx.switchDispatchStarts[ctx.switchNodes.length - 1] + index],
      ctx.switchClauseStarts[ctx.switchClauseStartStarts[ctx.switchNodes.length - 1] + index],
      ctx,
    );
    index++;
  }
  if (ctx.switchDefaultNodes[ctx.switchNodes.length - 1] === -1)
    patchJump(
      ctx.switchDispatchJumps[ctx.switchDispatchStarts[ctx.switchNodes.length - 1] +
        ctx.switchDefaultIndexes[ctx.switchNodes.length - 1]],
      ctx.instructs.length,
      ctx,
    );

  index = ctx.loopBreakStarts[ctx.loopBreakStarts.length - 1];
  while (index < ctx.loopBreakJumps.length) {
    patchJump(ctx.loopBreakJumps[index], ctx.instructs.length, ctx);
    index++;
  }
  clearTableSwitch(ctx);
}
