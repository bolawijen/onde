import "../node_modules/global/host";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../node_modules/compiler/parse";
import { scanModuleSpecifiers } from "../node_modules/parser/module-specifiers";
import { createParseContext } from "../node_modules/parser/parse";
import createContext, { type CompileContext } from "../node_modules/codegen/context";
import { Bytes } from "../node_modules/bytes";
import { SyntaxKind } from "../node_modules/syntax";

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

function resetParserContext(parseCtx: ReturnType<typeof createParseContext>): void {
  parseCtx.index = 0;
  parseCtx.tokenStart = 0;
  parseCtx.token = SyntaxKind.EndOfFileToken;
  parseCtx.braceDepth = 0;
  parseCtx.parenDepth = 0;
  parseCtx.bracketDepth = 0;
  parseCtx.scanIndex = 0;
  parseCtx.specifierStart = 0;
  parseCtx.moduleSpecifier = "";
}

function testContext(initial = {}) {
  const ctx = createContext()
  Object.assign(ctx, initial)
  return ctx
}

export function compile(src: string, initial: Partial<CompileContext> = {}): CompileContext {
  const compileCtx = testContext(initial);
  const source = new Bytes(new TextEncoder().encode(src));
  const parseCtx = createParseContext(source);
  const importSpecifiers = scanModuleSpecifiers(source, parseCtx, false);
  resetParserContext(parseCtx);
  compileSource(parseCtx, compileCtx, 0, importSpecifiers, importSpecifiers.map(() => -1));
  return compileCtx;
}

export async function run(src: string) {
  const directory = mkdtempSync(join(tmpdir(), "onde-run-"));
  try {
    const sourcePath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");
    await Bun.write(sourcePath, src);
    const proc = Bun.spawn(
      [process.execPath, "stage0/bootstrap-seed.ts", sourcePath, "-o", outputPath],
      { stdio: ["inherit", "inherit", "inherit"] },
    );
    const code = await proc.exited;
    if (code !== 0) throw new Error(`Onde build failed with exit code ${code}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Compile a source snippet and execute the resulting native program. */
export async function compileAndRun(
  src: string, options: { cwd?: string; args?: string[] } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const directory = mkdtempSync(join(tmpdir(), "onde-test-run-"));
  const sourcePath = join(directory, "program.ts");
  const executablePath = join(directory, "program.elf");
  try {
    writeFileSync(sourcePath, src);
    const compiler = Bun.spawn(
      [process.execPath, "stage0/bootstrap-seed.ts", sourcePath, "-o", executablePath],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [compileOut, compileErr, compileCode] = await Promise.all([
      new Response(compiler.stdout).text(),
      new Response(compiler.stderr).text(),
      compiler.exited,
    ]);
    if (compileCode !== 0)
      throw new Error(`Onde compilation failed (${compileCode})\n${compileOut}\n${compileErr}`);

    const program = Bun.spawn([executablePath, ...(options.args ?? [])], {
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
