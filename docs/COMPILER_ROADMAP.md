# Onde Compiler Roadmap

> This roadmap separates current implementation from planned compiler targets. The verified bootstrap state is tracked in [BOOTSTRAP.md](./BOOTSTRAP.md).

## Project direction

Onde is intended to become a self-hosted language and multi-target compiler. The current compiler emits native Linux x86-64 ELF executables. Future JavaScript targets and UI platform integrations should reuse the same language frontend and semantic contracts rather than fork the parser.

Principles:

- **Self-hosting:** the compiler must build itself, run the result, and rebuild to a stable output before the old parser path can be retired.
- **One language frontend:** parsing and language semantics should not be duplicated for each output target.
- **Explicit target contracts:** filesystem, process, browser, UI, and other host APIs belong to explicit target/runtime interfaces.
- **Performance with evidence:** optimize from repeatable benchmarks and profiles, not isolated timing claims.
- **SoA as a design preference:** use structure-of-arrays where it benefits access patterns and memory layout; do not force it onto every data structure.
- **Bootstrap recovery:** keep the Stage0 compatibility/fallback paths while native self-build is blocked. Retire the old Stage0 backend only after native compiler-source build, execution, rebuild, fixed-point verification, and regression tests pass; treat the TypeScript fork/API as a separate product decision.

## Current architecture

| Layer | Current implementation | Boundary / status |
| --- | --- | --- |
| CLI | `bin/onde` and `node_modules/onde/index.ts` | The implemented command is `build`. |
| Frontend | `node_modules/parser`, `node_modules/ast`, `node_modules/syntax` | Onde lexer/parser builds byte-backed AST tables. |
| Module loading | `node_modules/compiler` and `node_modules/codegen/module-*` | Source-relative module graph and implemented import/linking subset; not a claim of full ESM/package resolution. |
| Lowering and codegen | `node_modules/codegen` | Direct x86-64 instruction emission for the supported subset. |
| Executable | ELF writer in `node_modules/codegen/elf.ts` and compiler orchestration | Linux x86-64 output. |
| Builtins | `node_modules/global`, `node_modules/fs`, `node_modules/bun` | Builtin module and plugin emitters for implemented APIs and argument shapes. |
| Stage0 compatibility bridge | `stage0/compat`, default `bin/stage0` | TypeScript parser AST is adapted to Onde's `AstTable` and lowered by the current native `node_modules/codegen`; a compatibility path, not the main CLI. |
| Legacy Stage0 backend | `bin/stage0 --legacy`, legacy modules under `stage0/` | Older TypeScript-AST traversal and native backend; retain as recovery until the main compiler passes native self-bootstrap. |
| TypeScript fork/API | `stage0/compiler`, `stage0/lib` | Retained TypeScript compiler/API source and declarations; separate from Onde's legacy native backend. |
| Register allocator | `node_modules/codegen/register-allocation.ts` | Standalone allocator; not yet consumed by production lowering/emission. |

## Current verified snapshot

On 19 December 2026, commit `44f8b8546fedd7f6036e46e2f9154045465e71d0` had these results:

