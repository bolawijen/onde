import { writeIntern } from "../name";
import { visit } from "./codegen";
import { CompilerContext } from "./context";
import { resetTables } from "./tables";

export * as string from "./string";
export * as type from "./type";
export { createContext } from "./context";

export function generate(ast: AstTable, ctx) {
  // Intern only the members of the enabled extensions, so an extension that is
  // not enabled contributes no names (and no data bytes) to the output.
  for (const m of ctx.modules) {
    for (const [name, fn] of Object.entries(m.members)) {
      const id = writeIntern(name, ctx);
      ctx.builtins[id] = fn;
    }
  }
  // console.debug('generate', {ast, ctx})
  const kinds = (ast as AstTable).kinds;
  if (kinds) {
    if (kinds.length) visit(0, ast, ctx);
  } else {
    const upstream = ast as UpstreamNode;
    upstream.kinds = [upstream.kind];
    visit(0, ast, ctx);
  }

  // console.debug('after codegen', ctx)

  return ctx
}