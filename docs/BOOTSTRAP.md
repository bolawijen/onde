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
| Stage 2 / Stage 3 / Stage 4 rebuild and fixed-point check | Not reached |
| Arena benchmark | Pass, 22/22 cases |

The CI failure occurs in the first native bootstrap build. The main compiler attempts to compile `node_modules/onde/index.ts` and reports **320 unsupported lowering diagnostics**. The diagnostics include unsupported binary expressions, calls, conditional expressions, property access, control-flow conditions, and throw propagation in compiler source. This is a count of diagnostic events, not a count of unique syntax kinds or independent root causes.

The ordinary test suites passing means their tested contracts pass; it does not mean the compiler can yet lower every construct used by its own implementation.

## Compiler paths in the repository

### Main Onde compiler

The current CLI path is:

1. `bin/onde` launches the CLI with Bun.
2. `node_modules/onde/index.ts` parses the `build` command.
3. `node_modules/compiler/index.ts` reads the entry source and resolves its module graph.
4. `node_modules/parser/source.ts` parses source with Onde's own lexer/parser into an `AstTable`.
5. `node_modules/codegen` links supported imports, lowers syntax, emits x86-64 instructions, and prepares ELF data/relocations.
6. The compiler writes a Linux x86-64 ELF executable.

The main path uses Onde's parser, not the TypeScript parser adapter.

### Retained Stage0 path

`bin/stage0` launches `stage0/stage0.ts`. That path calls `typescript.createSourceFile` and walks the TypeScript AST. CI smoke-tests this retained implementation separately.

Stage0 passing is useful evidence that the legacy path remains available. It is **not** evidence that the main Onde parser is self-hosting, and it does not satisfy the native bootstrap milestone.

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

Work in dependency order. Re-scan the diagnostics on the current revision after each foundational improvement; do not carry old diagnostic counts forward as current facts.

1. **Complete compiler-source lowering.** Classify and reduce the 320 diagnostics by shared root cause. Prioritize expressions and control flow exercised throughout the compiler: binary and conditional expressions, calls and arguments, property access, conditions, and throw/error paths.
2. **Preserve module and symbol identity.** Ensure source-relative resolution, transitive dependencies, cycles, imported aliases, and type-only erasure continue to work while more compiler modules are added to the bootstrap graph.
3. **Complete storage and function-frame integration.** Keep global data, local stack slots, virtual values, physical registers, and spills distinct. Verify nested scopes, calls, branches, loops, and register pressure end-to-end.
4. **Integrate register allocation into production lowering.** The current linear-scan allocator is a standalone module over caller-supplied use/def records and CFG blocks. Production lowering still uses its direct-register path; the allocator must not be described as integrated until emitted code consumes its register and spill locations.
5. **Close runtime and host contracts.** Support or explicitly reject the source-loading, filesystem, process, argv, builtin, and output operations needed by compiler source.

These are work areas, not a claim that each diagnostic is an independent bug.

## Acceptance criteria

The native bootstrap milestone is complete only when all of the following pass on the same commit:

1. The Bun-launched current CLI builds a working executable from the compiler source.
2. The produced executable runs and builds the smoke program with the expected output and exit status.
3. The produced compiler builds the compiler source again.
4. The next compiler can repeat the same build and smoke checks.
5. Stage 3 and Stage 4 artifacts are byte-for-byte identical, or a documented deterministic equivalence check replaces that requirement.
6. All unit, parser, compile, and codegen regression tests pass.
7. The bootstrap path does not rely on the retained TypeScript parser implementation.

A green unit-test suite, Stage0 smoke test, successful ELF file creation, or successful Arena benchmark is not by itself proof of native bootstrap.

## Arena is a separate gate

Arena [#183](https://github.com/bolawijen/onde/actions/runs/50458555633) passed on this revision with 22/22 benchmark cases. It also passed the scriptc build/runtime sweep and the native filesystem syscall checks.

Arena verifies generated-program behavior and measures selected workloads. It does not compile the compiler source to a fixed point, so it cannot replace the bootstrap acceptance criteria above.
