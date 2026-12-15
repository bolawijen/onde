import path from "path";
import { parseCompilerSource, parseTypeScriptSource, typeScriptAstTable, isSelfhostBuildInvocation, usesNativeParser } from "./parser/typescript";
import { Bytes } from "./bytes";
import { openSync, closeSync, chmodSync, writeSync, existsSync, readFileSync } from "fs";
import "./plugins/index";
import { ELF_BASE_ADDRESS, ELF_CODE_OFFSET, alignElfDataOffset, writeHeader } from "./codegen/elf.ts";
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
    if (imports[i] !== "./parser/typescript" && imports[i] !== "./plugins/index") result.push(imports[i]);
  }
  return result;
}

function readSelfhostModule(sourceId) {
  return readFileSync(sourceId, "utf8");
}

let selfhostUseNative = false;

function parseSelfhostText(source, useNative) {
  if (!useNative) {
    const parsed = parseTypeScriptSource("selfhost.ts", source);
    return typeScriptAstTable(parsed);
  }
  const bytes = new Bytes(source.length);
  bytes.writeUtf8(source);
  return parseTypeScriptSource(bytes);
}

function parseSelfhostModule(sourceId, source) {
  try {
    return parseSelfhostText(source, selfhostUseNative);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SyntaxError(`failed to parse linked module "${sourceId}": ${message}`);
  }
}

function isInlineInvocation(): boolean { return Bun.argv[2] === "-e"; }
const out = isInlineInvocation() ? Bun.argv[5] : Bun.argv[4];
if (!out) throw new Error("output path required; pass -o <path>");

if (process.env.NODE_ENV !== 'test')
  console.log("== ONDE ==\nCompiling source...");

// ─── Parse ───────────────────────────────────────────────────────────────
const context = codegen.createContext()
context.modules = loadModules()
try {
  const sourcePath = isInlineInvocation() ? "inline.ts" : Bun.argv[2];
  if (isInlineInvocation())
    if (Bun.argv[3] === undefined)
      throw new TypeError("onde -e requires source text");
  const sourceText = isInlineInvocation() ? Bun.argv[3] : await Bun.file(sourcePath).text();
  const selfhost = isSelfhostBuildInvocation(Bun.argv);
  if (selfhost) context.deferPluginErrors = true;
  const useNative = usesNativeParser(Bun.argv);
  selfhostUseNative = useNative;
  if (selfhost) {
    const entryId = path.resolve(sourcePath);
    const parsed = parseSelfhostText(sourceText, useNative);
    const graph = await codegen.loadModuleGraph(
      entryId,
      parsed,
      selfhostModuleImports,
      resolveSelfhostModule,
      readSelfhostModule,
      parseSelfhostModule,
    );
    // The bootstrap parser is provided by Bun/TypeScript, not linked into the
    // generated compiler. Keep this intentional external import out of linker validation.
    context.ignoredImports = ["./parser/typescript"];
    codegen.generateModules(parsed, graph.modules, context, entryId, graph.imports);
  }
  if (!selfhost) {
    const parsed = parseCompilerSource(path.basename(sourcePath), sourceText, useNative);
    codegen.generate(parsed, context);
  }
  if (selfhost) assertNoUnsupported(context);
} catch (error) {
  if (process.env.NODE_ENV !== "test")
    for (const warning of context.warnings) console.warn(warning);
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof Error && error.stack) console.error(error.stack);
  console.error(`Compile error: ${message}`);

  if (process.env.NODE_ENV !== 'test')
    process.exit(1);
}
if (process.env.NODE_ENV !== "test")
  for (const warning of context.warnings) console.warn(warning);


// ─── Data ────────────────────────────────────────────────────────────────
exitProcess(context);
// Keep code RX and place interned/runtime data in a separate RW, NX segment.
if (alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) + context.internPool.length > 0xffffffff ||
    ELF_BASE_ADDRESS + alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) + context.internPool.length > 0x1_0000_0000)
  throw new RangeError("compiled image exceeds the ELF/imm32 address range");
validatePatches(context, ELF_BASE_ADDRESS + alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length));

let fd = 0;
for (fd = 0; fd < context.patchOffsets.length; fd++) {
  context.instructs.buffer[context.patchOffsets[fd]] =
    (ELF_BASE_ADDRESS + alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) + context.patchIndexes[fd]) & 0xff;
  context.instructs.buffer[context.patchOffsets[fd] + 1] =
    ((ELF_BASE_ADDRESS + alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) + context.patchIndexes[fd]) >>> 8) & 0xff;
  context.instructs.buffer[context.patchOffsets[fd] + 2] =
    ((ELF_BASE_ADDRESS + alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) + context.patchIndexes[fd]) >>> 16) & 0xff;
  context.instructs.buffer[context.patchOffsets[fd] + 3] =
    ((ELF_BASE_ADDRESS + alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) + context.patchIndexes[fd]) >>> 24) & 0xff;
}

// ─── ELF ─────────────────────────────────────────────────────────────────
fd = openSync(out, "w");
writeHeader(fd, ELF_CODE_OFFSET + context.instructs.length,
  alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length), context.internPool.length);
writeSync(fd, context.instructs.buffer.subarray(0, context.instructs.length));
if (alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) > ELF_CODE_OFFSET + context.instructs.length)
  writeSync(fd, new Uint8Array(alignElfDataOffset(ELF_CODE_OFFSET + context.instructs.length) -
    (ELF_CODE_OFFSET + context.instructs.length)));
writeSync(fd, context.internPool.buffer.subarray(0, context.internPool.length));
closeSync(fd);
chmodSync(out, 0o755);

if (process.env.NODE_ENV !== 'test')
  console.log("compile complete");
