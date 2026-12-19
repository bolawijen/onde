export type Stage0Arguments = {
  inputPath: string;
  outputPath: string;
  legacy: boolean;
};

export const STAGE0_USAGE = "Usage: stage0 [--legacy] <input.ts> [<output> | -o <output>]";

export function parseStage0Args(args: readonly string[]): Stage0Arguments {
  let inputPath: string | undefined;
  let positionalOutput: string | undefined;
  let outputPath: string | undefined;
  let legacy = false;
  let positionalOnly = false;

  for (let index = 0; index < args.length; index++) {
    const argument = args[index];

    if (!positionalOnly && argument === "--") {
      positionalOnly = true;
      continue;
    }

    if (!positionalOnly && argument === "--legacy") {
      if (legacy) throw new Error('Stage0: duplicate "--legacy" option');
      legacy = true;
      continue;
    }

    if (!positionalOnly && (argument === "-o" || argument === "--output")) {
      if (outputPath !== undefined)
        throw new Error('Stage0: output may only be specified once');
      const next = args[index + 1];
      if (next === undefined || next.length === 0)
        throw new Error(`Stage0: "${argument}" requires an output path`);
      outputPath = next;
      index++;
      continue;
    }

    if (!positionalOnly && argument.startsWith("-"))
      throw new Error(`Stage0: unknown option "${argument}"`);

    if (inputPath === undefined) {
      inputPath = argument;
      continue;
    }

    if (positionalOutput === undefined) {
      positionalOutput = argument;
      continue;
    }

    throw new Error(`Stage0: unexpected positional argument "${argument}"`);
  }

  if (inputPath === undefined || inputPath.length === 0)
    throw new Error(STAGE0_USAGE);

  if (outputPath !== undefined && positionalOutput !== undefined)
    throw new Error('Stage0: do not combine positional output with "-o"');

  return {
    inputPath,
    outputPath: outputPath ?? positionalOutput ?? "out",
    legacy,
  };
}
