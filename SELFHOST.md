# Bootstrap and self-host checkpoint

## Checkpoint 0.2.0: native self-host

Version **0.1.0** supports compiling and running a simple program such as
`hi.ts`. Version **0.2.0** is the target for native self-hosting: the Bun
bootstrap compiler must compile `src/onde.ts` into a working native onde
executable, and that native executable must compile the compiler again and
pass the same smoke checks.

Current state: the 0.2.0 checkpoint is not reached. Bun bootstrap works; native
self-host is blocked by the items below.

The current known-good way to build the compiler is Bun's standalone bundler:

```sh
bun build --compile ./src/onde.ts --outfile ./bin/onde
```

The produced `bin/onde` is a **Bun-compiled compiler executable**. It is not yet an executable produced by onde itself. Do not mark the 0.2.0 checkpoint complete until the generated native compiler can rebuild itself and the rebuilt output passes the same smoke checks.

## Bootstrap smoke check

After building the Bun bootstrap, compile and run a minimal source program:

```sh
bun build --compile ./src/onde.ts --outfile ./bin/onde
./bin/onde ./tests/hi.ts -o /tmp/onde-hi
/tmp/onde-hi
```

Expected output is the output defined by `tests/hi.ts`; compilation must exit successfully and the generated ELF must run on Linux x86_64.

## Native self-host blockers observed so far

Compiling `src/onde.ts` with the current native emitter still fails. The native parser parses the whole source file, and the SoA lowering handles `out = Bun.argv[4] ?? "out"`, `if` blocks, basic indexed `for` loops, static `for...of` over literal arrays and strings, runtime strings selected from argv or string literals, top-level `process.env.NODE_ENV` comparisons, and literal native throws. A native compile currently reaches `assertNoUnsupported` with 20 unsupported diagnostics. The compiler source was structured to fit the existing four-register limit; the remaining diagnostics expose CLI, module, and runtime gaps. Diagnostics include:

- Module loading: `path` is available through the `path.basename` plugin. Native self-host builds skip the legacy `./parser/typescript` adapter because the native compiler uses the SoA frontend; the local compiler modules are still not linked or bundled. Imports such as `./plugins/index`, `./plugin.ts`, and `./codegen` remain unsupported; the Bun bootstrap continues using the TypeScript-backed adapter.
- Host APIs: `Bun.file(...).text()`, full `Bun.argv`, full `Bun.spawn`, filesystem output, and general environment access need implementations or a different bootstrap boundary. `path.basename` accepts argv or runtime string registers. `Bun.spawn` currently has only a narrow `execve` lowering for literal argv arrays.
- Language lowering: `try`, assignment to compiler context properties, several property expressions, prefix operators, dynamic loop bounds, and parts of the CLI control flow are unsupported. Logical `&&`/`||` conditions short-circuit, and conditional expressions lower when their condition and both arms are supported. Literal booleans, simple user-function results, and `['literal', ...].includes(Bun.argv[n])` now lower in `if` conditions.
- Runtime strings and logging: dynamic values in `console.log` are not lowered.
- State/storage: only four persistent scalar registers (`r12`–`r15`) are available. Keep the established behavior that a fifth scalar variable fails compilation with a clear error; do not silently spill or expand that limit. Self-host code must be structured around that limit, while variable-sized/runtime state belongs in explicitly allocated memory such as `mmap` buffers.
- Compiler orchestration: the CLI's argument parsing, source loading, diagnostics, ELF layout, relocations, and output writing must all be representable in the native compiler or moved behind a small host interface.

