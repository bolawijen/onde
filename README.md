# onde

**onde** is an experimental project exploring direct compilation of TypeScript to native ELF executables and stripped-down toolchains, forked from the TypeScript compiler codebase.

---

## ⚖️ Upstream Attribution & Open Source Notice

`onde` is a derivative work based on [Microsoft TypeScript](https://github.com/microsoft/TypeScript), originally licensed under the [Apache License, Version 2.0](LICENSE.txt).

- **Original Project**: [TypeScript](https://www.typescriptlang.org/) by Microsoft Corporation.
- **Fork Checkpoint**: Forked from [**TypeScript 6.0.3**](https://github.com/microsoft/TypeScript/commits/050880ce59e30b356b686bd3144efe24f875ebc8/) — the latest and final JavaScript-based release of TypeScript before Microsoft transitioned active compiler development to [`typescript-go`](https://github.com/microsoft/typescript-go).
- **Disclaimer**: This project is an independent open-source initiative and is **not** affiliated with, sponsored by, or endorsed by Microsoft Corporation. TypeScript is a registered trademark of Microsoft Corp.

All original Microsoft copyright notices and third-party notices are preserved in [`LICENSE.txt`](LICENSE.txt), [`NOTICE`](NOTICE), and [`ThirdPartyNoticeText.txt`](ThirdPartyNoticeText.txt).

---

## ⚙️ Architecture & Scope

- **Frontend (Parser & AST):** Reuses Microsoft's TypeScript parser and AST engine.
- **Backend (Emitter):** Custom bytecode and native ELF generator (targeting Linux x86_64).
- **Current Status:** Active development of the native self-host compiler on the `feat/native-compiler` branch. The work is focused on making Onde compile its own compiler source, including the self-hosting frontend, code generation, module linking, and runtime/host interfaces. This path is experimental and is not yet the stable default compiler workflow.
- **Vision:** Evolve into a fast, native compiler alternative for TypeScript workflows.

---

## 🚀 Getting Started

### Prerequisites

- [Bun](https://bun.sh/) (v1.0+)

### Running / Compiling

```bash
# Compile with Bun
bun run src/onde.ts ./tests/hi.ts -o ./bin/hi.onde

# Run the generated native ELF binary (Linux x86_64)
./bin/hi.onde

# Compile with the native onde executable
./bin/onde ./tests/hi.ts -o ./bin/hi.onde
```

### Tests

Run the compiler test suite with Bun:

```bash
bun test tests/compile
```

The compile tests are kept in focused cases under `tests/compile`; they cover
the currently implemented compiler and runtime behavior.

### Development

Build the standalone bootstrap compiler with Bun:

```bash
bun build --compile ./src/onde.ts --outfile ./bin/onde
```

Use that compiler to build a target:

```bash
./bin/onde ./tests/hi.ts -o ./bin/hi.onde
./bin/hi.onde
```

Native self-host compiler development is active on `feat/native-compiler`.
Self-hosting is still experimental and remains under development; successful
individual compiler tests do not by themselves mean the full bootstrap pipeline
is complete. Use the Bun bootstrap command above to rebuild `bin/onde`.

---

## 📜 License

Licensed under the **Apache License, Version 2.0**.
See [LICENSE.txt](LICENSE.txt) and [NOTICE](NOTICE) for the full license text and copyright attribution details.
