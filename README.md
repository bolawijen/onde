# onde

**onde** is an experimental native compiler that parses TypeScript-like source with its own lexer and parser, then emits native ELF executables through a compact compiler backend.

---

## ⚖️ Upstream Attribution & Open Source Notice

`onde` is a derivative work based on [Microsoft TypeScript](https://github.com/microsoft/TypeScript), originally licensed under the [Apache License, Version 2.0](LICENSE.txt).

- **Original Project**: [TypeScript](https://www.typescriptlang.org/) by Microsoft Corporation.
- **Fork Checkpoint**: Forked from [**TypeScript 6.0.3**](https://github.com/microsoft/TypeScript/commits/050880ce59e30b356b686bd3144efe24f875ebc8/) — the latest and final JavaScript-based release of TypeScript before Microsoft transitioned active compiler development to [`typescript-go`](https://github.com/microsoft/typescript-go).
- **Disclaimer**: This project is an independent open-source initiative and is **not** affiliated with, sponsored by, or endorsed by Microsoft Corporation. TypeScript is a registered trademark of Microsoft Corp.

All original Microsoft copyright notices and third-party notices are preserved in [`LICENSE.txt`](LICENSE.txt), [`NOTICE`](NOTICE), and [`ThirdPartyNoticeText.txt`](ThirdPartyNoticeText.txt).

---

## ⚙️ Architecture & Scope

- **Frontend (Parser & AST):** Uses Onde's native lexer/parser and byte-backed structure-of-arrays AST. Native compilation does not load or call Microsoft's TypeScript parser.
- **Backend (Emitter):** Custom bytecode and native ELF generator (targeting Linux x86_64).
- **Current Status:** Direct bytecode/ELF emission.
- **Vision:** Aims to evolve into a fast, native compiler alternative for TypeScript workflows.

---

## 🚀 Getting Started

### Prerequisites

- [Bun](https://bun.sh/) (v1.0+)

### Running / Compiling

```bash
# Compile with Bun
bun ./bin/onde build ./tests/hi.ts -o ./bin/hi.onde

# Run the generated native ELF binary (Linux x86_64)
./bin/hi.onde

# Compile with the native onde executable
./bin/onde build ./tests/hi.ts -o ./bin/hi.onde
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
bun build --compile ./bin/onde --outfile ./bin/onde
```

Use that compiler to build a target:

```bash
./bin/onde build ./tests/hi.ts -o ./bin/hi.onde
./bin/hi.onde
```

Native compiler bootstrap is still experimental. The current compiler does not yet
emit a working executable when compiling `node_modules/onde/index.ts`; use the Bun bootstrap
command above to rebuild `bin/onde`. The current checkpoint and the affected
OS-portability layers are tracked in [docs/BOOTSTRAP.md](docs/BOOTSTRAP.md). The project
targets native compiler bootstrap for version 0.2.0; version 0.1.0 covers simple
programs such as `hi.ts`.

---

## 📜 License

Licensed under the **Apache License, Version 2.0**.
See [LICENSE.txt](LICENSE.txt) and [NOTICE](NOTICE) for the full license text and copyright attribution details.
