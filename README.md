# Onde

Onde is an experimental TypeScript-like language compiler. Its current compiler path uses Onde's own lexer/parser and AST tables, lowers supported source constructs to x86-64 machine code, and writes Linux ELF executables.

The project is **not self-hosting yet**. The native compiler can build and run supported programs, but compiling the compiler's own source still encounters unsupported lowering constructs. See the [bootstrap checkpoint](docs/BOOTSTRAP.md) for the current verified status and [compiler roadmap](docs/COMPILER_ROADMAP.md) for the implementation plan.

## Current scope

- **Frontend:** Onde's native lexer/parser and byte-backed AST tables. The main compiler path does not invoke the retained TypeScript parser.
- **Module handling:** source-relative module resolution, dependency graph construction, and native import/linking support for the implemented subset.
- **Backend:** direct x86-64 instruction emission and Linux ELF output, with code and writable data placed in separate segments.
- **Builtins:** compiler-provided modules for arrays, typed arrays, buffers, collections, Math, TextEncoder, console, filesystem, path, process, and Bun APIs, subject to the implemented call shapes.
- **CLI:** the current command is `build`. Watch mode, a project test command, JavaScript output, and GTK/native UI output are future work.

The produced executable currently targets **Linux x86-64**. The compiler launcher itself is a Bun script; the generated program is a native ELF executable.

## Requirements

- [Bun](https://bun.sh/) to run the compiler and project scripts.
- Node.js and `npx` to run Stage0 through `tsx` (`bun ./bin/stage0` also works).
- Linux x86-64 to execute the generated ELF programs.

## Bootstrap

Run the source bootstrap with Bun directly, or invoke the same TypeScript orchestration through either package runner:

    bun run bootstrap
    bunx tsx ./stage0/bootstrap.ts
    npx --yes tsx ./stage0/bootstrap.ts

The `bunx` and `npx` forms use `tsx` to run the orchestration script. **Bun must still be installed and available on `PATH`**, because Stage0's seed compiler and current CLI use Bun APIs. The current generated native stages are Linux x86-64 ELF executables, so executing the complete bootstrap is still limited to Linux x86-64; Windows PE/COFF and macOS Mach-O backends are not implemented yet.

## Build a program

    bun ./bin/onde build ./tests/hi.ts -o bin/hi.onde
    ./bin/hi.onde

Show CLI usage:

    bun ./bin/onde --help

The command shape is:

    onde build <entry.ts> -o <output>

The output option may also be written as `--output`. The current CLI accepts one entry source, one output path, and no additional positional arguments.

Stage0 is the compatibility/seed path for Onde. Its Bun and Node launchers are for Onde bootstrap and smoke work:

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

CI checks the main native compiler bootstrap and both Stage0 entry modes separately. `bin/stage0` (default) adapts the TypeScript parser AST to Onde's packed `AstTable` and delegates lowering and ELF emission to the current `node_modules/codegen`; `bin/stage0 --legacy` uses the older TypeScript-AST walker and legacy backend. Neither Stage0 smoke test proves that the main native compiler can compile its own source.

## Onde Arena

Run all benchmark cases:

    bun run arena:all

Run a single case:

    bun arena/arena.ts arena/cases/fib.ts

Arena compares Onde with available runtimes and compilers. It records warm execution timings, cold start, resource usage, and executable size. The current workflow uses Hyperfine with five warmups and 50 measured runs per target; timings include process startup, so small cases are not pure steady-state throughput measurements.

### Latest verified snapshot

[Onde Arena #183](https://github.com/bolawijen/onde/actions/runs/50458555633) ran on commit `44f8b8546fedd7f6036e46e2f9154045465e71d0` on 19 December 2026:

- All **22/22** benchmark cases completed.
- scriptc compiled and ran all Arena cases.
- Native filesystem and readFileSync syscall checks passed.
- In this workload set, Onde was faster than Bun AOT on 22/22 cases; the median per-case ratio of Bun AOT mean time to Onde mean time was **17.50x**.
- scriptc was faster than Onde on `fib.ts` and `loop.ts`; Onde was faster on the other 20 cases.

These are results for the listed workloads and CI environment, not a claim that every program or workload is faster.

### Current CI snapshot

[CI #4799](https://github.com/bolawijen/onde/actions/runs/50458555649) ran on the same commit. Unit, parser, compile, and codegen tests passed, as did the Stage0 smoke test. The native source-bootstrap step failed with **320 unsupported lowering diagnostics** while trying to compile the compiler source. The compiler is therefore not yet self-hosting.

## Repository map

| Path | Purpose |
| --- | --- |
| `bin/onde` | Bun-launched entry point for the current Onde CLI |
| `node_modules/onde` | Current CLI implementation |
| `node_modules/parser`, `node_modules/ast`, `node_modules/syntax` | Native lexer/parser, AST tables, and syntax kinds |
| `node_modules/compiler`, `node_modules/codegen` | Compiler orchestration, module linking, lowering, machine-code emission, and ELF output |
| `node_modules/global`, `node_modules/fs`, `node_modules/bun` | Builtin API modules exposed to compiled programs |
| `stage0/compat`, `bin/stage0` | TypeScript-parser compatibility bridge into current native codegen; `--legacy` selects the older backend |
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

Svelte is planned as a shared UI authoring path for browser and native OS UI, with separate platform renderers. These targets are roadmap items, not current compiler capabilities. See [COMPILER_ROADMAP.md](docs/COMPILER_ROADMAP.md).

## Upstream attribution and license

Onde is a derivative work based on [Microsoft TypeScript](https://github.com/microsoft/TypeScript), originally licensed under the [Apache License, Version 2.0](LICENSE.txt).

- **Original project:** TypeScript by Microsoft Corporation.
- **Fork checkpoint:** TypeScript 6.0.3, before active compiler development transitioned to [typescript-go](https://github.com/microsoft/typescript-go).
- **Disclaimer:** Onde is an independent open-source project and is not affiliated with, sponsored by, or endorsed by Microsoft Corporation. TypeScript is a registered trademark of Microsoft Corporation.

Original copyright notices and third-party notices are preserved in [LICENSE.txt](LICENSE.txt), [NOTICE](NOTICE), and [ThirdPartyNoticeText.txt](ThirdPartyNoticeText.txt).

## License

Apache License, Version 2.0. See [LICENSE.txt](LICENSE.txt) and [NOTICE](NOTICE).