- Unit, parser, compile, and codegen suites passed in [CI #4799](https://github.com/bolawijen/onde/actions/runs/50458555649).
- The retained Stage0 smoke test passed.
- Native compiler bootstrap failed on the first compiler-source build with 320 unsupported lowering diagnostics. See [BOOTSTRAP.md](./BOOTSTRAP.md).
- [Arena #183](https://github.com/bolawijen/onde/actions/runs/50458555633) completed 22/22 benchmark cases, including scriptc runtime checks and native filesystem syscall checks.

Arena performance is tracked separately from compiler correctness and bootstrap. Its current measurement includes process startup.

## Roadmap phases

### P0 — Native bootstrap and compiler-source coverage

1. Classify the current native-lowering diagnostics by shared root cause.
2. Implement and test missing expression, call, property, and control-flow lowering required by compiler source.
3. Keep diagnostics precise: unsupported child expressions must not be hidden by parent-level failures.
4. Preserve parser, module graph, symbol, and import regression coverage while compiler modules are brought into the self-build graph.
5. Run the bootstrap sequence through Stage 2, Stage 3, Stage 4, and the byte-for-byte fixed-point check.

**Exit criteria:** native compiler source build and rebuild pass on one revision, generated smoke programs execute correctly, and regression tests remain green.

### P1 — Storage, frames, CFG, and register allocation

1. Keep binding identity, global data, local stack slots, virtual values, physical registers, and spill slots as separate concepts.
2. Audit every local/global read and write path across calls, assignments, objects, arrays, iteration, and conditions.
3. Make frame sizing derive from the actual binding/local prepass rather than a loose AST-node upper bound.
4. Produce virtual-register use/def records and a control-flow graph from production lowering.
5. Run liveness and linear-scan allocation on that production IR.
6. Make the emitter consume allocation locations and emit spill stores/reloads.
7. Add integration pressure tests for nested scopes, calls, branches, loops, and large live-value sets.

**Exit criteria:** no correctness dependence on the legacy direct-register path, and register/spill locations are validated by generated executable tests.

### P2 — Language, module, and runtime completeness

1. Expand frontend syntax and lowering from measured project requirements.
2. Specify supported import/export forms, symbol identity, cycle behavior, type-only erasure, and package resolution.
3. Define stable object, array, typed-array, byte-buffer, string, and memory layouts.
4. Give every builtin/plugin a documented semantic contract and positive/negative tests for supported argument shapes.
5. Define host interfaces for filesystem, process, argv, environment, and executable output.
6. Keep unsupported overloads explicit; do not silently route them through a different semantic path.

**Exit criteria:** the supported language and host surface is specified and covered by tests, including deliberate diagnostics for unsupported forms.

### P3 — Additional output targets

The frontend and semantic/lowering layers should be shared, with a target backend and host contract selected for each build.

| Target | Intended output / integration | Status |
| --- | --- | --- |
| Native machine code | Linux x86-64 ELF executable | Current target |
| Browser | JavaScript for browser runtime | Planned |
| Node.js | JavaScript for Node.js runtime | Planned |
| Bun | JavaScript for Bun runtime | Planned |
| GTK / OS UI | Native UI host and renderer integration, not DOM/WebView masquerading as native UI | Planned |

JavaScript output is a compile-time target. It does not turn Onde into a JavaScript VM or JIT. Runtime-specific APIs must be gated by the chosen target and exposed through explicit host/runtime libraries.

**Exit criteria:** one frontend and shared semantic contracts can feed each target; target conformance tests verify consistent language behavior and target-specific API boundaries.

### P4 — Svelte as a shared UI authoring path

Svelte is planned as a component authoring model for both Browser UI and OS UI. The platform renderers remain separate.

**Browser UI**
1. Establish the Svelte version and component syntax contract.
2. Use the official Svelte compiler as an initial interop path from `.svelte` to JavaScript.
3. Integrate the result with Onde's Browser JavaScript target when module, runtime, browser API, CSS, and asset contracts are ready.
4. Cover props, events, bindings, reactivity, lifecycle, composition, styling, and module imports.

**OS UI**
1. Define a native UI host contract for window lifecycle, event loop, input, accessibility, layout, drawing, clipboard, and resources.
2. Evaluate a Svelte-to-native adapter/compiler integration and a native widget model.
3. Prototype GTK as an initial native renderer candidate.
4. Keep DOM and WebView assumptions out of the native rendering path.

**Exit criteria:** the same documented component model can target browser JavaScript and a native UI host, with explicit platform differences and cross-target conformance tests. Svelte and UI support must not become prerequisites for native compiler bootstrap unless compiler source explicitly depends on them.

### P5 — Developer workflow

The current CLI implements `build`; the following are planned, not current commands:

- `onde --watch`: watch source and dependencies, avoid duplicate rebuilds, and recover after a failed build.
- `onde test`: discover project tests, run them, propagate exit status, and provide a stable summary.
- Project configuration, diagnostics, and CI integration for both commands.

**Exit criteria:** file-change, dependency-change, build-recovery, test-discovery, and failure-reporting scenarios have integration coverage.

### P6 — Performance and optimization

Measure compiler performance and generated-program performance separately.

| Area | Metrics |
| --- | --- |
| Compiler | Compile time, source throughput, peak RSS, allocation volume |
| Executable | Runtime, startup, memory, workload throughput |
| Codegen | Instruction count, frame size, spills/reloads, binary size |

Use Arena for regression tracking. Keep process startup visible in the report and add compute-heavy workloads whose runtime dominates startup. Validate outputs and inputs across all compared compilers. Treat a benchmark result as workload- and environment-specific.

**Exit criteria:** reproducible baselines exist for both compilation and execution, and every optimization records its speedup and regressions.

## Test layout

| Directory | Contract |
| --- | --- |
| `tests/unit` | Small compiler and data-structure invariants |
| `tests/parser` | Lexer, parser, AST, and syntax behavior |
| `tests/codegen` | Lowering, instruction emission, frames, ABI, and allocator units |
| `tests/compile` | End-to-end compiler behavior and generated executable tests |
| `arena/cases` | Runtime benchmark workloads, not a substitute for regression tests |

A parser scenario may belong in compile tests when it validates the compiler's public compile behavior. Avoid duplicating every parser unit test in the integration suite.

## Stage0 retirement policy

Stage0 must be split by responsibility before cleanup. The old `--legacy` backend is the eventual deletion candidate; the default TypeScript compatibility bridge is removed only after native parser coverage replaces its required inputs; the TypeScript fork/API is removed only through a separate decision to stop shipping that API. Do not delete shared files until their imports, scripts, tests, package outputs, and CI consumers have been checked.

## Native bootstrap definition of done

Self-hosting is complete only when:

1. The current compiler builds its own source without the retained TypeScript parser path.
2. The generated compiler executes a known smoke program correctly.
3. The generated compiler rebuilds the compiler source.
4. The subsequent compiler produces a byte-for-byte stable artifact (or a documented deterministic equivalence).
5. Regression tests pass on the same revision.
6. CI tests the bootstrap path independently from the legacy Stage0 smoke test and Arena.
