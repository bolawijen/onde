# Bootstrap and self-host checkpoint

## Checkpoint 0.2.0: compiler self-host

Version **0.1.0** can compile and run a simple program such as `hi.ts`.
Version **0.2.0** targets a compiler that can compile its own source, then
rebuild itself successfully.

**Current status: BLOCKED.** The Bun bootstrap and the test suite pass, but the
self-host build does not yet produce a working compiler executable. Do not
retire the TypeScript parser or mark this checkpoint complete.

The latest checked CI checkpoint while updating this document is
`feat/native-compiler` at `64dd231e406641da62a3c5e53911a952af7ca5e6`
(2026-12-15; Actions run `49477462726`). Recheck the branch head and CI before
treating these diagnostics as current.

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

For commit `64dd231e406641da62a3c5e53911a952af7ca5e6`:

- Dependency installation: passed.
- Unit tests: passed.
- Parser tests: passed.
- Compile tests: passed.
- Codegen tests: passed.
- `Verify self-host bootstrap`: **failed** before producing stage 2.

The failure is now the self-host lowering gate:

```text
Error: selfhost lowering reached 3133 unsupported construct(s)
```

The latest log contains these diagnostic-event counts (not counts of unique
source constructs or independent bugs):

| Diagnostic | Events |
| --- | ---: |
| BinaryExpression not lowered | 565 |
| IfStatement condition not lowered | 358 |
| PropertyAccessExpression not lowered | 326 |
| CallExpression not lowered | 271 |
| Expression-statement call not lowered | 262 |
| ElementAccessExpression not lowered | 240 |
| Plugin call receiver is not an identifier | 188 |
| ConditionalExpression not lowered | 104 |
| For-loop condition not lowered | 42 |
| ForOfStatement not lowered | 35 |
| WhileStatement not lowered | 24 |
| ThrowStatement not lowered | 20 |
| TryStatement not lowered | 5 |

Missing plugin emitters also include `Number.isSafeInteger`,
`Number.isInteger`, `readUtf8`, `patchJump`, and `writeArg`.

These are diagnostic events, not independent blockers. A failed child
expression can cause a parent condition, statement, or call to fail as well.
Prioritize leaf expression/lvalue lowering and imported-call resolution before
using the aggregate count as a progress metric.

The latest log does not report the earlier fatal six-register allocation
error. That does **not** mean local storage is complete: the active function
emitter still uses the legacy register-backed `writeNameId` path, while the
stack-slot and frame APIs remain unintegrated. Re-test register pressure
explicitly when migrating that path.

## Blockers, ordered by dependency

These are work areas, not a claim that there are exactly eight independent
bugs. Re-scan the latest self-host diagnostics after each foundational fix.

1. **Local/register storage**
   - The latest CI log no longer reports the previous fatal allocation
     error, but the active emitter still routes local bindings through
     `writeNameId` / `writeLocalNameRegister`, which rejects slots beyond
     `NAME_VAR_COUNT` (six). This remains an architectural limit, not a
     verified current CI failure.
   - Local-name identity now has an unbounded stack-slot index API
     (`writeLocalNameSlot` / `readLocalNameSlot`), and frame-backed
     rbp-relative load/store helpers exist. These are preparatory APIs only:
     the active emitter still calls the register-only `writeNameId` and
     `readNameId` paths.
   - The function frame layout reserves saved-register, local, and spill
     ranges with ABI alignment, but its prologue/epilogue and local slots are
     not yet wired into function emission. In particular, rbp is still used
     by the legacy variable-register mapping and cannot yet become the frame
     pointer.
   - The standalone linear-scan allocator still consumes separately supplied
     use/def records and CFG blocks; production lowering does not yet emit
     virtual-register IR or consume allocation locations.
   - Next dependency order: separate globals from function locals; introduce
     location-aware local reads/writes and migrate mutation/call/array paths;
     plan frame size before or patch it after body emission; wire prologue,
     epilogue, spill reload/store and allocator results; then remove the
     six-local limit. Keep ABI argument-register count separate from source
     function arity.
   - Add end-to-end pressure tests for 7, 8, 16, and 100 locals, including
     nested scopes, mutation, calls, branches, and loops.

2. **Cross-module symbol resolution and linking**
   - CI reports plugin functions that are not registered as imports, including
     compiler helpers such as `formatDiagnostic`, `kindName`,
     `formatNodeError`, and `materializeObjectLiteralState`.
   - Resolve imported functions/constants from the module graph; do not make
     codegen parse raw import text or guess symbols from names.
   - Preserve type-only import erasure and the existing module-graph behavior
     (deduplication, transitive dependencies, and cycles).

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
   - CI reports missing emitters for operations including
     `Number.isSafeInteger`, `Number.isInteger`, `Array.push`,
     `Array.filter`, and `readUtf8`.
   - Register only operations with a defined runtime/lowering contract; add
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
