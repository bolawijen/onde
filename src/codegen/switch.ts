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
