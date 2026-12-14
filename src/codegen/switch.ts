import type * as ts from "typescript";
import { SyntaxKind } from "../parser/syntax";
import type { CompilerContext } from "./context";
import { cmp, jccFalse, jmp, patchJump } from "./control-flow";
import { expr } from "./eval";

type Walk = (node: ts.Node, ctx: CompilerContext) => void;

function isDefaultClause(clause: ts.CaseOrDefaultClause): clause is ts.DefaultClause {
  return clause.kind === SyntaxKind.DefaultClause;
}

// Emit a numeric/identifier switch as a dispatch table of compares followed by
// sequential clause bodies. Clause bodies stay sequential to preserve fallthrough.
export function switchStatement(sw: ts.SwitchStatement, walk: Walk, ctx: CompilerContext): void {
  const selector = 10;
  const caseValue = 11;
  if (!expr(selector, sw.expression, ctx)) return;

  const clauses = sw.caseBlock.clauses;
  const dispatchJumps: number[] = [];
  let defaultClause = -1;
  for (let i = 0; i < clauses.length; i++) {
    const clause = clauses[i];
    if (isDefaultClause(clause)) {
      defaultClause = i;
      continue;
    }
    if (!expr(caseValue, clause.expression, ctx)) return;
    cmp({ reg: selector }, { reg: caseValue }, ctx);
    const next = jccFalse(0x85, ctx); // jne: test the next case
    dispatchJumps.push(jmp(ctx));
    patchJump(next, ctx.instructs.length, ctx);
  }

  const defaultJump = jmp(ctx);
  const clauseStarts: number[] = [];
  ctx.loopBreakStarts.push(ctx.loopBreakJumps.length);
  for (const clause of clauses) {
    clauseStarts.push(ctx.instructs.length);
    for (const stmt of clause.statements) walk(stmt, ctx);
  }
  const end = ctx.instructs.length;
  const breakStart = ctx.loopBreakStarts.pop()!;
  for (let i = breakStart; i < ctx.loopBreakJumps.length; i++)
    patchJump(ctx.loopBreakJumps[i], end, ctx);
  ctx.loopBreakJumps.length = breakStart;

  let jump = 0;
  for (let i = 0; i < clauses.length; i++) {
    if (isDefaultClause(clauses[i])) continue;
    patchJump(dispatchJumps[jump++], clauseStarts[i], ctx);
  }
  patchJump(defaultJump, defaultClause === -1 ? end : clauseStarts[defaultClause], ctx);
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
      if (!expr(11, table, ctx, table.firstChildren[index])) {
        clearTableSwitch(ctx);
        return;
      }
      cmp({ reg: 10 }, { reg: 11 }, ctx);
      patchJump(jccFalse(0x85, ctx), ctx.instructs.length + 5, ctx);
      ctx.switchDispatchJumps.push(jmp(ctx));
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
