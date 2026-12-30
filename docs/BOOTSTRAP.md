# Compiler bootstrap checkpoint

This document tracks native compiler-source self-hosting separately from Stage0 smoke tests and Arena performance.

## Parser thread API

The parser scheduler invokes `new Thread(parseParserTask, task).asyncJoin()` directly. One discovered source remains one parser task, matching the previous per-source Worker scheduling. Bun's shared-memory `Thread` receives the parser function and task arguments without copying them; results are collected in task order before module graph processing continues.

The Thread API adapter lives in `node_modules/global/Thread.ts`. When Bun's `Thread` global is unavailable, its `BootstrapThread` implementation uses the existing `Worker` and `compiler/worker.ts` message protocol. Thus `Worker` exists only inside the bootstrap compatibility shim, not in the parser scheduler. This preserves parallel execution rather than falling back to serial parsing.

The parser task, per-file parsing, result columns, deterministic module order, code generation, and ELF backend remain unchanged.

## Use the Bun PR build

For testing the shared-memory implementation before it is merged:

    bunx bun-pr 50409
    bun-50409 --useJSThreads ./stage0/bootstrap.ts

The bootstrap driver detects whether `Thread` is available and forwards `--useJSThreads` to the seed compiler process.

## Bootstrap gates

Keep the following gates separate:

| Gate | Requirement |
| --- | --- |
| Unit, parser, compile, and codegen suites | All existing cases and assertions pass |
| Arena syntax isolation | Each syntax scenario runs independently |
| Stage0 smoke | Default and legacy paths pass |
| Native compiler-source bootstrap | Main self-host compiler builds itself |
| Stage2 / Stage3 / Stage4 | Every stage compiles and runs the smoke program |
| Fixed point | Stage3 and Stage4 artifacts are byte-for-byte identical |

Stage0 smoke success does not prove native self-hosting. Main compiler-source build, execution, rebuild, fixed point, and regression tests are separate gates.

## Bootstrap sequence

Run:

    bun run bootstrap

The driver builds compiler source into Stage2, runs a smoke program with Stage2, asks Stage2 to build Stage3, runs the same smoke program with Stage3, asks Stage3 to build Stage4, and compares Stage3 and Stage4 byte-for-byte.

## Acceptance criteria

Self-hosting is complete only when all criteria pass on one commit:

1. The main native compiler builds its own source.
2. Stage2 compiles and runs a known smoke program with expected output and status.
3. Stage2 builds Stage3; Stage3 runs the same smoke program.
4. Stage3 builds Stage4; Stage4 runs the same smoke program.
5. Stage3 and Stage4 are byte-for-byte identical, or a documented deterministic equivalence is used.
6. Unit, parser, compile, and codegen suites pass on that same revision.
7. The main build path uses the Onde byte-oriented parser.
8. Stage0 recovery code is retired only after dependency, test, package, and CI review.
