# Bootstrap and self-host checkpoint

## Checkpoint 0.2.0: compiler self-host

Version **0.1.0** can compile and run a simple program such as `hi.ts`.
Version **0.2.0** targets a compiler that can compile its own source, then
rebuild itself successfully.

**Current status: BLOCKED.** The Bun bootstrap and the test suite pass, but the
self-host build does not yet produce a working compiler executable. Do not
retire the TypeScript parser or mark this checkpoint complete.

The latest checked CI checkpoint while updating this document is
`feat/native-compiler` at `c97cc8a09e41104cb41b6dda603d74e367eaea90`
(2026-12-15; Actions run `49494471198`). All test suites pass, but the
self-host lowering gate still blocks stage 2.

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

For commit `a166110480703dd0d08a261497ebc8eb0a10a333` (Actions run
`49497772936`):

- Unit tests: **passed**.
- Parser tests: **passed**.
- Compile tests: **passed**.
- Codegen tests: **passed**.
- Bootstrap executable build: **passed**.
- `Verify self-host bootstrap`: **failed** at the self-host lowering gate
  before stage 2.

The current failure is:

```text
Error: selfhost lowering reached 2941 unsupported construct(s)
```

The latest diagnostic groups include 590 binary-expression events,
342 property-access events, 335 unsupported `if` conditions, 296 native-call
events, 262 element-access events, 207 call-expression events, 193
plugin-call receiver events, and 112 conditional-expression events. Other
groups include 42 throw statements, 42 for-loop conditions, 35 `for...of`
statements, 26 `while` statements, and 20 object-literal expressions.
These are diagnostic events, not unique constructs or independent bugs;
categories can overlap when a parent and its children both fail.

Remaining missing plugin emitters include `Array.isArray` (3) and other collection,
string, byte, and path operations. `Array.isArray` callsites are in `src/plugin.ts`
and `src/zimmerframe.ts`; keep its implementation in a dedicated builtin/plugin
module, not in `src/codegen/eval.ts` or any evaluator split module. Its runtime
semantics must distinguish arrays from objects/AST nodes; do not substitute a
`.length` or `instanceof` heuristic without a representation-level contract.
`ins.push` (2), `dependencies.filter` (2), and single-event gaps such as
`path.resolve` and `path.extname`. The compiler no longer relies on
`Math.ceil`, `Math.floor`, `Math.trunc`, or `Math.min` in the checked
source paths: alignment, integer truncation, interval bounds, and diagnostic
clamping use direct arithmetic or comparisons instead. A missing-emitter
diagnostic does not prove that a call's arguments or runtime contract are
otherwise lowerable; inspect those before adding an emitter.

The frame-layout alignment, boolean-expression preflight, ELF arithmetic, and
small missing-builtin removals remain in place. The latest total is **2941**. This is a new verified diagnostic checkpoint; keep
comparing only against the immediately preceding CI run, not older stale counts. The self-host gate is
still red, so this is not a completed bootstrap checkpoint. Keep runtime
semantic tests alongside every new positive lowering test.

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
   - Remaining emitters include `lines.push`, `Array.isArray`,
     `source.getUint8`, `Math.ceil`, `Math.floor`, and additional
     collection/string/byte operations.
   - Register only operations with a defined runtime/lowering contract; keep
     negative tests for unsupported overloads and argument shapes.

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
