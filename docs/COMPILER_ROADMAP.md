# Onde Compiler Roadmap

This roadmap follows the implemented source structure in [COMPILER_DESIGN.md](./COMPILER_DESIGN.md). Self-hosting status is tracked separately in [BOOTSTRAP.md](./BOOTSTRAP.md).

## Objective and constraints

Build a self-hosted compiler with one byte-oriented frontend and shared language semantics. Keep target instruction generation and host/runtime interfaces separate. Linux x86-64 is the first native target.

- Native parsing remains AST-free and feeds direct target instruction generation; no general-purpose IR is planned.
- Keep SoA tables for compiler metadata where they improve layout and traversal. Preserve aligned indices and integer source IDs.
- Keep compiler symbols out of `global/`; runtime modules belong there.
- Preserve every existing test case and assertion. Keep distinct syntax scenarios isolated.
- Split by responsibility rather than growing catch-all files. Target at most 100 lines per source file where practical, without creating trivial wrappers.
- Use responsibility-based names; avoid `emitX`, `lowerX`, `XLowering`, and `api` prefixes.

## Current architecture

| Layer | Current implementation |
| --- | --- |
| CLI | `bin/onde` → `node_modules/onde`; one entry and output path |
| Frontend | Native UTF-8 byte lexer and direct source reader in `parser/` and `compiler/` |
| Module graph | Per-source parser workers; source-relative imports and supported exports, aliases, namespaces, and re-exports |
| Compiler state | Shared `CompileContext` with aligned identifier, function, data, object, import, and patch columns |
| Code generation | Direct x86-64 instruction writing in `codegen/`; no retained source IR |
| Output | Linux x86-64 ELF with RX code, RW data, and non-executable stack |
| Seed | Stage0 TypeScript token adapter feeding shared selfhost compiler/codegen; bootstrap-only Thread shim |
| Runtime | Builtins in `global/`, `fs/`, and `bun/`; currently coupled to native compile state |
| Other targets | Browser, Node, Bun JavaScript, and GTK/native UI are planned, not implemented |

## Execution order

### P0 — Advance native compiler bootstrap

Historical bootstrap work fixed the earlier `parseCtx.index`, parser cursor, and unsupported-expression blockers recorded in CI #6255–#6258. The Stage0 compatibility frontend has since been simplified: its TypeScript parser/scanner only adapts syntax into the Onde byte-oriented `ParseContext`; all module resolution, global registration, argument processing, code generation, and ELF writing now use the shared selfhost implementation. The duplicate Stage0 AST/codegen backend, `stage0/plugins/`, `stage0/plugin.ts`, and the `--legacy` CLI path have been removed.

Work:
1. Trace the unsupported expression to its exact operator and operand forms in compiler source; determine whether the missing piece is operator recognition, operand classification, or a code-generation operation.
2. Add the smallest focused support needed for that source construct, with isolated syntax coverage and no unrelated cases combined.
3. Keep scalar, byte-buffer, and array ParseContext field reads/writes covered by focused tests.
4. Re-run unit, parser, compile, codegen, Arena isolation, and full bootstrap after each foundational fix.
5. Keep diagnostics attached to the originating source position and avoid masking child-expression failures.
6. Once Stage2 builds, verify Stage2 execution, Stage2→Stage3 rebuild, Stage3→Stage4 rebuild, smoke output, and byte-for-byte fixed-point output.
7. Record exact passing commit and results in `BOOTSTRAP.md`.

