import { moduleDefinitions } from "../node_modules/global/index";
import { loadModules } from "../node_modules/compiler/plugin";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as codegen from "../node_modules/codegen";
import createContext, { CompilerContext } from "../node_modules/codegen/context";
import { Bytes } from "../node_modules/bytes";
import { SyntaxKind } from "../node_modules/syntax";
import { parse as parseImpl } from "../node_modules/parser/parse";
import { AstTable, nodeLength } from "../node_modules/ast";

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
      nodeLength(ast, i) === s.length &&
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

type AstColumnArray = Uint8Array | Uint16Array | Int32Array | Uint32Array | Float64Array;

function reserveAstColumn<T extends AstColumnArray>(
  source: T, nodeCount: number, capacity: number, sentinel = false,
): T {
  const Constructor = source.constructor as new (length: number) => T;
  const column = new Constructor(capacity);
  for (let index = 0; index < nodeCount; index++) column[index] = source[index];
  if (sentinel) column.fill(-1, nodeCount);
  return column;
}

/** Re-enable AST construction for tests that append synthetic deep nodes. */
export function makeAstTableMutableForTest<T extends AstTable>(ast: T): T {
  if (ast.building && ast.tails !== undefined) return ast;

  // Finalization trims each typed column to nodeCount. Restore the same
  // power-of-two reserve used by createAstTable before synthetic appends.
  let capacity = 16;
  while (capacity < ast.nodeCount) capacity *= 2;
  ast.kinds = reserveAstColumn(ast.kinds, ast.nodeCount, capacity);
  ast.firstChildren = reserveAstColumn(ast.firstChildren, ast.nodeCount, capacity, true);
  ast.nextSiblings = reserveAstColumn(ast.nextSiblings, ast.nodeCount, capacity, true);
  ast.starts = reserveAstColumn(ast.starts, ast.nodeCount, capacity);
  ast.operatorKinds = reserveAstColumn(ast.operatorKinds, ast.nodeCount, capacity);
  ast.numericValues = reserveAstColumn(ast.numericValues, ast.nodeCount, capacity);
  ast.numericLiteralSafeIntegers = reserveAstColumn(ast.numericLiteralSafeIntegers, ast.nodeCount, capacity);
  ast.nameIds = reserveAstColumn(ast.nameIds, ast.nodeCount, capacity, true);
  ast.literalStarts = reserveAstColumn(ast.literalStarts, ast.nodeCount, capacity);
  ast.literalLengths = reserveAstColumn(ast.literalLengths, ast.nodeCount, capacity);
  ast.literalValid = reserveAstColumn(ast.literalValid, ast.nodeCount, capacity);
  ast.parameterTypes = reserveAstColumn(ast.parameterTypes, ast.nodeCount, capacity, true);
  ast.parameterInitializers = reserveAstColumn(ast.parameterInitializers, ast.nodeCount, capacity, true);
  ast.returnTypes = reserveAstColumn(ast.returnTypes, ast.nodeCount, capacity, true);
  ast.modifiers = reserveAstColumn(ast.modifiers, ast.nodeCount, capacity);
  ast.owners = reserveAstColumn(ast.owners, ast.nodeCount, capacity, true);
  ast.ends = reserveAstColumn(ast.ends, ast.nodeCount, capacity);

  const tails = new Int32Array(capacity);
  tails.fill(-1);
  for (let parent = 0; parent < ast.nodeCount; parent++) {
    for (let child = ast.firstChildren[parent]; child !== -1; child = ast.nextSiblings[child])
      tails[parent] = child;
  }
  ast.tails = tails;
  ast.building = true;
  return ast;
}

// Test-only views reconstruct the old convenience columns from the packed
// child links. The production AST keeps only first-child and next-sibling.
export function parentIndices(ast: AstTable): number[] {
  const parents = new Array<number>(ast.nodeCount).fill(-1);
  for (let parent = 0; parent < ast.nodeCount; parent++) {
    for (let child = ast.firstChildren[parent]; child !== -1; child = ast.nextSiblings[child])
      parents[child] = parent;
  }
  return parents;
}

export function lastChildIndices(ast: AstTable): number[] {
  return Array.from(ast.firstChildren, (_child, parent) => {
    let child = ast.firstChildren[parent];
    if (child === -1) return -1;
    while (ast.nextSiblings[child] !== -1) child = ast.nextSiblings[child];
    return child;
  });
}

export function statementIndices(ast: AstTable): number[] {
  const statements: number[] = [];
  for (let child = ast.firstChildren[0]; child !== -1; child = ast.nextSiblings[child])
    statements.push(child);
  return statements;
}

function testContext(initial = {}) {
  const ctx = createContext()
  ctx.modules = loadModules(moduleDefinitions)
  Object.assign(ctx, initial)
  return ctx
}

export function compile(src: string, ctx: { vars?: any } = {}): CompilerContext {
  if (typeof ctx === 'string') ctx = {}
  const ast = parse(src);
  return codegen.generate(ast, testContext(ctx));
}

export async function run(src: string) {
  const id = Bun.nanoseconds().toString();
  const sourcePath = `/tmp/onde-run-${id}.ts`;
  const outputPath = `/tmp/onde-run-${id}.elf`;
  await Bun.write(sourcePath, src);
  const proc = Bun.spawn(
    ["bun", "node_modules/onde/index.ts", "build", sourcePath, "-o", outputPath],
    { stdio: ["inherit", "inherit", "inherit"] },
  );
  const code = await proc.exited;
  if (code !== 0) throw new Error(`Onde build failed with exit code ${code}`);
}

/** Compile a source snippet and execute the resulting native program. */
export async function compileAndRun(
  src: string, options: { cwd?: string } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const directory = mkdtempSync(join(tmpdir(), "onde-test-run-"));
  const sourcePath = join(directory, "program.ts");
  const executablePath = join(directory, "program.elf");
  try {
    writeFileSync(sourcePath, src);
    const compiler = Bun.spawn(
      ["bun", "node_modules/onde/index.ts", "build", sourcePath, "-o", executablePath],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [compileOut, compileErr, compileCode] = await Promise.all([
      new Response(compiler.stdout).text(),
      new Response(compiler.stderr).text(),
      compiler.exited,
    ]);
    if (compileCode !== 0)
      throw new Error(`Onde compilation failed (${compileCode})\n${compileOut}\n${compileErr}`);

    const program = Bun.spawn([executablePath], {
      stdout: "pipe",
      stderr: "pipe",
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(program.stdout).text(),
      new Response(program.stderr).text(),
      program.exited,
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
