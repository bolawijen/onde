import path from "path";
import * as ts from "typescript";
import { openSync, closeSync, chmodSync, writeSync } from "fs";
import { readFile } from "node:fs/promises";
import { build as buildOnde } from "../node_modules/compiler";
import { compileStage0Ast } from "./codegen";
import "./plugins/console";
import "./plugins/process";
import "./plugins/fs";
import "./plugins/bun";
import zimmerframe from "./zimmerframe.ts";
import { ELF_CODE_OFFSET, writeHeader } from "./elf";
import { loadModules } from "./plugin.ts";
import { emitExit } from "./syscall.ts";
import * as internals from "./internals";
import { validatePatches } from "./internals/patch";
import { parseStage0Args, STAGE0_USAGE } from "./args";
import { installNodeWorkerHost } from "./node-worker-host";

let options;
try {
  options = parseStage0Args(process.argv.slice(2));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  if (message !== STAGE0_USAGE) console.error(STAGE0_USAGE);
  process.exit(2);
}

const inputPath = path.resolve(options.inputPath);
const out = options.outputPath;

if (options.legacy) {
  await buildLegacy(inputPath, out);
} else {
  console.log("== STAGE0 / ONDE ==\nCompiling through the native Onde compiler...");
  try {
    const source = await readFile(inputPath, "utf8");
    const sourceFile = parseOndeSource(inputPath, source);
    if (compileStage0Ast(sourceFile, out)) {
      if (process.env.NODE_ENV !== "test") console.log("Stage0 direct-AST ELF written.");
      process.exit(0);
    }
    if (process.versions.bun === undefined) installNodeWorkerHost();
    await buildOnde(inputPath, out);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Compile error: ${message}`);
    process.exit(1);
  }
}

function parseOndeSource(sourcePath: string, source: string): ts.SourceFile {
  const file = ts.createSourceFile(path.basename(sourcePath), source, ts.ScriptTarget.Latest, true);
  if (file.parseDiagnostics.length === 0) return file;
  const diagnostic = file.parseDiagnostics[0];
  const position = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
  throw new SyntaxError(`${sourcePath}:${position.line + 1}:${position.character + 1}: ${message}`);
}

async function buildLegacy(sourcePath: string, outputPath: string): Promise<void> {
  const src = await readFile(sourcePath, "utf8");
  console.log("== STAGE0 LEGACY ==\nCompiling source...");
  const sf = ts.createSourceFile(path.basename(sourcePath), src, ts.ScriptTarget.Latest, true);
  const context = internals.createContext();
  context.modules = loadModules();

  try {
    zimmerframe(context).walk(sf);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Compile error: ${message}`);
    process.exit(1);
  }

  emitExit(context);
  const codeLen = context.instructs.length;
  const dataLen = context.internPool.length;
  const fileSize = ELF_CODE_OFFSET + codeLen + dataLen;
  const dataVaddr = 0x400000 + ELF_CODE_OFFSET + codeLen;

  // ELF32-sized header fields and absolute imm32 data relocations must never
  // silently wrap. Reject the image before opening/truncating the output file.
  if (!Number.isSafeInteger(fileSize) || fileSize > 0xffffffff ||
      dataVaddr + dataLen > 0x1_0000_0000)
    throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  validatePatches(context, dataVaddr);

  const fd = openSync(outputPath, "w");
  try {
    writeHeader(fd, fileSize);
    for (let i = 0; i < context.patchOffsets.length; i++) {
      const off = context.patchOffsets[i];
      const addr = dataVaddr + context.patchIndexes[i];
      context.instructs.store(off, addr & 0xff);
      context.instructs.store(off + 1, (addr >> 8) & 0xff);
      context.instructs.store(off + 2, (addr >> 16) & 0xff);
      context.instructs.store(off + 3, (addr >> 24) & 0xff);
    }
    writeSync(fd, context.instructs.bytes());
    writeSync(fd, context.internPool.bytes());
  } finally {
    closeSync(fd);
  }
  chmodSync(outputPath, 0o755);

  if (process.env.NODE_ENV !== "test")
    console.log("Stage0 legacy ELF written.");
}
