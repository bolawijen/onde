# Bootstrap and self-host checkpoint

## Checkpoint 0.2.0: compiler self-host

Version **0.1.0** can compile and run a simple program such as `hi.ts`.
Version **0.2.0** targets a compiler that can compile its own source, then
rebuild itself successfully.

**Current status: BLOCKED.** The latest CI run has four compile-test
regressions, so the test suite is not currently green. The latest inspected
self-host gate remains the earlier checkpoint described below; the new run
does not establish a newer self-host result. Do not retire the TypeScript
parser or mark this checkpoint complete.

The latest branch head inspected for this update is
`c2afaaf214f894f37de3ca8ccefbaee3d034dded` (2026-12-15; Actions run
`49579033524`). Its `Test suites` job stops in compile tests: **172 passed,
4 failed** across 176 tests. All four failures are in
`tests/compile/array.test.ts` and assert exact machine-code byte sequences
for fixed-index array reads/writes and variable/computed-index reads. The
expected byte patterns were not found (`findBytes` returned `-1`). Other
array initialization and computed-index write tests in that file passed.
This identifies a focused codegen regression surface; it does not yet prove
whether the implementation or the byte-level expectations are stale.

The latest inspected self-host lowering result is still commit
`b94f65274fa55e158f9286d58450eec357011316` (Actions run
`49507598291`): its lowering gate reported thousands of unsupported
construct diagnostics and stage 2 was not reached. Do not combine the
unsupported-diagnostic event count with the unique number of unsupported
construct kinds. The current `c2afaaf` CI run fails earlier in the test job
and provides no new self-host measurement.

## Scope boundary: self-host versus UI targets

The self-host checkpoint is the native machine-code compiler path. Browser UI
and OS UI are later platform/product targets and are **not prerequisites** for
retiring the TypeScript parser or proving compiler self-hosting.

Svelte is planned as a shared UI authoring path with distinct platform
integrations:
- **Browser UI:** Svelte components build to JavaScript for browser execution.
- **OS UI:** Svelte components target a native UI host/renderer (GTK is an
  initial candidate), without treating DOM or a WebView as native rendering.

Keep these efforts outside the self-host critical path. The compiler must first
satisfy the bootstrap, self-host build, and rebuild acceptance criteria below.
Svelte, browser runtime, GTK, CSS, and UI rendering support must not be added
to the self-host blocker list unless compiler source itself explicitly depends
on them.

The platform/UI architecture and its phased work belong in
[`docs/COMPILER_ROADMAP.md`](docs/COMPILER_ROADMAP.md).

## Bootstrap compiler and smoke check

The existing bootstrap compiler is the TypeScript/Bun implementation. Keep it
working throughout the transition; it is the seed compiler, not the compiler
we intend to ship.

Build and smoke-test that bootstrap with:

```sh
bun build --compile ./src/onde.ts --outfile ./bin/onde
./bin/onde ./tests/hi.ts -o /tmp/onde-hi
/tmp/onde-hi
```

This only verifies the Bun-built bootstrap executable and its output program.
It does **not** prove that the self-host compiler works.

## Latest CI evidence

### Current branch head: `c2afaaf214f894f37de3ca8ccefbaee3d034dded`

Actions run `49579033524` (2026-12-15), job `Test suites`:

- Compile tests: **172 passed, 4 failed** (176 tests across 56 files).
- All four failures are in `tests/compile/array.test.ts`:
  - fixed-index array read: expected 64-bit load byte sequence absent;
  - fixed-index array write: expected 64-bit immediate-store sequence absent;
  - variable-index array read: expected scaled-slot load sequence absent;
  - computed-index array read: expected scaled-slot load sequence absent.
- Each failure is a byte-pattern assertion where `findBytes` returned
  `-1`. Array initialization, array length, and computed-index array write
  tests in the same file passed.
- The CI job failed in the compile-test step. No passing full-suite or newer
  self-host result is established by this run.

### Previous self-host checkpoint: `b94f65274fa55e158f9286d58450eec357011316`

Actions run `49507598291`:

- Unit tests: **passed** (3 tests).
- Parser tests: **passed** (92 tests across 16 files).
- Compile tests: **passed** (166 tests across 53 files).
- Codegen tests: **passed** (64 tests across 17 files).
- Bootstrap executable build: **passed**.
- `Verify self-host bootstrap`: **failed** at the lowering gate, before
  stage 2 could be verified.
