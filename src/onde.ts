import { resolve as pathResolve, basename as pathBasename } from "path";
import { parseTypeScriptSource, typeScriptAstTable } from "./parser/typescript";
import { isSelfhostBuildInvocation, usesNativeParser } from "./parser/selfhost-mode";
import { Bytes } from "./bytes";
import { openSync, closeSync, chmodSync, writeSync, existsSync, readFileSync } from "fs";
import "./plugins/index";
import { ELF_BASE_ADDRESS, ELF_CODE_OFFSET, alignElfDataOffset, writeHeader } from "./codegen/elf.ts";

const ELF_PADDING = new Uint8Array(0x1000);
import { loadModules } from "./plugin.ts";
import { exitProcess } from "./codegen/syscall.ts";
import * as codegen from "./codegen";
import { validatePatches } from "./codegen/patch";
import { assertNoUnsupported } from "./diagnostic";

function resolveSelfhostModule(importerId, specifier) {
  return codegen.resolveModulePath(importerId, specifier, existsSync);
}

function selfhostModuleImports(source) {
  const imports = codegen.moduleImports(source);
  const result = [];
  for (let i = 0; i < imports.length; i++) {
    if (imports[i] !== "./parser/typescript" && imports[i] !== "./plugins/index" && imports[i] !== "typescript") result.push(imports[i]);
  }
  return result;
}

function readSelfhostModule(sourceId) {
  return readFileSync(sourceId, "utf8");
}

let selfhostUseNative = false;

function parseSelfhostText(fileName, source, useNative) {
  if (!useNative) {
    const parsed = parseTypeScriptSource(fileName, source);
    return typeScriptAstTable(parsed);
  }
  const bytes = new Bytes(source.length);
  bytes.writeUtf8(source);
  return parseTypeScriptSource(bytes);
}

function parseSelfhostModule(sourceId, source) {
  try {
    return parseSelfhostText(sourceId, source, selfhostUseNative);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`failed to parse linked module "${sourceId}": ${message}`);
  }
}

const context = codegen.createContext();

const invocationArg = Bun.argv[2] ?? "";
function isInlineInvocation(): boolean { return invocationArg.startsWith("-e") || invocationArg === "--eval"; }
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
if (selfhost) context.deferPluginErrors = true;
const useNative = usesNativeParser(Bun.argv);
selfhostUseNative = useNative;
if (selfhost) {
  const entryId = pathResolve(sourcePath);
  const parsed = parseSelfhostText(entryId, sourceText, useNative);
  const graph = codegen.loadModuleGraph({
    entryId,
    entry: parsed,
    getImports: selfhostModuleImports,
    resolve: resolveSelfhostModule,
    readSource: readSelfhostModule,
    parseSource: parseSelfhostModule,
  });
  // The bootstrap parser is provided by Bun/TypeScript, not linked into the
  // generated compiler. Keep this intentional external import out of linker validation.
  context.ignoredImports = ["./parser/typescript", "typescript"];
  codegen.generateModules(parsed, graph.modules, context, entryId, graph.imports);
}
if (!selfhost) {
  const parsed = parseSelfhostText(pathBasename(sourcePath), sourceText, useNative);
  codegen.generate(parsed, context);
}
if (selfhost) assertNoUnsupported(context);
if (process.env.NODE_ENV !== "test") {
  for (let warningIndex = 0; warningIndex < context.warnings.length; warningIndex++)
    console.warn(context.warnings[warningIndex]);
}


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
