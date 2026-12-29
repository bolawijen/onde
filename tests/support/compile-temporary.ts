import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { build } from "../../node_modules/compiler";

export async function compileTemporarySource(source: string) {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-function-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  try {
    writeFileSync(input, source);
    const context = await build(input, output);
    return { directory, output, context };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

export function removeTemporarySource(directory: string): void {
  rmSync(directory, { recursive: true, force: true });
}
