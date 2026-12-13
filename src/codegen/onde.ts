import path from "path";
import { parseCompilerSource, isSelfhostBuildInvocation, usesNativeParser } from "../parser/typescript.ts";
import { openSync, closeSync, chmodSync, writeSync } from "fs";
import "../plugins/index";
import zimmerframe from "../zimmerframe.ts";
import { ELF_CODE_OFFSET, writeHeader } from "./elf.ts";
import { loadModules } from "./plugin.ts";
import { Exit } from "./syscall.ts";
import * as internals from "./index.ts";
import { validatePatches } from "./patch.ts";
import { assertNoUnsupported } from "./diagnostic.ts";

const out = Bun.argv[4];
if (!out) throw new Error("output path required; pass -o <path>");

if (process.env.NODE_ENV !== 'test')
  console.log("== ONDE ==\nCompiling source...");

// ─── Parse ───────────────────────────────────────────────────────────────
const context = internals.createContext()
context.modules = loadModules()
try {
  const sourceText = await Bun.file(Bun.argv[2]).text();
  const selfhost = isSelfhostBuildInvocation(Bun.argv);
  if (selfhost) context.deferPluginErrors = true;
  const useNative = usesNativeParser(Bun.argv);
  const parsed = parseCompilerSource(path.basename(Bun.argv[2]), sourceText, useNative);
  zimmerframe(context).walk(parsed);

  if (selfhost) assertNoUnsupported(context);
} catch (error) {
  if (process.env.NODE_ENV !== "test")
    for (const warning of context.warnings) console.warn(warning);
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Compile error: ${message}`);
  process.exit(1);
}
if (process.env.NODE_ENV !== "test")
  for (const warning of context.warnings) console.warn(warning);


// ─── Data ────────────────────────────────────────────────────────────────
Exit(context);
const dataVaddr = 0x400000 + ELF_CODE_OFFSET + context.instructs.length;
const internPoolLength = context.internPool.length;

// ELF32-sized header fields and absolute imm32 data relocations must never
// silently wrap. Reject the image before opening/truncating the output file.
if (!Number.isSafeInteger(ELF_CODE_OFFSET + context.instructs.length + internPoolLength) ||
    ELF_CODE_OFFSET + context.instructs.length + internPoolLength > 0xffffffff ||
    dataVaddr + internPoolLength > 0x1_0000_0000)
  throw new RangeError("compiled image exceeds the ELF/imm32 address range");
validatePatches(context, dataVaddr);

let fd = 0;
for (fd = 0; fd < context.patchOffsets.length; fd++) {
  context.instructs.buffer[context.patchOffsets[fd]]     = (dataVaddr + context.patchIndexes[fd]) & 0xff;
  context.instructs.buffer[context.patchOffsets[fd] + 1] = ((dataVaddr + context.patchIndexes[fd]) >> 8) & 0xff;
  context.instructs.buffer[context.patchOffsets[fd] + 2] = ((dataVaddr + context.patchIndexes[fd]) >> 16) & 0xff;
  context.instructs.buffer[context.patchOffsets[fd] + 3] = ((dataVaddr + context.patchIndexes[fd]) >> 24) & 0xff;
}

// ─── ELF ─────────────────────────────────────────────────────────────────
fd = openSync(out, "w");
writeHeader(fd, ELF_CODE_OFFSET + context.instructs.length + internPoolLength)

writeSync(fd, context.instructs.buffer.subarray(0, context.instructs.length));
writeSync(fd, context.internPool.buffer.subarray(0, context.internPool.length));
closeSync(fd);
chmodSync(out, 0o755);

if (process.env.NODE_ENV !== 'test')
  console.log("compile complete");
