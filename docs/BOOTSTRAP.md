# Native compiler bootstrap checkpoint

This document tracks whether the current Onde compiler can compile its own source and rebuild itself. It is intentionally separate from the Stage0 smoke test and from runtime benchmark results.

## Verified status — 19 December 2026

**Current branch:** `feat/native-compiler`  
**Inspected revision:** `44f8b8546fedd7f6036e46e2f9154045465e71d0`  
**CI:** [run #4799](https://github.com/bolawijen/onde/actions/runs/50458555649)  
**Arena:** [run #183](https://github.com/bolawijen/onde/actions/runs/50458555633)

| Gate | Result on this revision |
| --- | --- |
| Unit tests | Pass |
| Parser tests | Pass |
| Compile tests | Pass |
| Codegen tests | Pass |
| Legacy Stage0 compile-and-run smoke test | Pass |
| Native source bootstrap | **Blocked** |
| Stage 2 / Stage 3 / Stage 4 rebuild and fixed-point check | Pending |
| Arena benchmark | Pass, 22/22 cases |

The CI failure occurs in the first native bootstrap build. The main compiler attempts to compile `node_modules/onde/index.ts` and reports **320 unsupported lowering diagnostics** across binary expressions, calls, conditional expressions, property access, control-flow conditions, and throw propagation. Grouping those events by shared root cause remains pending.

The ordinary test suites pass their covered contracts. Compiler source still contains constructs the native lowering cannot handle.

## Compiler paths in the repository

### Main Onde compiler

The current CLI path is:

1. `bin/onde` launches the CLI with Bun.
2. `node_modules/onde/index.ts` parses the `build` command.
3. `node_modules/compiler/index.ts` reads the entry source and resolves its module graph.
4. `node_modules/parser/source.ts` parses source with Onde's own lexer/parser into an `AstTable`.
5. `node_modules/codegen` links supported imports, lowers syntax, emits x86-64 instructions, and prepares ELF data/relocations.
6. The compiler writes a Linux x86-64 ELF executable.

The main path uses Onde's parser and lowering pipeline.

### Stage0 and the legacy compiler boundary

Stage0 currently has three distinct pieces:

1. **Stage0 seed path:** `bin/stage0` parses each source file and supplies token kinds and UTF-8 byte ranges through `ParseContext`. The shared module graph and instruction reader emit Linux x86-64 ELF output.
2. **Recovery backend:** `bin/stage0 --legacy` uses `zimmerframe.ts`, the retained Stage0 lowering modules, and the ELF writer as a recovery path while native bootstrap is blocked.
3. **TypeScript fork and declarations:** `stage0/compiler` and `stage0/lib` provide the package's TypeScript compiler API and library declarations. They are a separate product surface from Onde's native backend.

The main `bin/onde` path emits Linux x86-64 ELF executables for its supported source subset. Building the compiler source into a working, reproducible compiler binary remains the blocked bootstrap gate.

Stage0 smoke tests validate the selected seed or recovery path. Native self-hosting has separate bootstrap gates.

## Retirement boundary: what may be removed

Retire Stage0 modules by responsibility:

- **Keep the TypeScript fork/API surface** (`stage0/compiler`, `stage0/lib`, and the `build:typescript-api` package script) as a separate product surface.
- **Keep Stage0 focused on bootstrapping Onde.** Its seed and recovery paths remain until native compiler-source build, execution, rebuild, fixed-point verification, and regression tests pass.
- **Retire recovery code after dependency review.** Check imports, tests, scripts, package outputs, and CI consumers before removing a Stage0 module.

Retire recovery code after the native compiler builds and runs compiler source, rebuilds to the documented fixed point, and passes the regression suite on the same revision.

Mark recovery code deprecated before removing it when that helps downstream users plan the transition.

## Bootstrap procedure

The command is:

    bun run bootstrap

The bootstrap script in `node_modules/codegen/bootstrap.ts` uses the current CLI to:

1. Build the compiler source into a Stage 2 executable.
2. Use Stage 2 to compile and run an ordinary smoke program.
3. Use Stage 2 to compile the compiler again, producing Stage 3.
4. Use Stage 3 to compile and run the smoke program.
5. Use Stage 3 to compile the compiler again, producing Stage 4.
6. Compare Stage 3 and Stage 4 byte-for-byte to verify that the compiler has reached a fixed point.

The current revision fails at step 1. No Stage 2 artifact is validated, and no rebuild/fixed-point claim can be made.

## Priority blockers

Work in dependency order. Re-scan diagnostics on the current revision after each foundational improvement and record counts with their revision.

1. **Complete compiler-source lowering.** Classify and reduce the 320 diagnostics by shared root cause. Prioritize expressions and control flow exercised throughout the compiler: binary and conditional expressions, calls and arguments, property access, conditions, and throw/error paths.
2. **Preserve module and symbol identity.** Ensure source-relative resolution, transitive dependencies, cycles, imported aliases, and type-only erasure continue to work while more compiler modules are added to the bootstrap graph.
3. **Complete storage and function-frame integration.** Keep global data, local stack slots, virtual values, physical registers, and spills distinct. Verify nested scopes, calls, branches, loops, and register pressure end-to-end.
4. **Integrate register allocation into production lowering.** The linear-scan allocator currently analyzes caller-supplied use/def records and CFG blocks. Production lowering will use the resulting register and spill locations when the emitter consumes them.
5. **Close runtime and host contracts.** Support or explicitly reject the source-loading, filesystem, process, argv, builtin, and output operations needed by compiler source.

Group diagnostics by shared root cause while working through these areas.

## Acceptance criteria

The native bootstrap milestone is complete only when all of the following pass on the same commit:

1. The Bun-launched current CLI builds a working executable from the compiler source.
2. The produced executable runs and builds the smoke program with the expected output and exit status.
3. The produced compiler builds the compiler source again.
4. The next compiler can repeat the same build and smoke checks.
5. Stage 3 and Stage 4 artifacts are byte-for-byte identical, or a documented deterministic equivalence check replaces that requirement.
6. All unit, parser, compile, and codegen regression tests pass.
7. The bootstrap path uses the native parser implementation.

Native bootstrap also requires compiler-source rebuild and fixed-point checks alongside regression coverage.

## Arena is a separate gate

Arena [#183](https://github.com/bolawijen/onde/actions/runs/50458555633) passed on this revision with 22/22 benchmark cases. It also passed the scriptc build/runtime sweep and the native filesystem syscall checks.

Arena verifies generated-program behavior and measures selected workloads. Bootstrap acceptance separately checks compiler-source rebuild and fixed-point output.