- The gate output reported `2999 unsupported construct(s)`; the log
  inventory also contained 3,007 diagnostic events. These are diagnostic
  counts, not a reliable count of unique unsupported construct kinds.

At that checkpoint, `Array.isArray` compile and codegen coverage passed.
That is limited evidence for the supported argument kinds, not proof that
all array operations or all runtime pointer shapes are supported. Re-scan
the diagnostics after each lowering change and do not carry category counts
forward from older runs.

## Blockers, ordered by dependency

These are work areas, not a claim that there are exactly eight independent
bugs. Re-scan the latest self-host diagnostics after each foundational fix.

1. **Local/register storage**
   - Function emission now has an rbp-based frame prologue/epilogue and
     rbp-relative local stack slots. Local identity is no longer limited to
     the six legacy name registers.
   - The 100-local compile test passes, alongside tests for aggregate pointers,
     local frame access, and keeping rbp out of the global-register cache.
   - Imported function aliases must preserve their frame-capacity metadata;
     that registration bug is fixed and covered by the latest bootstrap run.
   - Frame sizing is currently conservative: the prepass counts AST nodes in
     each function body as an upper bound for local slots. Replace this with a
     reliable local-binding prepass before optimizing frame size.
   - Audit remaining `readNameId` / `writeNameId` callsites in expression,
     call, object, array, and iteration paths. Do not claim every local access
     path is migrated until those fallbacks are verified.
   - The standalone linear-scan allocator still consumes separately supplied
     use/def records and CFG blocks; production lowering does not yet emit
     virtual-register IR or consume allocation locations. Spill allocation is
     not yet integrated.
   - Keep the six-register function-argument ABI limit separate from local
     stack-slot capacity. Add pressure tests across nested scopes, mutation,
     calls, branches, and loops as each remaining access path is migrated.

2. **Cross-module symbol resolution and linking**
   - Imported function aliases now copy their local-frame metadata, keeping
     parallel function tables aligned.
   - Native call resolution now defers known local and namespace functions to
     the user-function linker instead of trying to resolve them as plugin
     emitters. This removed a large group of false missing-emitter diagnostics.
   - Remaining missing emitters are actual builtin/plugin gaps; continue
     resolving imported functions/constants from the module graph rather than
     guessing from names or raw import text.
   - Preserve type-only import erasure and module-graph behavior (deduplication,
     transitive dependencies, and cycles).

3. **Frontend boundary and parser retirement**
   - The TypeScript/Bun bootstrap parser remains the seed path.
   - The SoA frontend must parse the complete compiler source and provide all
     syntax information needed downstream.
   - The self-host path must not depend on the legacy TypeScript parser adapter
     or `lib/typescript.js`.
   - Do not remove the bootstrap parser until the replacement path passes the
     full compiler-source and bootstrap checks below.

4. **Expression lowering**
   - Current diagnostics include binary expressions, property and element
     access, calls/arguments, conditional expressions, `new`, templates,
     unary/postfix expressions, and parenthesized expressions.
   - Implement and test each construct independently. A parent diagnostic
     should not hide the specific unsupported child.

5. **Control-flow lowering**
   - Current diagnostics include unsupported `if` conditions, loop
     conditions/steps, `while`, `for...of`, `try`, and `throw`.
   - Cover break/continue scope, nested loops, omitted loop clauses, and
     short-circuit conditions with focused tests.

6. **Objects, collections, and memory**
   - Object literals and object materialization still appear in the self-host
     diagnostics.
   - Complete the contracts for object layouts, property slots, arrays,
     typed arrays, byte buffers, and runtime memory before relying on them in
     compiler code.
   - Keep `Bytes`/`Uint8Array` capacity and length metadata distinct from
     object-property layout metadata.

