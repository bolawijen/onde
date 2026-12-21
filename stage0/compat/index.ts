import { resolve as pathResolve } from "path";
import { chmodSync, closeSync, openSync, readFileSync, writeSync } from "fs";
import * as ts from "typescript";
import { createModules } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";
import * as codegen from "../../node_modules/codegen";
import { assertCompleteLowering } from "../../node_modules/compiler/diagnostic";
import {
  ELF_BASE_ADDRESS, ELF_CODE_OFFSET, alignElfDataOffset, writeHeader,
} from "../../node_modules/codegen/elf";
import { exitProcess } from "../../node_modules/codegen/syscall";
import { validatePatches } from "../../node_modules/codegen/patch";
import { typeScriptAstTable } from "./typescript";

const ELF_PADDING = new Uint8Array(0x1000);

function parseTypeScriptSource(fileName: string, source: string) {
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const diagnostics = file.parseDiagnostics;
  if (diagnostics.length > 0) {
    const diagnostic = diagnostics[0];
    const position = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    throw new SyntaxError(
      `${fileName}:${position.line + 1}:${position.character + 1}: ${message}`,
    );
  }
  return typeScriptAstTable(file);
}

function loadTypeScriptModuleGraph(entryId: string, entry) {
  return codegen.loadModuleGraph({
    entryId,
    entry,
    getImports: codegen.moduleImports,
    resolve: (importerId, specifier) =>
      codegen.resolveModulePathSync(importerId, specifier),
    readSource: (sourceId) => readFileSync(sourceId, "utf8"),
    parseSource: parseTypeScriptSource,
  });
}

function writeCodegenElf(ctx, outputPath: string): void {
  const codeSize = ELF_CODE_OFFSET + ctx.instructs.length;
  const dataOffset = alignElfDataOffset(codeSize);
  const dataLength = ctx.internPool.length;
  if (dataOffset + dataLength > 0xffffffff ||
      ELF_BASE_ADDRESS + dataOffset + dataLength > 0x1_0000_0000)
    throw new RangeError("compiled image exceeds the ELF/imm32 address range");

  validatePatches(ctx, ELF_BASE_ADDRESS + dataOffset);

  // Resolve every absolute data reference before writing the RX segment.
  for (let patchIndex = 0; patchIndex < ctx.patchOffsets.length; patchIndex++) {
    const address = ELF_BASE_ADDRESS + dataOffset + ctx.patchIndexes[patchIndex];
    const offset = ctx.patchOffsets[patchIndex];
    ctx.instructs.buffer[offset] = address & 0xff;
    ctx.instructs.buffer[offset + 1] = (address / 256) & 0xff;
    ctx.instructs.buffer[offset + 2] = (address / 65536) & 0xff;
    ctx.instructs.buffer[offset + 3] = (address / 16777216) & 0xff;
  }

  const fd = openSync(outputPath, "w");
  try {
    writeHeader(fd, codeSize, dataOffset, dataLength);
    writeSync(fd, ctx.instructs.buffer, 0, ctx.instructs.length);
    const paddingLength = dataOffset - codeSize;
    if (paddingLength > 0)
      writeSync(fd, ELF_PADDING, 0, paddingLength);
    if (dataLength > 0)
      writeSync(fd, ctx.internPool.buffer, 0, dataLength);
  } finally {
    closeSync(fd);
  }
  chmodSync(outputPath, 0o755);
}

/**
 * Stage0 compatibility entry: retain the TypeScript parser as the seed
 * frontend, convert its AST to Onde's packed AstTable, and delegate all
 * lowering, machine-code emission, module linking, and relocations to the
 * current node_modules/codegen implementation.
 */
export function buildWithCodegen(sourcePath: string, outputPath: string) {
  if (typeof sourcePath !== "string" || sourcePath.length === 0)
    throw new TypeError("Stage0 build requires an input source path");
  if (typeof outputPath !== "string" || outputPath.length === 0)
    throw new TypeError("Stage0 build requires an output path");

  const entryId = pathResolve(sourcePath);
  const source = readFileSync(entryId, "utf8");
  const entry = parseTypeScriptSource(entryId, source);
  const ctx = codegen.createContext();
  ctx.modules = loadModules(createModules());
  codegen.configureBuildContext(ctx);

  const graph = loadTypeScriptModuleGraph(entryId, entry);
  codegen.generateModules(entry, graph.modules, ctx, entryId, graph.imports);
  assertCompleteLowering(ctx);

  exitProcess(ctx, 0);
  writeCodegenElf(ctx, outputPath);
  return ctx;
}
