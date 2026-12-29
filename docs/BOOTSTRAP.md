# Compiler bootstrap checkpoint

This document tracks whether the current Onde compiler can compile its own source and rebuild itself. It is intentionally separate from the Stage0 smoke test and from runtime benchmark results.

## Verified status — 29 December 2026

**Current branch:** `selfhost`

**Inspected revision:** `2a876357`

| Gate | Result on this revision |
| --- | --- |
| Stage0 smoke build and execution through Bun | Pass |
| Stage0 smoke build and execution through Node/tsx | Pass |
| Unit suite | 88 pass, 0 fail |
| Parser suite | 18 pass, 0 fail |
| Compile suite | 420 pass, 75 fail, 2 errors (495 tests) |
| Codegen suite | 151 pass, 91 fail, 36 errors (242 tests) |
| Compiler-source bootstrap | **Stops at `export class Bytes`** |
| Stage 2 / Stage 3 / Stage 4 rebuild and fixed-point check | Pending |

The Stage0 smoke gates were rerun on `2a876357`; both generated executables printed the expected output. The suite counts were rerun on the same revision. The bootstrap command was also rerun: source compilation still stops on token 86 (`ClassKeyword`) at the exported `Bytes` class, before Stage 2 is produced.

On `11e47e60`, the focused object-layout and object-spread tests passed 34/34 after nested runtime spreads stopped claiming a child layout.

## Compiler paths in the repository

### Main Onde compiler

The current CLI path is:

1. `bin/onde` launches the main CLI with Bun.
2. `node_modules/onde/index.ts` reads the entry source and output path directly.
3. `node_modules/compiler/index.ts` reads the entry source and resolves its module graph.
4. `node_modules/parser` tokenizes and feeds `ParseContext` to the selfhost instruction reader.
5. `node_modules/codegen` links supported imports, lowers source, emits x86-64 instructions, and prepares ELF data/relocations.
6. The compiler writes a Linux x86-64 ELF executable.

The main path uses Onde's parser and lowering pipeline.

### Stage0 and the legacy compiler boundary

Stage0 currently has three distinct pieces:

1. **Stage0 seed path:** `bin/stage0` runs under Bun or Node/tsx. `stage0/parse.ts` walks Stage0 parser output and adapts token kinds and UTF-8 byte spans into `ParseContext`. The shared module graph and selfhost codegen emit Linux x86-64 ELF output.
2. **Recovery backend:** `bin/stage0 --legacy` uses `zimmerframe.ts`, the retained Stage0 lowering modules, and the ELF writer as a recovery path while compiler bootstrap is blocked.
3. **TypeScript fork and declarations:** `stage0/compiler` and `stage0/lib` provide the package's TypeScript compiler API and library declarations. They are a separate product surface from Onde's native backend.

The main `bin/onde` path emits Linux x86-64 ELF executables for its supported source subset. Its full source-bootstrap probe reaches `export class Bytes` and stops because class declarations are not lowered yet. Stage0 smoke portability does not establish compiler-source rebuild or fixed-point support; both remain open.

Stage0 smoke tests validate the selected seed or recovery path on Bun and Node/tsx. Native self-hosting has separate bootstrap gates, and the main `bin/onde` seed compiler still runs through Bun.

## Retirement boundary: what may be removed

Retire Stage0 modules by responsibility:

- **Keep the TypeScript fork/API surface** (`stage0/compiler`, `stage0/lib`, and the `build:typescript-api` package script) as a separate product surface.
- **Keep Stage0 focused on bootstrapping Onde.** Its seed and recovery paths remain until compiler-source build, execution, rebuild, fixed-point verification, and regression tests pass.
- **Retire recovery code after dependency review.** Check imports, tests, scripts, package outputs, and CI consumers before removing a Stage0 module.

Retire recovery code after the compiler builds and runs its own source, rebuilds to the documented fixed point, and passes the regression suite on the same revision.

Mark recovery code deprecated before removing it when that helps downstream users plan the transition.

## Bootstrap procedure

The command is:

    bun run bootstrap

The bootstrap script in `stage0/bootstrap.ts` uses the current CLI to:

1. Build the compiler source into a Stage 2 executable.
2. Use Stage 2 to compile and run an ordinary smoke program.
3. Use Stage 2 to compile the compiler again, producing Stage 3.
4. Use Stage 3 to compile and run the smoke program.
5. Use Stage 3 to compile the compiler again, producing Stage 4.
6. Compare Stage 3 and Stage 4 byte-for-byte to verify that the compiler has reached a fixed point.

Intermediate executables are written beneath `stage0/.onde-bootstrap-*` in the workspace.

The current revision fails at step 1 on the exported `Bytes` class. No Stage 2 artifact is validated, and no rebuild/fixed-point claim can be made.

## Priority blockers

Work in dependency order. Re-scan diagnostics on the current revision after each foundational improvement and record counts with their revision.

1. **Lower class declarations and instances.** The first current bootstrap failure is `export class Bytes`. Its constructor, fields, methods, `new` calls, and instance checks are used throughout the compiler source.
2. **Preserve module and symbol identity.** Ensure source-relative resolution, transitive dependencies, cycles, imported aliases, and type-only erasure continue to work while more compiler modules are added to the bootstrap graph.
3. **Integrate storage and function frames.** Keep global data, local stack slots, return values, calls, branches, and spills valid as more source constructs are lowered.
4. **Close runtime and host contracts.** Support the source-loading, filesystem, process, argv, builtin, and output operations needed by compiler source.

Group diagnostics by shared root cause while working through these areas.

## Acceptance criteria

The compiler bootstrap milestone is complete only when all of the following pass on the same commit:

1. The `bin/onde` launcher builds a working executable from the compiler source.
2. The produced executable runs and builds the smoke program with the expected output and exit status.
3. The produced compiler builds the compiler source again.
4. The next compiler can repeat the same build and smoke checks.
5. Stage 3 and Stage 4 artifacts are byte-for-byte identical, or a documented deterministic equivalence check replaces that requirement.
6. All unit, parser, compile, and codegen regression tests pass.
7. The bootstrap path uses the Onde parser implementation.

Native bootstrap also requires compiler-source rebuild and fixed-point checks alongside regression coverage.

## Arena is a separate gate

The previously recorded 22/22 Arena result belongs to an earlier revision and does not verify `f6248d0d`. Re-run Arena on the current revision for a current result.

Arena verifies generated-program behavior and measures selected workloads. Bootstrap acceptance separately checks compiler-source rebuild and fixed-point output.
