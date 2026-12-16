import { resolve as pathResolve, basename as pathBasename } from "path";
import { parseTypeScriptSource, typeScriptAstTable } from "./parser/typescript";
import { isSelfhostBuildInvocation, usesNativeParser } from "./parser/selfhost-mode";
import { Bytes } from "./bytes";
import { openSync, closeSync, chmodSync, writeSync, readFileSync } from "fs";
import "./plugins/index";
import { ELF_BASE_ADDRESS, ELF_CODE_OFFSET, alignElfDataOffset, writeHeader } from "./codegen/elf.ts";

const ELF_PADDING = new Uint8Array(0x1000);
import { loadModules } from "./plugin.ts";
import { exitProcess } from "./codegen/syscall.ts";
import * as codegen from "./codegen";
import { validatePatches } from "./codegen/patch";
import { assertNoUnsupported } from "./diagnostic";

function loadSelfhostModuleGraph(entryId, entry, useNative, context) {
  const modules = [];
  const imports = [];
  const loadedIds = [entryId];
  const edgeImporters = [];
  const edgeSpecifiers = [];
  const edgeTargets = [];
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
    if (edgeIndex !== -1) {
      if (edgeTargets[edgeIndex] !== targetId)
        throw new Error(`ambiguous module resolution for "${specifier}" from "${sourceId}"`);
      continue;
    }
    edgeImporters.push(sourceId);
    edgeSpecifiers.push(specifier);
    edgeTargets.push(targetId);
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
  if (!useNative) {
    const parsed = parseTypeScriptSource(fileName, source);
    return typeScriptAstTable(parsed);
  }
  const bytes = new Bytes(source.length);
  bytes.writeUtf8(source);
  return parseTypeScriptSource(bytes);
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
if (selfhost) assertNoUnsupported(context);
// Warning-array iteration is intentionally omitted from this self-host entrypoint;
// the native source backend does not yet lower dynamic for-of loops.

function writeOndeElfImage(context, out): void {
  // Keep code RX and place interned/runtime data in a separate RW, NX segment.
  const codeSize = ELF_CODE_OFFSET + context.instructs.length;
  const dataOffset = alignElfDataOffset(codeSize);
  if (dataOffset + context.internPool.length > 0xffffffff ||
      ELF_BASE_ADDRESS + dataOffset + context.internPool.length > 0x1_0000_0000)
    throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  validatePatches(context, ELF_BASE_ADDRESS + dataOffset);

  for (let patchIndex = 0; patchIndex < context.patchOffsets.length; patchIndex++) {
    const address = ELF_BASE_ADDRESS + dataOffset + context.patchIndexes[patchIndex];
    context.instructs.buffer[context.patchOffsets[patchIndex]] = address & 0xff;
    context.instructs.buffer[context.patchOffsets[patchIndex] + 1] = (address >>> 8) & 0xff;
    context.instructs.buffer[context.patchOffsets[patchIndex] + 2] = (address >>> 16) & 0xff;
    context.instructs.buffer[context.patchOffsets[patchIndex] + 3] = (address >>> 24) & 0xff;
  }

  const fd = openSync(out, "w");
  writeHeader(fd, codeSize, dataOffset, context.internPool.length);
  const codeBuffer = context.instructs.buffer;
  const codeLength = context.instructs.length;
  writeSync(fd, codeBuffer, 0, codeLength);
  if (dataOffset > codeSize)
    writeSync(fd, ELF_PADDING, 0, dataOffset - codeSize);
  const dataBuffer = context.internPool.buffer;
  const dataLength = context.internPool.length;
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
