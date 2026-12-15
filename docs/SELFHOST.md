# Bootstrap and self-host checkpoint

## Checkpoint 0.2.0: compiler self-host

Version **0.1.0** can compile and run a simple program such as `hi.ts`.
Version **0.2.0** targets a compiler that can compile its own source, then
rebuild itself successfully.

**Current status: BLOCKED.** The Bun bootstrap and the test suite pass, but the
self-host build does not yet produce a working compiler executable. Do not
retire the TypeScript parser or mark this checkpoint complete.

The latest completed failing CI checkpoint inspected for this document is
`feat/native-compiler` at `f1b3b561d70065afb277ddffa0f29c9a63c0153c`
(2026-12-15; Actions run `49506871095`). The run fails in compile tests
before codegen tests, bootstrap executable creation, or self-host validation.
After that checkpoint, the branch advanced to
`101f5a87af1ca1c81f99f1ccc0e1d853f89aef9e`; its CI run
`49507228313` was still in progress when this document was updated. Until
that run completes, the f1b3b56 test result remains the latest completed
verification, not a verified result for the current branch head.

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

## Latest verified CI checkpoint

For commit `f1b3b561d70065afb277ddffa0f29c9a63c0153c` (Actions run
`49506871095`; latest completed failing run at the time of this update):

- Unit tests: **passed**.
- Parser tests: **passed**.
- Compile tests: **failed** — 165 passed, 1 failed across 53 files.
- Failing test: `Array.isArray classifies known array and object bindings`
  in `tests/compile/array-is-array.test.ts`.
- Codegen tests: **skipped** because compile tests failed.
- Bootstrap executable build: **skipped**.
- `Verify self-host bootstrap`: **skipped**.

The failing test covers three distinct bindings: a local array, a
`Uint64Array`, and an object literal. The plugin implementation in
`src/plugins/array.ts` classifies call arguments using argument-kind
metadata. The CI log reports the test name but does not identify which
assertion or binding failed; do not assume the typed-buffer case is the cause
without reproducing it. The implementation currently returns false for
known typed-buffer/object/primitive kinds and true for array/list kinds, but
the failing test means at least one binding is not reaching the plugin with
the expected kind.

This failure blocks all later CI gates. The self-host lowering count and
diagnostic groups from older commits are **stale** and must not be presented
as the current count. Re-run the self-host gate after the compile test is
fixed, then record the new diagnostics from that exact revision.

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
   - `Array.isArray` now has a dedicated plugin implementation in
     `src/plugins/array.ts`, but its compile integration test currently fails
     for a known local array, typed array, or object binding. Isolate which
     binding kind is lost before changing the representation contract.
   - Other collection/string/byte emitters (including `lines.push` and
     `source.getUint8`) still require a fresh self-host diagnostic scan;
     the older missing-emitter list is not a verified current inventory.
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
