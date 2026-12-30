# Onde Compiler Design

## Core direction

Onde is being developed as a self-hosted, multi-target compiler. The native path is deliberately direct: source bytes are read by the Onde lexer/parser and translated into target instructions as parsing advances. It does not retain a TypeScript AST or introduce a general-purpose IR between parsing and code generation.

Control-flow, symbol, relocation, and use/def tables are compiler metadata. They support direct code generation, patching, and analysis; they are not a second executable representation of the source program.

## Native build path

1. `bin/onde` starts `node_modules/onde/index.ts`; the CLI validates the entry and output paths.
2. `compiler/index.ts` creates one `CompileContext`, configures builtins, and starts `parseModuleGraph`.
3. Parser tasks read source files, validate byte-oriented syntax, and scan imports, re-exports, and public names.
4. The coordinator resolves supported source-relative imports, assigns integer source IDs, and schedules dependency waves.
5. Each source task is passed directly to the host's `Thread(fn, ...args)` API and joined through `asyncJoin()`. The compiler has no Worker fallback; Stage0 alone installs its Worker shim when bootstrapping on a host without Thread.
6. `moduleOrder` visits dependencies before importers; `compileSource` walks module statements and parses directly into target instructions.
7. Parsing invokes focused `codegen/*` operations. `CompileContext` accumulates instruction bytes, data bytes, symbols, function metadata, and patch locations.
8. `finishBuild` validates diagnostics, patches data references, and writes a Linux x86-64 ELF image.

Code generation remains ordered because modules share one `CompileContext` and its instruction, intern, symbol, and relocation tables.

## Frontend and module ownership

- The native frontend reads UTF-8 `Bytes`; `ParseContext.index` is a byte offset.
- `eat(parseCtx)` is the token-consumption boundary. It scans source bytes in the native path and can consume pre-tokenized kind/start/end columns supplied by Stage0.
- A `ParseContext` belongs to one source file or parser worker. Child parsers do not share mutable cursor state with their importer.
- Imports, exports, and re-exports are stored in parallel columns indexed by integer source IDs. The linker resolves supported aliases and namespace bindings before module compilation.
- Current module resolution is source-relative. Bare package imports are not yet a supported contract.

## Compiler data and storage

`CompileContext` owns the current build. Its metadata is predominantly structure-of-arrays: identifier identity, kinds, values, modifiers, code offsets, function parameters, imports, object properties, and patch locations occupy aligned columns. Interned names are distinct from identifier rows; binding identity is distinct from global data offsets, local slots, registers, and spill slots.

Function frames have disjoint ranges for saved registers, local storage, control-flow state, and spills. Local addresses are rbp-relative, and frame construction preserves the System V x86-64 stack-alignment contract.

The register allocator has flat CSR-like input columns for blocks, edges, instruction uses, and definitions. Liveness and linear-scan routines are testable. Production binding allocation is still conservative: it assigns synthetic whole-function lifetimes instead of deriving live ranges from the production control-flow graph.

## Native backend and runtime boundary

The current backend writes x86-64 instructions and Linux ELF. The image separates RX code from RW data and marks the process stack non-executable. Data references are patched as absolute 32-bit addresses; the writer rejects images outside that address range. Every `for`, `while`, and `do-while` backedge atomically spends from one process-wide budget of 100 million iterations; exhaustion exits with status 124.

Builtin modules are assembled in `global/`, `fs/`, and `bun/`. Their registered functions currently receive compiler arguments plus `CompileContext`, coupling builtin behavior to the native compiler backend. Additional targets need target-owned host/runtime contracts rather than parser-level special cases for host APIs.

## Stage0 boundary

Stage0 is a seed and compatibility layer, not the main native frontend. Its adapter uses the retained TypeScript parser/scanner to produce Onde token-kind and UTF-8 byte-span columns, then calls the shared compiler path. When Bun's shared-memory `Thread` API is unavailable, `stage0/bootstrap-seed.ts` installs `stage0/thread-shim.ts` in the seed compiler process. The shim uses the existing Worker parser worker; no selfhost compiler module imports or references it. This keeps Stage0 bootstrap parallel without changing code generation or the ELF backend. `bin/stage0 --legacy` retains a recovery backend while native bootstrap is incomplete.

The retained TypeScript compiler and library declarations are a separate package/API surface. The main `bin/onde` compiler is launched by Bun and currently emits Linux x86-64 ELF.

## Design debt visible in the source

- `ParseContext` is still declared in both `parser/context.ts` and `parser/lexer.ts`; canonical ownership is unfinished.
- `compiler/instruction.ts` is over 1,400 lines and combines several source-reading responsibilities. Source-shape decisions belong in focused `compiler/*` modules; machine, storage, layout, and patch operations belong in `codegen/*`.
- SoA dominates the compiler tables but is not universal; maps, sets, nested arrays, and callback stacks remain.
- Production register allocation does not yet consume CFG-derived liveness.
- Parser parallelism uses the host Thread API directly; the old Worker protocol is isolated to the Stage0 bootstrap shim.
- Builtin registration is coupled to `CompileContext`; target selection and host services do not yet have a stable boundary.
- ELF data references currently have an absolute imm32 address limit.

## Invariants to preserve

- Keep native parsing byte-oriented and AST-free.
- Keep direct source-to-instruction generation; do not add a generic IR.
- Keep one mutable `ParseContext` per source file.
- Keep parallel metadata columns index-aligned and use integer source IDs for module edges.
- Keep intern IDs, identifier IDs, storage locations, virtual values, physical registers, and spills distinct.
- Keep compiler symbol tables out of `global/`; that directory contains exposed runtime modules.
- Preserve every existing test case. When moving tests, keep their assertions and separate unrelated syntax scenarios.
- Keep code-generation responsibilities in `codegen/*`; avoid catch-all files and names built around `emitX`, `lowerX`, `XLowering`, or an `api` prefix.
