# Compiler bootstrap checkpoint

This document tracks the Stage0 seed build and native compiler-source self-hosting separately from Stage0 smoke tests and Arena performance.

## Parser thread API

The parser scheduler invokes `new Thread(parseParserTask, task).asyncJoin()` directly. One discovered source remains one parser task, matching the previous per-source Worker scheduling. Bun's shared-memory `Thread` receives the parser function and task arguments without copying them; results are collected in task order before module graph processing continues.

When Bun lacks native `Thread`, `stage0/bootstrap-seed.ts` installs the Stage0-only Worker shim before launching `bin/stage0`. The shim preserves the parser worker message protocol. It is not part of the generated native compiler.

The parser task, per-file parsing, result columns, deterministic module order, code generation, and ELF backend remain unchanged.

## Use the Bun PR build

For testing the shared-memory implementation before it is merged:

    bunx bun-pr 50409
    bun-50409 --useJSThreads ./stage0/bootstrap.ts

The bootstrap driver detects whether `Thread` is available and forwards `--useJSThreads` to the Stage0 process.

## Bootstrap gates

Keep the following gates separate:

| Gate | Requirement |
| --- | --- |
| Unit, parser, compile, and codegen suites | All existing cases and assertions pass |
| Arena syntax isolation | Each syntax scenario runs independently |
| Stage0 shared-codegen smoke | The TypeScript token adapter feeds the shared compiler and ELF backend |
| Stage0 compiler build | Fixed Stage0 entry compiles only `node_modules/onde/index.ts` into ignored `bin/onde`; no input/output arguments |
| Stage1 / Stage2 / Stage3 / Stage4 | Every native stage compiles and runs the smoke program |
| Fixed point | Stage3 and Stage4 artifacts are byte-for-byte identical |

Stage0 smoke success does not prove native self-hosting. The Stage0 compiler build, native stage rebuilds, fixed point, and regression tests are separate gates.

## Bootstrap sequence

Run:

    bun run bootstrap

The driver launches the fixed `bin/stage0` entry under Bun. Stage0 has no source/output arguments and always compiles `node_modules/onde/index.ts` into `bin/onde` (Stage1). Stage0 is not a general-purpose program compiler; Stage1 and later native compilers handle application builds. The driver then checks Stage1, asks Stage1 to build Stage2, asks Stage2 to build Stage3, asks Stage3 to build Stage4, and compares Stage3 and Stage4 byte-for-byte.

The generated `bin/onde` is a local build artifact. It is ignored by Git and is never used as the seed for its own creation.

To create it without running the full bootstrap verification:

    bun run build:onde

Stage0 always writes `bin/onde`; it rejects all command-line arguments. Use the generated native compiler for arbitrary program inputs.

## Acceptance criteria

Self-hosting is complete only when all criteria pass on one commit:

1. Stage0 builds the native compiler executable at `bin/onde`.
2. Stage1 compiles and runs a known smoke program with expected output and status.
3. Stage1 builds Stage2; Stage2 runs the same smoke program.
4. Stage2 builds Stage3; Stage3 runs the same smoke program.
5. Stage3 builds Stage4; Stage4 runs the same smoke program.
6. Stage3 and Stage4 are byte-for-byte identical, or a documented deterministic equivalence is used.
7. Unit, parser, compile, and codegen tests pass on that same revision.
8. The main build path uses the Onde byte-oriented parser.
9. Stage0 contains only its TypeScript syntax adapter and bootstrap thread shim; declaration, registry, argument handling, and code generation come from the shared selfhost compiler.
