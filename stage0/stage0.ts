import path from "path";
import * as ts from "typescript";
import { openSync, closeSync, chmodSync, writeSync } from "fs";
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
import { buildWithCodegen } from "./compat";

const args = Bun.argv.slice(2);
const outputIndex = args.indexOf("-o");
if (outputIndex !== -1 && !args[outputIndex + 1]) {
  console.error('Stage0: "-o" requires an output path');
  process.exit(2);
}
const inputArg = args.find((arg, index) =>
  arg !== "--legacy" && arg !== "-o" && (index === 0 || args[index - 1] !== "-o"),
);
if (!inputArg) {
  console.error("Usage: stage0 [--legacy] <input.ts> [-o <output>]");
  process.exit(2);
}
const positionalOutput = args.find((arg, index) =>
  index > 0 && arg !== "--legacy" && arg !== "-o" && args[index - 1] !== "-o",
);
const out = outputIndex !== -1 ? args[outputIndex + 1] : positionalOutput ?? "out";
const inputPath = path.resolve(inputArg);

if (args.includes("--legacy")) {
  await buildLegacy(inputPath, out);
} else {
  console.log("== STAGE0 / CODEGEN COMPAT ==\nTypeScript frontend -> node_modules/codegen...");
  try {
    buildWithCodegen(inputPath, out);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Compile error: ${message}`);
    process.exit(1);
  }
}

async function buildLegacy(sourcePath: string, outputPath: string): Promise<void> {
  const src = await Bun.file(sourcePath).text();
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
