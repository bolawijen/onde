import { resolve as pathResolve, basename as pathBasename } from "path";
import { parseTypeScriptSource, typeScriptAstTable } from "./parser/typescript";
import { isSelfhostBuildInvocation, usesNativeParser } from "./parser/selfhost-mode";
import { Bytes } from "./bytes";
import { openSync, closeSync, chmodSync, writeSync, readFileSync } from "fs";
import "./plugins/index";
import { ELF_BASE_ADDRESS, ELF_CODE_OFFSET, alignElfDataOffset, writeHeader } from "./codegen/elf.ts";
import { loadModules } from "./plugin.ts";
import { exitProcess } from "./codegen/syscall.ts";
import * as codegen from "./codegen";
import { validatePatches } from "./codegen/patch";
import { assertSelfhostNoUnsupported } from "./diagnostic";

const ELF_PADDING = new Uint8Array(0x1000);

function loadSelfhostModuleGraph(entryId, entry, useNative, context) {
  const modules = [];
  const imports = [];
  const loadedIds = [entryId];
  const edgeImporters = [];
  const edgeSpecifiers = [];
  const stackSources = [entryId];
  const stackAsts = [entry];
  const stackIndexes = [0];

  // Keep depth-first discovery order without Map/Set runtime dependencies or
  // consuming the JavaScript call stack. Parallel arrays also keep frame
  // state directly addressable by the native self-host backend.
  while (stackSources.length > 0) {
    const depth = stackSources.length - 1;
    const sourceId = stackSources[depth];
    const sourceAst = stackAsts[depth];
    const next = stackIndexes[depth];
    if (next >= codegen.moduleImportCount(sourceAst, true)) {
      stackSources.pop();
      stackAsts.pop();
      stackIndexes.pop();
      continue;
    }

    const specifier = codegen.moduleImportAt(sourceAst, next, true);
    stackIndexes[depth] = next + 1;
    if (specifier === undefined) continue;

    const targetId = codegen.resolveModulePathSync(sourceId, specifier);
    let edgeIndex = -1;
    for (let i = 0; i < edgeImporters.length; i++) {
      if (edgeImporters[i] === sourceId && edgeSpecifiers[i] === specifier) {
        edgeIndex = i;
        break;
      }
    }
    if (edgeIndex !== -1) continue;
    edgeImporters.push(sourceId);
    edgeSpecifiers.push(specifier);
    if (targetId === undefined) continue;

    const importRecord = { importerId: sourceId, specifier: specifier, sourceId: targetId };
    imports.push(importRecord);
    let isLoaded = false;
    for (let i = 0; i < loadedIds.length; i++) {
      if (loadedIds[i] === targetId) {
        isLoaded = true;
        break;
      }
    }
    if (isLoaded) continue;

    const source = readFileSync(targetId, "utf8");
    const ast = parseSelfhostText(targetId, source, useNative);
    loadedIds.push(targetId);
    const moduleRecord = { specifier: specifier, sourceId: targetId, ast: ast };
    modules.push(moduleRecord);
    stackSources.push(targetId);
    stackAsts.push(ast);
    stackIndexes.push(0);
  }

  codegen.generateModules(entry, modules, context, entryId, imports);
}

function parseSelfhostText(fileName, source, useNative) {
  let ast;
  if (!useNative) {
    const parsed = parseTypeScriptSource(fileName, source);
    ast = typeScriptAstTable(parsed);
  } else {
    const bytes = new Bytes(source.length);
    bytes.writeUtf8(source);
    try {
      ast = parseTypeScriptSource(bytes);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`native parser failed for ${fileName}: ${message}`);
    }
  }
  return ast;
}

const context = codegen.createContext();

function isInlineInvocation(): boolean { return Bun.argv[2].startsWith("-e") || Bun.argv[2] === "--eval"; }
const out = isInlineInvocation() ? Bun.argv[5] : Bun.argv[4];
if (!out) exitProcess(context, 1);

if (process.env.NODE_ENV !== 'test')
  console.log("== ONDE ==\nCompiling source...");

// ─── Parse ───────────────────────────────────────────────────────────────
context.modules = loadModules()
let sourcePath = Bun.argv[2];
if (isInlineInvocation()) sourcePath = "inline.ts";
let sourceText: string;
if (isInlineInvocation()) sourceText = Bun.argv[3];
else sourceText = readFileSync(sourcePath, "utf8");
const selfhost = isSelfhostBuildInvocation();
if (selfhost) codegen.configureSelfhostContext(context);
const useNative = usesNativeParser(Bun.argv);
if (selfhost) {
  const entryId = pathResolve(sourcePath);
  const parsed = parseSelfhostText(entryId, sourceText, useNative);
  loadSelfhostModuleGraph(entryId, parsed, useNative, context);
}
if (!selfhost) {
  const sourceName = isInlineInvocation() ? "inline.ts" : pathBasename(Bun.argv[2]);
  const parsed = parseSelfhostText(sourceName, sourceText, useNative);
  codegen.generate(parsed, context);
}
if (selfhost) assertSelfhostNoUnsupported(context);
// Warning-array iteration is intentionally omitted from this self-host entrypoint;
// the native source backend does not yet lower dynamic for-of loops.

function writeOndeElfImage(ctx, out): void {
  // Keep code RX and place interned/runtime data in a separate RW, NX segment.
  const codeSize = ELF_CODE_OFFSET + ctx.instructs.length;
  const dataOffset = alignElfDataOffset(codeSize);
  if (dataOffset + ctx.internPool.length > 0xffffffff ||
      ELF_BASE_ADDRESS + dataOffset + ctx.internPool.length > 0x1_0000_0000)
    throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  validatePatches(ctx, ELF_BASE_ADDRESS + dataOffset);

  for (let patchIndex = 0; patchIndex < ctx.patchOffsets.length; patchIndex++) {
    const address = ELF_BASE_ADDRESS + dataOffset + ctx.patchIndexes[patchIndex];
    ctx.instructs.buffer[ctx.patchOffsets[patchIndex]] = address & 0xff;
    ctx.instructs.buffer[ctx.patchOffsets[patchIndex] + 1] = (address / 256) & 0xff;
    ctx.instructs.buffer[ctx.patchOffsets[patchIndex] + 2] = (address / 65536) & 0xff;
    ctx.instructs.buffer[ctx.patchOffsets[patchIndex] + 3] = (address / 16777216) & 0xff;
  }

  const fd = openSync(out, "w");
  writeHeader(fd, codeSize, dataOffset, ctx.internPool.length);
  const codeBuffer = ctx.instructs.buffer;
  const codeLength = ctx.instructs.length;
  writeSync(fd, codeBuffer, 0, codeLength);
  if (dataOffset > codeSize)
    writeSync(fd, ELF_PADDING, 0, dataOffset - codeSize);
  const dataBuffer = ctx.internPool.buffer;
  const dataLength = ctx.internPool.length;
  writeSync(fd, dataBuffer, 0, dataLength);
  closeSync(fd);
  chmodSync(out, 0o755);
}

// ─── Data ────────────────────────────────────────────────────────────────
exitProcess(context, 0);
writeOndeElfImage(context, out);

chmodSync(out, 0o755);

if (process.env.NODE_ENV !== 'test')
  console.log("compile complete");