The latest direct native compile does not produce a valid compiler output. Seven local imports are diagnosed as unsupported; the legacy `./parser/typescript` import is skipped in this mode. `codegen.createContext`, `Bun.file(...).text()`, `try`, property assignments, dynamic loops, ELF byte writing, and runtime collections/objects still need lowering or a host boundary. Dynamic native `ForOfStatement` iteration reports an unsupported diagnostic instead of crashing on the SoA AST; literal arrays and strings are unrolled. Literal `throw` and `throw new Error/TypeError/RangeError("message")` write the message to stderr and exit with status 1; thrown values and catch semantics remain unsupported. The deferred-error guard aborts before opening or truncating the requested output. Keep the four-register limit; self-host source must fit it without adding spilling. Native runtime strings propagate through simple conditional expressions, `path.basename` accepts those string registers, top-level environment comparisons scan `envp`, and the fs plugin lowers `readSync(fd, uint8Array)` for known-capacity buffers. These paths were exercised through the compiler. Self-host orchestration lives in `src/codegen/selfhost.ts` and is invoked by `bun run selfhost`; it remains outside `src/onde.ts` so its `Bun.spawn` call is not compiled into the compiler. These changes do not resolve the module, compiler-runtime, memory, or byte-buffer requirements above.

A previous attempt left a 238-byte ELF at `bin/onde-stage2-3089453`. Running it on `tests/hi.ts` exited with status 0 but did not create the requested output file. The current `bin/onde` was also verified to emit a 238-byte ELF with the same no-op behavior. These are stale invalid artifacts, not completed native builds. The current deferred-error guard prevents the latest Bun-driven failing compile from overwriting its requested output.

These blockers are ordered dependencies, not just the two final `writeSync` diagnostics: native Onde cannot parse `src/onde.ts` without its frontend adapter (currently backed by `typescript`; the checked-in `lib/typescript.js` is about 8.8 MB), and it cannot link the local compiler modules that provide the parser's consumers and code generator. The lowering backend now imports an internal `SyntaxKind` table and uses type-only TypeScript imports; `src/parser.ts` is the only runtime module that calls TypeScript's parser. This isolates the dependency but does not bundle or replace it. Only after a frontend/module strategy exists can lowering `createContext`, dynamic collections/objects, and `Bytes.bytes()` produce a meaningful compiler binary. Treat the two `writeSync` diagnostics as the last reported errors in traversal, not the whole self-host scope.

The latest `bun test tests/compile tests/parser` run reports **280 passed, 0 failed** across 31 files (654 assertions). It includes native SoA lowering checks for blocks, basic `for` loops, and single diagnostics for unsupported property conditions. The bootstrap smoke test using the current Bun-compiled `bin/onde` still prints the expected `tests/hi.ts` output; this is not evidence of native self-hosting. Keep the 0.2.0 checkpoint marked blocked until a native-generated compiler can rebuild and pass the bootstrap smoke check.

This is an initial blocker list, not a complete inventory. Use compiler warnings from the self-host attempt as the next source of work items.

## Portability inventory for a new OS

A new OS target affects more than the ELF header. Track these boundaries independently:

1. **Executable format and loader** — ELF headers/program headers, entry point, segment permissions/alignment, data placement, and how the target OS loads executables. The current emitter is Linux ELF-specific.
2. **CPU and ABI** — x86-64 instruction encodings, entry register/stack contract, syscall clobbers, calling convention, and callee-saved registers. A different CPU needs a separate machine-code backend.
3. **System calls** — syscall numbers, argument registers, error returns, file descriptors, mmap flags/protections, and process exit behavior. `src/syscall.ts` and `src/plugins/fs.ts` currently encode Linux conventions.
4. **Host/bootstrap runtime** — Bun APIs used by the compiler CLI and plugin discovery (`Bun.argv`, `Bun.file`, `Bun.spawn`, `process.env`, Node-compatible `fs`, package.json lookup). The bootstrap runtime may differ from the target runtime.
5. **Filesystem and paths** — path syntax, permissions/modes, open flags, binary writes, executable-bit handling, and output path behavior.
6. **Memory model** — address width, page size, mmap availability, W^X policy, relocation range, and alignment constraints.
7. **Plugin/API surface** — builtins that lower to target-specific syscalls or runtime behavior need target implementations or must be diagnosed as unavailable.
8. **Tests and artifacts** — compile-and-run tests, ELF inspection, security scanner rules, expected syscall behavior, and target-specific generated binaries must be split or parameterized by target.

Keep the frontend/parser separate from these target-specific layers. A port is ready for its first smoke checkpoint when it can build a minimal executable, print a known string, exit with a known status, and pass format/permission inspection on that OS.
