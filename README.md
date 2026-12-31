# Onde

Onde is an experimental TypeScript-like language compiler. Its current compiler path uses Onde's own lexer/parser, lowers supported source constructs to x86-64 machine code, and writes Linux ELF executables.

The native compiler builds and runs its supported programs. Its compiler-source build still encounters unsupported lowering constructs. See the [bootstrap checkpoint](docs/BOOTSTRAP.md) for verified status and [compiler roadmap](docs/COMPILER_ROADMAP.md) for planned work.

## Current scope

- **Frontend:** Onde's native lexer/parser for the supported source subset.
- **Module handling:** source-relative module resolution, dependency graph construction, and native import/linking support for the implemented subset.
- **Backend:** direct x86-64 instruction emission and Linux ELF output, with code and writable data placed in separate segments.
- **Builtins:** compiler-provided modules for arrays, typed arrays, buffers, collections, Math, TextEncoder, console, filesystem, path, process, and Bun APIs, subject to the implemented call shapes.
- **CLI:** pass an entry source and output path directly. Watch mode, a project test command, JavaScript output, and GTK/native UI output are future work.

The produced executable currently targets **Linux x86-64**. Stage0 is the seed launcher; the generated `bin/onde` is a native ELF compiler executable.

## Requirements

- [Bun](https://bun.sh/) to run the Stage0 compiler seed and project scripts.
- Node.js and `npx` to run Stage0 through `tsx` (`bun ./bin/stage0` also works).
- Linux x86-64 to execute the generated ELF programs.

## Bootstrap

Run the source bootstrap with Bun directly, or invoke the same TypeScript orchestration through either package runner:

    bun run bootstrap
    bunx tsx ./stage0/bootstrap.ts
    npx --yes tsx ./stage0/bootstrap.ts

The bootstrap launches Stage0 under Bun (directly when native `Thread` is available, otherwise through the Stage0 Thread shim). Stage0 builds `node_modules/onde/index.ts` into `bin/onde`; the generated native compiler then builds Stage2, Stage3, and Stage4. The Node launcher runs Stage0 through `tsx`. Generated stages use Linux x86-64 ELF and run on Linux x86-64 hosts.

## Build the native compiler

Generate `bin/onde` from Stage0 (the output is ignored by Git):

    bun run build:onde

Or invoke the Stage0 seed wrapper directly (including its Thread fallback):

    bun ./stage0/bootstrap-seed.ts ./node_modules/onde/index.ts -o ./bin/onde

## Build a program

    ./bin/onde ./tests/hi.ts -o ./bin/hi.onde
    ./bin/hi.onde

Show CLI usage:

    ./bin/onde --help

The command shape is:

    ./bin/onde <entry.ts> -o <output>

The output option may also be written as `--output`. The current CLI accepts one entry source, one output path, and no additional positional arguments.

Stage0's Bun and Node launchers can also compile a program directly:

    bun ./bin/stage0 ./tests/bootstrap-smoke.ts -o ./onde-stage0-smoke
    npx --yes tsx ./bin/stage0 ./tests/bootstrap-smoke.ts -o ./onde-stage0-smoke

Both Stage0 modes currently emit Linux x86-64 ELF executables, so the output still requires that target to run.

## Tests

Run all four test groups:

    bun run test

Or run a group separately:

    bun run test:unit
    bun run test:parser
    bun run test:compile
    bun run test:codegen

CI checks the native compiler bootstrap and Stage0's seed and recovery paths separately.

## Onde Arena

Install the Bun build with native parser threads once before running Arena locally.

    bunx bun-pr 50409

Arena runs the Onde compiler with `bun-50409 --useJSThreads`. The Bun benchmark targets use the regular `bun` executable.

Run all benchmark cases:

    bun run arena:all

Run the throughput category alone

    bun run arena:throughput

Run a single latency case

    bun arena/arena.ts arena/cases/add-runtime.ts

Arena uses Hyperfine with five warmups and 50 measured runs per target. The latency comparison covers process startup, execution and exit. Throughput cases have a separate table and are excluded from the latency aggregate.

The Int32 multiply-add case performs 10,000,000 dependent updates of `x = (x * 31 + y) | 0`. The same program must print the correct checksum for two different inputs before timing. Arena divides median process time by the iteration count and reports nanoseconds per iteration and millions of iterations per second. One iteration includes the whole update. Startup, input and checksum output are included once per process.

### Latest verified snapshot

[Onde Arena #183](https://github.com/bolawijen/onde/actions/runs/50458555633) ran on commit `44f8b8546fedd7f6036e46e2f9154045465e71d0` on 19 December 2026:

- All **22/22** benchmark cases completed.
- scriptc compiled and ran all Arena cases.
- Native filesystem and readFileSync syscall checks passed.
- In this workload set, Onde was faster than Bun AOT on 22/22 cases; the median per-case ratio of Bun AOT mean time to Onde mean time was **17.50x**.
- scriptc was faster than Onde on `fib.ts` and `loop.ts`; Onde was faster on the other 20 cases.

These results apply to the listed workloads and CI environment.

### Current CI snapshot

[CI #4799](https://github.com/bolawijen/onde/actions/runs/50458555649) ran on the same commit. Unit, parser, compile, and codegen tests passed, as did the Stage0 smoke test. The native source-bootstrap step reported **320 unsupported lowering diagnostics** while compiling the compiler source. Native self-bootstrap remains blocked on compiler-source lowering.

### Repository map

| Path | Purpose |
| --- | --- |
| `bin/onde` | Native compiler executable generated by Stage0; ignored by Git |
| `node_modules/onde` | Source entry compiled by Stage0 to create `bin/onde` |
| `node_modules/parser`, `node_modules/syntax` | Native lexer/parser and syntax kinds |
| `node_modules/compiler`, `node_modules/codegen` | Compiler orchestration, module linking, lowering, machine-code emission, and ELF output |
| `node_modules/global`, `node_modules/fs`, `node_modules/bun` | Builtin API modules exposed to compiled programs |
| `bin/stage0`, `stage0` | Stage0 seed entry and TypeScript syntax adapter |
| `tests` | Unit, parser, compile, and codegen tests |
| `arena` | Runtime benchmark cases and Arena runners |
| `stage0/compiler`, `stage0/lib` | Retained TypeScript fork source and standard-library declarations used by the package's TypeScript API build; distinct from the native Onde compiler backend |
| `docs` | Bootstrap checkpoint and compiler roadmap |

## Project direction

The current implementation focuses on the native Linux x86-64 target. The longer-term architecture aims to share the language frontend and semantic/lowering work across multiple output targets:

- Native machine code.
- JavaScript for browsers.
- JavaScript for Node.js.
- JavaScript for Bun.
- GTK/native UI integration through an explicit native host and renderer.

Svelte is planned as a shared UI authoring path for browser and native OS UI, with separate platform renderers. See [COMPILER_ROADMAP.md](docs/COMPILER_ROADMAP.md) for target status.

## Upstream attribution and license

Onde is a derivative work based on [Microsoft TypeScript](https://github.com/microsoft/TypeScript), originally licensed under the [Apache License, Version 2.0](LICENSE.txt).

- **Original project:** TypeScript by Microsoft Corporation.
- **Fork checkpoint:** TypeScript 6.0.3, before active compiler development transitioned to [typescript-go](https://github.com/microsoft/typescript-go).
- **Disclaimer:** Onde is an independent open-source project and is not affiliated with, sponsored by, or endorsed by Microsoft Corporation. TypeScript is a registered trademark of Microsoft Corporation.

Original copyright notices and third-party notices are preserved in [LICENSE.txt](LICENSE.txt), [NOTICE](NOTICE), and [ThirdPartyNoticeText.txt](ThirdPartyNoticeText.txt).

## License

Apache License, Version 2.0. See [LICENSE.txt](LICENSE.txt) and [NOTICE](NOTICE).