**Latest verified CI on `97eda5b`:** selfhost TypeScript-import check passes; Arena syntax isolation passes; unit tests 118/118 and parser tests 33/33 pass; codegen tests 350/379 pass (29 fail); compile tests 628/660 pass (32 fail). The four focused Stage0 shared-codegen tests pass. Full bootstrap remains blocked by `update to an undeclared variable` in the loop-counter path. The Stage0 smoke workflow step was skipped because earlier suites failed; it has been updated to test only the shared codegen path.  
[CI run](https://github.com/bolawijen/onde/actions/runs/52824866592)

**Exit gate:** Stage2, Stage3, Stage4, and fixed-point checks pass on one revision; all regression suites pass on that same revision; the main path uses the Onde parser.

### P1 — Stabilize parser and compiler ownership

1. Make `parser/context.ts` the only owner of `ParseContext`; lexer and parser modules import the shared type.
2. Keep mutable cursor, token, scanner, and module-scan state in that per-file context.
3. Split `compiler/instruction.ts` by source responsibility. Keep source-shape decisions in `compiler/*`; put machine operations, object layouts, calls, register work, frames, and patching in focused `codegen/*` files.
4. Keep `addInstructs` as a narrow source-dispatch boundary, not a home for unrelated machine operations.
5. Split large cohesive modules progressively, aiming for the 100-line file limit where practical.
6. Keep identity tables in compiler/symbol ownership modules; `global/` remains the runtime module surface.
7. Move tests without losing any case or assertion; never combine independent syntax scenarios.

**Exit gate:** one parser-context definition, clear compiler/codegen ownership, preserved test inventory, isolated syntax cases, and all suites green.

### P2 — Make production storage and allocation CFG-aware

1. Keep binding IDs, intern IDs, local slots, control-flow slots, virtual values, physical registers, and spill slots distinct.
2. Record flat basic-block, successor, instruction-use, and instruction-definition columns as direct code generation proceeds. These columns are analysis metadata, not an executable IR.
3. Run fixed-point liveness over the actual production control-flow graph, not synthetic whole-function intervals.
4. Feed resulting live intervals to linear scan and make value locations explicit at reads and writes.
5. Place spill stores/reloads at definitions and uses; size frames from actual locals, control-flow state, and spills.
6. Validate correctness across calls, branches, loops, joins, nested scopes, objects, arrays, and exception paths.

**Exit gate:** production allocation consumes CFG-derived liveness, and generated pressure tests pass with spills and control-flow joins.

### P3 — Close native language, module, and host semantics

1. Expand syntax based on compiler-source needs and real programs.
2. Specify import/export identity, aliases, namespace imports, re-exports, cycles, type-only erasure, and package resolution.
3. Keep source-relative resolution as the current contract until package resolution has explicit rules and tests.
4. Define stable object, array, typed-array, byte-buffer, string, and memory layouts.
5. Specify builtin behavior and accepted call shapes; test supported and rejected forms independently.
6. Put filesystem, process, argv, environment, clocks, memory services, and executable output behind host/runtime contracts.
7. Decouple builtin registration from the native `CompileContext` before adding another backend.
8. Extend native relocation/addressing beyond the current absolute imm32 range before claiming support for large images.
9. Define target-side `async`, `await`, and `Promise` semantics separately from the host Bun runtime. Specify Promise construction/chaining/settlement, rejection propagation, scheduling, await continuations, top-level await, and interaction with native Thread before implementing the feature.
10. Implement a native semantic type checker independently of runtime representation metadata. Start with declared types and expression/call/return assignability; then add object/record compatibility, unions, generic instantiation, inference, and control-flow narrowing. Produce source-positioned diagnostics and positive/negative tests. Stage0 TypeScript parsing is not a substitute for this checker.

**Exit gate:** supported language and host behavior is documented, unsupported forms have deliberate diagnostics, and module/runtime tests cover the contract. Native asynchronous features have an explicit runtime contract before they are advertised as supported.

### P4 — Add JavaScript output targets

Target selection belongs in build configuration, not source parsing. Share frontend and language semantics while keeping target instruction writers and host libraries specific.

| Target | Output | Status |
| --- | --- | --- |
| Native | Linux x86-64 ELF | Current |
| Browser | JavaScript | Planned |
| Node.js | JavaScript | Planned |
| Bun | JavaScript | Planned |

**Exit gate:** the same language conformance cases run across native and JavaScript outputs, with target-specific host APIs tested separately.

### P5 — Add shared UI authoring and platform renderers

Use Svelte as the planned component-authoring path. Browser rendering owns DOM, CSS, browser lifecycle, events, and assets. Native UI owns window lifecycle, event loop, input, accessibility, layout, drawing, clipboard, and resources. GTK is an initial native renderer candidate; keep DOM/WebView assumptions out of the native renderer.

**Exit gate:** shared component behavior has explicit browser/native contracts and cross-target tests. Start after JavaScript output and host boundaries exist.

### P6 — Improve developer workflow

Add watch mode, project test discovery, configuration, stable diagnostics, dependency-change detection, and recovery after failed builds. Keep the current direct-entry CLI working.

**Exit gate:** integration tests cover source and dependency changes, rebuild recovery, test discovery, and exit-status propagation.

### P7 — Measure and optimize

Measure compiler and generated-program performance separately.

| Area | Metrics |
| --- | --- |
| Compiler | Compile time, source throughput, peak RSS, allocation volume |
| Executable | Cold start, warm runtime, memory, workload throughput |
| Codegen | Instruction count, frame size, spills/reloads, binary size |

Use Arena for repeatable regression tracking. Keep startup visible, add compute-heavy cases, validate results before timing, and report environment and workload. Do not turn one workload set into a universal performance claim.

**Exit gate:** reproducible baselines exist; every optimization records measured gains and regressions.
