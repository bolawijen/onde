import "../src/plugins/index";
import * as codegen from "../src/codegen";
import createContext, { CompilerContext } from "../src/codegen/context";
import { Bytes } from "../src/bytes";
import { SyntaxKind } from "../src/parser/syntax";
import { parse as parseImpl } from "../src/parser/parse";
import { AstTable } from "../src/parser/ast";
import { loadModules } from "../src/plugin";

type AstTableProxy = AstTable & {
  identify: (search: string) => number;
  indexOf: {
    Identifier: (search: string) => number;
  };
};

export function toBytes(ascii: string): Bytes {
  const source = new Bytes(ascii.length);
  for (let i = 0; i < ascii.length; i++) {
    // console.debug({ascii})
    const byte = ascii.charCodeAt(i);
    if (byte > 0x7f) throw new RangeError(`parser fixture must be ASCII at offset ${i}`);
    source.push(byte);
  }
  return source;
}

export function parse(src: string): AstTableProxy {
  const ast = parseImpl(toBytes(src)) as any;

  ast.identify = (search: string) => {
    const s = toBytes(search);
    return ast.kinds.findIndex((k: number, i: number) =>
      k === SyntaxKind.Identifier &&
      ast.lengths[i] === s.length &&
      Array.from({ length: s.length }, (_, j) => ast.source.getUint8(ast.starts[i] + j) === s.getUint8(j)).every(Boolean)
    );
  };

  ast.indexOf = new Proxy({}, {
    get(_target, p: string) {
      switch ((SyntaxKind as any)[p]) {
        case SyntaxKind.Identifier:
          return (search: string) => ast.starts[ast.identify(search)];
      }
    }
  });

  return ast;
}

function testContext(initial = {}) {
  const ctx = createContext()
  Object.assign(ctx, initial)
  return ctx
}

export function compile(src: string, ctx: { vars?: any } = {}): CompilerContext {
  if (typeof ctx === 'string') ctx = {}
  const ast = parse(src);
  return codegen.generate(ast, testContext(ctx));
}

export async function run(src: string) {
  Bun.argv[2] = '-e';
  Bun.argv[3] = src;
  Bun.argv[4] = '-o';
  Bun.argv[5] = 'tests/bin/' + Bun.nanoseconds();
  await import("../src/onde")
}
