# Compiler bootstrap checkpoint

This document tracks native compiler-source self-hosting separately from Stage0 smoke tests and Arena performance.

## Latest inspected state — 30 December 2026

**Branch:** `selfhost`

**Inspected revision:** `284f73a3d34f2c798da7a8149497768a6e91a4ba`

### CI #6258

[CI #6258](https://github.com/bolawijen/onde/actions/runs/52695722562) completed with a bootstrap failure. Before bootstrap, it reported:

| Gate | Result |
| --- | --- |
| Unit, parser, compile, and codegen suites | **560 pass, 0 fail** across 117 files |
| Arena syntax-isolation preflight | **30 isolated cases passed** |
| Default Stage0 smoke build and execution | Pass |
| Legacy Stage0 smoke build and execution | Pass |
| Main native compiler-source bootstrap | Failed on an unsupported binary operation |
| Stage2 / Stage3 / Stage4 rebuild and fixed-point check | Pending |

Bootstrap stops at `compiler/instruction.ts:556–558` with `SyntaxError: unsupported binary operation`. The call stack reaches `readValue` while compiling a function body in compiler source. The exact operator and operand combination must be identified from the surrounding source before implementing support; the diagnostic alone does not establish which operation is missing.

This revision advances beyond two earlier bootstrap blockers:
- `0fb7f591`: unresolved `parseCtx.index` property in `compiler/instruction.ts:1157`.
- `3d4ba22`: added field-kind metadata for `ParseContext`, advancing bootstrap to a parser statement error in `parser/lexer.ts`.
- `284f73a`: rewrote parser cursor updates as explicit assignments; bootstrap now reaches the binary-expression path.

## Main compiler path

1. `bin/onde` launches the CLI in `node_modules/onde`.
2. `node_modules/compiler/index.ts` creates a `CompileContext` and starts `parseModuleGraph`.
3. Native parser workers read source bytes, validate syntax, and scan module imports and exports.
4. The module graph is ordered dependency-first.
5. `compileSource` and the direct instruction reader parse each module into x86-64 instructions and patch metadata.
6. The ELF writer patches data addresses and writes the executable.

## Stage0 and recovery paths

- Default Stage0 adapts retained TypeScript parser/scanner output into Onde token-kind and UTF-8 byte-span columns, then uses the shared compiler.
- `bin/stage0 --legacy` retains the recovery backend while native compiler bootstrap is blocked.
- `stage0/compiler` and `stage0/lib` are retained TypeScript compiler/API and declarations, separate from Onde's native backend.

Stage0 smoke success does not prove native self-hosting. Main compiler-source build, execution, rebuild, fixed point, and regression tests are separate gates.

## Bootstrap sequence

Run:

    bun run bootstrap

The driver builds compiler source into Stage2, runs a smoke program with Stage2, asks Stage2 to build Stage3, runs the same smoke program with Stage3, asks Stage3 to build Stage4, and compares Stage3 and Stage4 byte-for-byte.

No validated Stage2 artifact has been produced on the inspected revision.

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
