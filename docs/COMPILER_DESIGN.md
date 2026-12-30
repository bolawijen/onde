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

## Type checking boundary

The current selfhost compiler does not provide a general static TypeScript type checker. Do not equate parsing a type annotation, recording a representation hint, or constructing a runtime object layout with proving that a program is type-safe.

In the native path, `compiler/types.ts` reads an annotation into a string and skips `type` aliases and `interface` declarations without building a type AST. Selected annotations are consumed for code-generation metadata: parameter representation flags, a small set of known return kinds, and record/object layouts. These are targeted compiler hints needed by the current backend. They do not implement general assignability checks, subtype/structural compatibility diagnostics, generic instantiation, contextual inference, or control-flow type narrowing. A successful native compile therefore must not be presented as equivalent to a successful TypeScript type check.

Stage0 uses the vendored TypeScript parser in `stage0/parse.ts`: it creates a `SourceFile`, reports `parseDiagnostics`, and adapts scanner tokens and source spans into Onde's byte-oriented `ParseContext`. This is syntax parsing and adaptation, not semantic type checking. The adapter does not create a TypeScript `Program` or call `getTypeChecker()`. The retained TypeScript compiler sources and checker implementation are not part of the selfhost type-checking path.

Native semantic type checking is future work and is not a selfhost MVP or bootstrap requirement. Keep it distinct from code-generation representation metadata and from runtime checks. Before claiming type safety, define a native type model and diagnostics for declarations, expressions, function calls/returns, object and record compatibility, unions, generics, inference, and control-flow narrowing. Tests must verify both accepted and rejected programs; syntax-only success is not a type-check pass.

## Compiler data and storage

`CompileContext` owns the current build. Its metadata is predominantly structure-of-arrays: identifier identity, kinds, values, modifiers, code offsets, function parameters, imports, object properties, and patch locations occupy aligned columns. Interned names are distinct from identifier rows; binding identity is distinct from global data offsets, local slots, registers, and spill slots.

Function frames have disjoint ranges for saved registers, local storage, control-flow state, and spills. Local addresses are rbp-relative, and frame construction preserves the System V x86-64 stack-alignment contract.

The register allocator has flat CSR-like input columns for blocks, edges, instruction uses, and definitions. Liveness and linear-scan routines are testable. Production binding allocation is still conservative: it assigns synthetic whole-function lifetimes instead of deriving live ranges from the production control-flow graph.

## Native backend and runtime boundary

The current backend writes x86-64 instructions and Linux ELF. The image separates RX code from RW data and marks the process stack non-executable. Data references are patched as absolute 32-bit addresses; the writer rejects images outside that address range. Every `for`, `while`, and `do-while` backedge atomically spends from one process-wide budget of 100 million iterations. User functions reserve their emitted frame size plus a fixed call allowance from a shared 1 MiB stack budget before the prologue; normal return and exception propagation release the reservation. Either budget exiting its limit terminates with status 124.

Builtin modules are assembled in `global/`, `fs/`, and `bun/`. Their registered functions currently receive compiler arguments plus `CompileContext`, coupling builtin behavior to the native compiler backend. Additional targets need target-owned host/runtime contracts rather than parser-level special cases for host APIs.

### Target-side Thread backend (experimental)

This section describes `new Thread(task, argument)` in a generated Linux x86-64 ELF. It is separate from the host-side parser scheduler: parser jobs call Bun's host `Thread` API, as described in [BOOTSTRAP.md](./BOOTSTRAP.md).

The native constructor allocates a `PAGE + 1 MiB` mapping with `mmap`. The first page holds the join handle and result metadata; the remaining region is used as the child task's stack. It then invokes Linux `clone` with `CLONE_VM | SIGCHLD`. The child receives a separate stack and is independently scheduled by the kernel. Because `CLONE_VM` shares the address space, the child can access the same program memory and can run concurrently on another CPU core when scheduled.

This is not a conventional Linux thread or pthread implementation. The flags do not include `CLONE_THREAD` or `CLONE_SIGHAND`, so the child remains in a separate thread group and is reaped as a child with `wait4`. It is more accurately described as a process-like kernel task with shared virtual memory. Shared globals and heap state therefore need careful access when tasks overlap; the Thread API does not provide locks, condition variables, cancellation, or a thread pool.

The current task contract is narrow: the task must be a named, already compiled function with exactly one parameter, and the constructor accepts one supported runtime argument. The child invokes that entry using the source-call ABI, writes its result and exception marker into the shared handle page, and exits. The parent waits with `wait4` (retrying `EINTR`), propagates a task exception at join, and unmaps the child stack after joining. The metadata page remains mapped so repeated joins can return the stored result; there is no handle-disposal operation yet, so that page remains allocated for the process lifetime.

On the native target, `asyncJoin()` is currently a blocking join: the compiler maps it directly to the `wait4` path. It does not create a native Promise or schedule a continuation, despite the TypeScript-facing `Promise<Result>` type. The name and type should not be read as evidence of non-blocking asynchronous execution.

This backend is a prototype and is not a selfhost MVP or bootstrap requirement. It can run kernel-scheduled tasks concurrently, but it does not yet provide full Linux thread-group semantics or a complete thread lifecycle. Treat it as experimental until thread-group flags and lifecycle, synchronization, handle disposal, and genuinely non-blocking join semantics are designed and tested.

### Async functions, await, and Promise semantics

Keep the host compiler's asynchronous control flow separate from asynchronous features in generated programs.

The compiler itself runs on Bun and uses Bun's JavaScript runtime for `async` functions, `await`, and `Promise`. For example, `buildSource` awaits module-graph parsing, `parseModuleGraph` awaits parser batches, and parser jobs aggregate host promises with `Promise.all`. These are host-side operations used while building an ELF; they do not become part of the emitted program.

The Linux x86-64 ELF target does not currently implement JavaScript Promise semantics. The native lexer classifies `async` and `await` as keyword tokens, but token recognition is not language support: the native compiler has no async-function execution model, await suspension/resumption, Promise value implementation, settlement/rejection machinery, or event-loop/microtask scheduler. The target builtin registry also does not expose a `Promise` constructor. Do not treat `Promise<T>` in compiler-side TypeScript declarations as a target runtime object.

The `ThreadHandle.asyncJoin()` method is a narrow compiler special case, not a general async/await implementation. On ELF it calls the blocking `wait4` join path and returns the task result directly; it does not return a native Promise. The host parser scheduler's `asyncJoin()`, by contrast, returns a real host Promise because it runs under Bun.

Native `async`, `await`, and `Promise` support is future runtime/language work, not a selfhost MVP or bootstrap requirement. Before claiming support, define Promise creation and chaining, fulfillment and rejection, scheduling and continuation rules, await behavior (including top-level await), and interaction with native Thread tasks. Keep host compiler concurrency working independently of that target feature.

## Stage0 boundary

Stage0 is a seed and syntax-compatibility layer, not a separate compiler backend. Its adapter uses the retained TypeScript parser/scanner to produce Onde token-kind and UTF-8 byte-span columns, then passes those columns into the same `parseModuleGraph`, global registry, compiler, codegen, and ELF writer used by selfhost. Stage0 does not own separate builtin declarations, plugin registry, argument encoder, or code generator. When Bun's shared-memory `Thread` API is unavailable, `stage0/bootstrap-seed.ts` installs `stage0/thread-shim.ts` in the seed compiler process. The shim uses the existing Worker parser worker; no selfhost compiler module imports or references it. This keeps Stage0 bootstrap parallel without changing shared code generation or the ELF backend.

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
