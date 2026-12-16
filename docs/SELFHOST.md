# Bootstrap and self-host checkpoint

## Checkpoint 0.2.0: compiler self-host

Version **0.1.0** can compile and run a simple program such as `hi.ts`.
Version **0.2.0** targets a compiler that can compile its own source, then
rebuild itself successfully.

**Current status: BLOCKED.** The native compiler is not yet proven to
self-host. The latest branch CI is blocked in compile tests, so the bootstrap
executable/self-host gates have not run on the current revision. Keep the
TypeScript/Bun implementation as the bootstrap seed; do not retire its parser.

Current branch head at the latest documentation update:
`3c8bd81c776565925c32a6a48fe6538cdb358e56` (2026-12-16).

The latest inspected CI run reports **331 passed, 37 failed** (368 tests
across 57 files; 5,183 `expect()` calls). Thirty-three failures cluster in module
graph/linker resolution (star re-export traversal, symbol identity, namespace
imports/shadowing, transitive dependencies, and import specifier handling).
The remaining four are three arithmetic/property-typing/codegen failures
and one TypeScript frontend default-export assignment failure. The self-host gate is skipped.

The latest successful Arena run is #28 at commit
`44094052f762cdbd7c75cf8c1970495d0911740e`, with **17/17 benchmark cases
passing**. It predates the current branch head and is not current-revision
benchmark evidence. Its results show Onde ahead in most measured cases, but
the loop case remains slower than scriptc. Several scriptc case results are
absent; Arena must expose compiler build failures rather than silently omit
those targets.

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
[`docs/COMPILER_ROADMAP.md`](./COMPILER_ROADMAP.md).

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

## Latest CI and Arena evidence

### Current branch head: `203d0a731772988b33dcb608907dcfb1f525890a`