7. **Builtins and plugin emitters**
   - Native lowering now handles `Number.isSafeInteger`,
     `Number.isInteger`, and `Number.isFinite` for the currently supported
     literal/local/parameter shapes, with negative coverage for known
     nonnumeric inputs.
   - `Array.isArray` has a dedicated plugin implementation in
     `src/plugins/array.ts`; its compile and codegen tests pass at the latest
     checkpoint. Its support remains limited to argument kinds represented in
     call metadata; unknown runtime pointers are deliberately not guessed.
   - Other collection/string/byte operations still require a fresh
     self-host diagnostic scan. Older missing-emitter lists are not a
     verified current inventory.
   - Register only operations with a defined runtime/lowering contract; keep
     negative tests for unsupported overloads and argument shapes.

### Current split/import boundary

`src/codegen/eval.ts` has already been split into focused modules including
`eval-arithmetic.ts`, `eval-assignment.ts`, `eval-buffer-assignment.ts`,
`eval-constants.ts`, `eval-expression-arithmetic.ts`, `eval-integers.ts`,
`eval-object-layout.ts`, `eval-predicates.ts`, `eval-property-access.ts`,
`eval-runtime-strings.ts`, `eval-safe-integer.ts`, `eval-storage.ts`,
`eval-strings.ts`, and `eval-update.ts`.

The current `eval.ts` still imports these modules with named imports and
exports the evaluator entry points. This demonstrates that this particular
split is present in the repository; it does not establish unrestricted
module-system compatibility. Keep new dependencies one-way, avoid circular
imports and top-level mutable runtime state, and prefer passing
`CompilerContext` explicitly. Before adding more splits, verify each new
module's imports/exports through the self-host module graph and the full
bootstrap test. Default exports, complex re-exports, and shared mutable
module state are not accepted as proven capabilities by this checkpoint.

8. **Host and executable boundary**
   - Source loading, argv/environment access, filesystem operations, process
     creation, diagnostics, ELF layout/relocations, and output writing must
     either be supported by the compiler or exposed through a deliberately
     small host interface.
   - Keep orchestration that requires Bun process APIs outside the source
     compiled by the self-host path until an explicit host contract exists.

## Acceptance criteria before retiring the old parser

All of the following must pass on the same source revision:

1. The Bun bootstrap builds and passes the `tests/hi.ts` smoke check.
2. The SoA frontend parses every compiler source file needed by the build,
   without invoking the TypeScript parser adapter.
3. The module graph resolves every runtime import and exported symbol needed
   by the compiler; type-only imports do not become runtime edges.
4. The self-host compiler builds a working executable from the compiler
   sources. It must create a valid output file and execute the generated
   `tests/hi.ts` program with the expected output and exit status.
5. That generated compiler builds the same compiler source again, and the
   rebuilt executable passes the same smoke checks.
6. The build has no unresolved lowering diagnostics, missing import/emitter
   diagnostics, or register-allocation failures.
7. Positive, negative, and edge-case tests cover the newly supported
   constructs. The bootstrap path remains available until these checks pass.

A successful Bun build, a green unit-test suite, a zero exit status from a
no-op executable, or an ELF file existing on disk is not sufficient evidence
of self-hosting.

## Portability inventory for another OS

A new OS target affects more than the executable header. Track these
boundaries independently:

1. **Executable format and loader** — headers/program headers, entry point,
   segment permissions/alignment, data placement, and loader behavior. The
   current output format is Linux ELF.
2. **CPU and ABI** — instruction encodings, entry register/stack contract,
   syscall clobbers, calling convention, and callee-saved registers. A
   different CPU requires a separate machine-code backend.
3. **System calls** — syscall numbers, argument registers, error returns,
   file descriptors, memory-map flags/protections, and process exit behavior.
4. **Bootstrap runtime** — Bun APIs used by the bootstrap CLI and plugin
   discovery, including argv, file access, process creation, environment, and
   package metadata.
5. **Filesystem and paths** — path syntax, permissions, open flags, binary
   writes, executable-bit handling, and output path behavior.
6. **Memory model** — address width, page size, mapping availability, W^X
   policy, relocation range, and alignment constraints.
7. **Plugin/API surface** — builtins that lower to target-specific behavior
   need target implementations or explicit unsupported diagnostics.
8. **Tests and artifacts** — compile-and-run tests, executable inspection,
   syscall behavior, and generated artifacts must be target-aware.

Keep the frontend separate from target-specific execution layers. A target's
first smoke checkpoint is a minimal executable that prints a known string,
exits with a known status, and passes format and permission inspection.