GitHub Actions CI run [49745395674](https://github.com/bolawijen/onde/actions/runs/49745395674)
(2026-12-16) is the latest completed diagnostic scan inspected here, for
commit `c2851c9f866b050a2bc33d94c7f55ff351d67516`. It still reports 331
passed and 37 failed compile tests; codegen tests and the bootstrap/self-host
gate were skipped. The branch has since advanced with documentation-only
updates, so this scan remains the latest compiler-code evidence.

- Workflow conclusion: **failed**.
- Unit tests: **passed**.
- Parser tests: **passed**.
- Compile tests: **331 passed, 37 failed** (368 tests across 57 files;
  5,183 `expect()` calls).
- The largest dependency blocker is the module graph/linker cluster: 33 tests
  fail across deep/cyclic star re-exports, cross-module private symbol
  identity, imported aliases, named/transitive imports, multi-declarator
  exports, namespace factories and member validation, lexical namespace
  shadowing (including parameters, nested declarations, `var` hoisting and
  destructuring), and per-owner relative import resolution.
- Arithmetic/property/codegen failures: exponentiation as a numeric
  `+=` operand leaves a boolean property at an unknown type; unary bitwise
  NOT does not emit the expected sign-extension path for identifier/property
  operands; and wide expression multiply does not materialize the expected
  MOVABS immediate.
- TypeScript frontend default-export assignment handling still disagrees
  with the named-export linking expectation.
- Codegen tests, bootstrap executable preparation, and
  `Verify self-host bootstrap` were **skipped** because compile tests failed.
  This run provides no new bootstrap or self-host success evidence.

The 37 failures are not 37 independent root causes. Fix the module graph/linker
cluster first because expression and call resolution depend on correct module
identity and symbol ownership. Then rerun compile tests to establish the
remaining independent arithmetic, codegen, and frontend blockers.

### Latest successful Arena (not current-head evidence)

Onde Arena run [49730732561](https://github.com/bolawijen/onde/actions/runs/49730732561)
(#28, 2026-12-16) completed successfully on commit
`44094052f762cdbd7c75cf8c1970495d0911740e`.

- Benchmark cases: **17/17 passed**.
- Onde led most measured cases; the loop case was slower than scriptc.
- The run predates current branch head `3fb5c349`; rerun Arena after CI
  passes on the current revision.
- scriptc results are missing for several cases. Treat target omission as an
  Arena reporting/build-diagnostics issue, not proof that scriptc passed those
  cases. Make failed builds visible per case instead of silently excluding
  the target.

### Historical self-host checkpoint (not current evidence)

The last inspected self-host lowering result remains commit
`b94f65274fa55e158f9286d58450eec357011316`, Actions run
[49507598291](https://github.com/bolawijen/onde/actions/runs/49507598291):

- Unit tests: **passed** (3 tests).
- Parser tests: **passed** (92 tests across 16 files).
- Compile tests: **passed** (166 tests across 53 files).
- Codegen tests: **passed** (64 tests across 17 files).
- Bootstrap executable build: **passed**.
- Self-host lowering gate: **failed** before stage 2/rebuild.
- The gate reported 2,999 unsupported constructs; the log inventory
  contained 3,007 diagnostic events. These are not counts of unique
  unsupported construct kinds.

Treat this only as historical evidence. It is not the self-host status of
`0c2d7da`. A new self-host measurement requires a CI run that reaches the
self-host gate on the current revision.

## Blockers, ordered by dependency

The order below follows the dependency graph: the compiler must first understand
its source and modules, then represent and lower values/control flow, then
allocate machine resources and connect the host. These are work areas, not a
claim that there are exactly eight independent bugs. Re-scan the latest
self-host diagnostics after each foundational fix; old diagnostic counts are
not a current inventory.

1. **Frontend completeness and parser boundary**
   - The TypeScript/Bun bootstrap parser remains the seed path.
   - The SoA frontend must parse every compiler source file needed by the
     build and expose all syntax/semantic information required downstream.
   - The self-host path must not depend on the legacy TypeScript parser
     adapter or `lib/typescript.js`.
   - Keep the bootstrap parser until the replacement path passes the full
     compiler-source parse, bootstrap, self-build, and rebuild checks.

2. **Module graph, symbols, and linking**
   - Current CI has 30 failures in this layer; this is the first blocker to
     resolve before interpreting downstream compile failures.
   - Resolve runtime imports and exported symbols through the module graph;
     do not guess from names or raw import text.
   - Imported function aliases now copy local-frame metadata, keeping parallel
     function tables aligned.
   - Native call resolution defers known local and namespace functions to the
     user-function linker rather than treating them as plugin emitters.
   - Preserve type-only import erasure, dependency deduplication, transitive
     dependencies, and cycle handling. Remaining missing emitters must be
     classified as actual builtin/plugin gaps.

3. **Value identity, storage, and function frames**
   - Keep virtual values, physical registers, local stack slots, spill slots,
     and global storage as distinct identities.
   - Global bindings have addressable 8-byte data slots in the ELF RW/NX data
     segment. Location-aware paths cover identifier access, assignment,
     compound assignment, updates, conditions, call arguments, and
     array/object/buffer allocation. Compatibility `readNameId` /
     `writeNameId` paths remain and must be audited.
   - Local binding identity, lexical shadowing, frame prologue/epilogue, and
     rbp-relative stack-slot helpers exist. Audit all remaining local access
     consumers in expression, call, object, array, and iteration paths.
   - Frame sizing still uses AST-node count as a conservative upper bound;
     replace it with a binding/local prepass.
   - Keep the six-register function-argument ABI limit separate from local
     stack-slot capacity. Add pressure tests for nested scopes, shadowing,
     mutation, calls, branches, and loops.

4. **Expression lowering**
   - Self-host diagnostics have included binary expressions, property and
     element access, calls/arguments, conditional expressions, `new`,
     templates, unary/postfix expressions, and parenthesized expressions.
   - Implement and test each construct independently. A parent diagnostic
     must not hide an unsupported child. Re-scan current diagnostics rather
     than treating this historical list as a live count.

5. **Control-flow lowering**
   - Cover conditional branches, loop conditions/steps, `while`, `for...of`,
     `try`, and `throw` as required by compiler source.
   - Test break/continue scope, nested loops, omitted loop clauses, and
     short-circuit conditions. Existing if/else lowering tests passing does
     not establish complete control-flow support.

6. **Objects, collections, memory, and builtins**
   - Complete object layouts/materialization, property slots, arrays, typed
     arrays, byte buffers, and runtime memory contracts before relying on
     them in compiler code.
   - Keep `Bytes`/`Uint8Array` capacity and length metadata distinct from
     object-property layout metadata.
   - Native lowering supports `Number.isSafeInteger`, `Number.isInteger`,
     and `Number.isFinite` for currently covered literal/local/parameter
     shapes. `Array.isArray` has a dedicated plugin and passing compile and
     codegen coverage for supported call-metadata shapes.
   - Re-scan for other collection/string/byte builtin gaps. Register only
     operations with defined runtime/lowering contracts and retain negative
     tests for unsupported overloads and argument shapes.

7. **CFG, virtual-register IR, allocation, and spills**
   - The standalone linear-scan allocator consumes separately supplied use/def
     records and CFG blocks; production lowering does not yet emit the
     virtual-register IR consumed by the allocator.
   - Connect lowering to CFG/liveness and allocation locations, then integrate
     spill-slot assignment and reload/store emission. Add register-pressure
     tests across calls, branches, and loops.
   - Do not describe the allocator as production-integrated until generated
     code consumes its locations and spill/reload behavior is tested.

8. **Host services and executable boundary**
   - Source loading, argv/environment, filesystem operations, process
     creation, diagnostics, ELF layout/relocations, and output writing must
     either be supported by the compiler or exposed through a deliberately
     small host interface.
   - Keep orchestration requiring Bun process APIs outside source compiled by
     the self-host path until an explicit host contract exists.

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
