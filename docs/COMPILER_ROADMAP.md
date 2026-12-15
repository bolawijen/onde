# Onde Compiler Roadmap

> Roadmap arsitektur dan tahapan implementasi compiler Onde. Untuk status blocker dan hasil CI terkini, lihat [SELFHOST.md](./SELFHOST.md).

## Arah proyek

Onde dikembangkan sebagai bahasa dan compiler self-hosted. Target eksekusi saat ini adalah machine code (backend ELF yang sedang dikembangkan), bukan runtime JavaScript, VM, atau JIT.

Prinsip:
- Self-host-first: compiler harus mampu mengompilasi source-nya sendiri dan membangun ulang dirinya.
- Semantik bahasa mengikuti model nilai dan perilaku JavaScript/TypeScript yang ditetapkan Onde, tanpa harus menjadi JS runtime.
- Untuk bootstrap, prioritaskan TypeScript syntax stripping yang dibutuhkan; bukan full TypeScript type checker.
- Pisahkan frontend, semantic/lowering IR, dan backend agar target baru tidak memerlukan frontend baru.
- Performance-first, tetapi optimasi harus didukung benchmark dan profiling.
- SoA adalah preferensi untuk data yang cocok, bukan aturan mutlak.
- Pertahankan TypeScript/Bun bootstrap sebagai seed sampai self-host terbukti stabil.

## Peta fase

| Fase | Fokus | Kriteria keluar |
|---|---|---|
| 0 | Kontrak dan batas compiler | Input/output tiap tahap jelas |
| 1 | Value identity dan storage | Global, local, virtual value, dan spill punya identitas berbeda |
| 2 | Function frame dan ABI | Parameter, call, return, dan stack alignment benar |
| 3 | Virtual register allocation | Allocator terhubung ke lowering dan emitter |
| 4 | Module graph dan linking | Import/export lintas module ter-resolve |
| 5 | Frontend dan lowering | Source compiler dapat diparse dan diturunkan tanpa parser lama |
| 6 | Object, memory, builtins, host | Runtime/host contract yang dibutuhkan compiler tersedia |
| 7 | Self-host build | Compiler membangun dirinya dan hasilnya dapat rebuild |
| 8 | Bootstrap independence | Jalur self-host tidak bergantung parser TypeScript lama |
| 9 | CLI developer workflow | `onde --watch` dan `onde test` siap dipakai |
| 10 | Performance dan optimasi | Performa compiler dan executable terukur terpisah |
| 11 | Backend tambahan | Frontend dan IR dapat dipakai target lain |

Fase menunjukkan urutan dependensi, bukan larangan mengerjakan test, diagnostic, dan benchmark secara paralel.

## Fase 0 — Kontrak compiler

Tetapkan kontrak dan batas tanggung jawab:
1. Source loading dan parsing.
2. AST dan informasi semantic.
3. Lowering / intermediate representation (IR).
4. Virtual value dan storage location.
5. Control-flow graph dan data-flow analysis.
6. Register allocation dan stack-frame layout.
7. Target-specific instruction emission.
8. Executable/object-file writing dan host services.

Resolusi import dan symbol harus dilakukan melalui module graph dan symbol table. Codegen tidak boleh mem-parsing raw import text atau menebak symbol berdasarkan nama.

**Exit criteria**
- Setiap tahap memiliki input/output contract.
- Unsupported syntax menghasilkan diagnostic pada tahap yang tepat.
- Test parser, codegen, dan end-to-end menguji kontrak masing-masing.

## Fase 1 — Value identity dan storage

Pisahkan konsep:
- **Virtual value/register:** identitas nilai compiler-level; tidak dibatasi jumlah register CPU.
- **Physical register:** register CPU yang dipilih allocator dan dibatasi ABI.
- **Local stack slot:** identitas stabil untuk binding local fungsi.
- **Spill slot:** lokasi frame untuk virtual value yang tidak dapat terus berada di register.
- **Global storage:** penyimpanan binding tingkat module/program, terpisah dari local fungsi.

Pekerjaan:
1. Pisahkan global storage dan local storage.
2. Berikan setiap local identitas binding dan stack-slot yang stabil; identitas harus mengikuti lexical scope, bukan hanya nama identifier yang di-intern.
3. Pastikan shadowing pada nested block menghasilkan slot berbeda dan lookup selalu memilih binding terdekat.
4. Buat local read/write location-aware.
5. Pindahkan global/module binding dari register callee-saved ke storage data yang addressable; akses global harus memakai load/store location-aware dan tidak dibatasi jumlah register.
6. Migrasikan mutation, call argument, array, dan seluruh jalur akses local/global lain ke storage location.
7. Pisahkan jumlah parameter fungsi dari jumlah register argumen ABI.
8. Hapus batas enam local dari jalur produksi.

**Catatan implementasi saat ini (15 Desember 2026):** Global binding mendapat slot 8-byte di `internPool` yang dipetakan sebagai segmen ELF data RW/NX. `NameLocation` global menyimpan offset data dan optional alias register untuk enam global awal; jalur data-slot telah mencakup identifier load/store, assignment, compound assignment, increment/decrement, condition operand, call argument, array/object allocation, dan akses buffer. Test compile mencakup 100 global, global array/object/typed-array, serta mutasi global dari fungsi. Jalur kompatibilitas `readNameId`/`writeNameId` masih ada sehingga migrasi global belum tuntas. Local slot identity, lexical shadowing, frame prologue/epilogue, dan rbp-relative local stack-slot helpers sudah tersedia; audit consumer local yang tersisa tetap diperlukan sebelum menganggap seluruh local access dimigrasikan. Frame sizing masih memakai estimasi AST-node sebagai upper bound, bukan prepass binding yang presisi. Register allocator masih berdiri sendiri: production lowering belum menghasilkan virtual-register IR yang dikonsumsi allocator dan spill/reload belum terintegrasi.

**CI checkpoint terakhir yang selesai:** commit `b94f65274fa55e158f9286d58450eec357011316`, Actions run `49507598291`. Unit (3), parser (92), compile (166), dan codegen (64) tests lulus; bootstrap executable berhasil dibuat. Self-host lowering gate gagal dengan `3007 unsupported construct(s)`, sehingga stage 2/rebuild belum terbukti. Angka tersebut adalah diagnostic events, bukan jumlah bug unik. `Array.isArray` compile/codegen tests kini lulus.

**Exit criteria**
- 7, 16, 100, dan lebih banyak local dapat dikompilasi dan dijalankan.
- Global dan local tidak saling menimpa.
- Nested scope, mutation, branch, loop, dan call mempertahankan nilai.

## Fase 2 — Function frame dan ABI

Pekerjaan:
1. Gunakan `rbp` sebagai frame pointer; jangan gunakan sebagai local variable register.
2. Hubungkan frame layout dengan function emitter.
3. Implementasikan prologue/epilogue dan frame allocation.
4. Hubungkan parameter ke lokasi masuk dan local slot/register sesuai kontrak.
5. Pastikan stack alignment sebelum setiap call.
6. Tangani callee-saved/caller-saved register sesuai ABI.
7. Pastikan return value dan jalur return konsisten.

**Exit criteria**
- Function dengan banyak local/parameter, nested call, dan return bercabang benar.
- Stack pointer selalu memenuhi alignment ABI.
- Frame local dan spill tidak overlap.

## Fase 3 — Virtual register allocation

Pekerjaan:
1. Pastikan lowering produksi menghasilkan virtual-register use/def.
2. Bentuk CFG dan liveness dari IR produksi.
3. Jalankan allocator pada fungsi hasil lowering.
4. Terapkan hasil allocation (register atau spill slot) pada emitter.
5. Implementasikan spill store dan reload.
6. Tangani register constraints untuk call, ABI, dan instruksi khusus.
7. Tambahkan allocator diagnostics dan statistik.

**Exit criteria**
- Jumlah virtual value tidak dibatasi jumlah physical register.
- Nilai live tetap benar ketika register pressure memerlukan spill.
- Branch, loop, call, dan register reuse lulus integration tests.
- Test tekanan register mencakup 6, 16, 64, dan 256 live values.

## Fase 4 — Module graph dan linking

Pekerjaan:
1. Selesaikan import/export resolution lintas module.
2. Resolve function dan constant symbol dari module graph.
3. Dukung dependency transitive, deduplication, dan circular dependency sesuai kontrak.
4. Hapus type-only import dari runtime graph.
5. Pastikan plugin/helper emitter hanya tersedia melalui symbol/import contract yang eksplisit.

**Batas import/linker yang telah diverifikasi:** Module graph memiliki resolver berbasis importer/source identity, dependency transitive, deduplication, cycle tracking, named import dan alias function, namespace import untuk function serta numeric constant, dan type-only erasure. Ini belum sama dengan dukungan ESM penuh. Default import, default export assignment, seluruh bentuk re-export, mutable module-level state, dan package resolution tidak boleh diasumsikan tersedia tanpa test/linker implementation khusus. Dependency modules masih dikompilasi melalui shared compiler tables; collision symbol lintas source harus tetap menjadi diagnostic, bukan diam-diam digabung.

**Exit criteria**
- Compiler source dan dependency graph ter-resolve tanpa missing symbol.
- Tidak ada codegen yang membaca raw import text.
- Test mencakup transitive import, duplicate import, cycle, dan type-only import.

## Fase 5 — Frontend dan lowering

Implementasikan syntax sesuai kebutuhan source compiler, dengan test per construct.

Urutan awal:
1. Identifier, literal, parenthesized expression.
2. Unary dan binary expression.
3. Property dan element access.
4. Function call dan argument.
5. Conditional expression.
6. `if`, `while`, `for`, `for...of`.
7. `break`, `continue`, dan `return`.
8. Array dan object literal.
9. Template, `new`, dan sintaks lain yang digunakan source compiler.
10. Exception syntax seperti `try` dan `throw`, sesuai kebutuhan semantic/runtime.

Setiap construct harus memiliki positive, negative, edge-case, dan end-to-end tests. Diagnostic parent tidak boleh menutupi construct child yang sebenarnya belum didukung.

**Exit criteria**
- Seluruh source compiler dapat diparse dan diturunkan melalui frontend Onde.
- Jalur self-host tidak membutuhkan TypeScript parser adapter.
- Syntax support memiliki test coverage yang eksplisit.

## Fase 6 — Object, memory, builtins, dan host

Pekerjaan:
1. Finalisasi object layout dan property access.
2. Tetapkan kontrak array, typed array, byte buffer, dan memory access.
3. Pisahkan metadata length/capacity/pointer dari property-layout metadata.
4. Implementasikan builtin yang benar-benar dibutuhkan compiler.
5. Tetapkan host interface untuk filesystem, argv, environment, process, dan output.
6. Pisahkan operasi host dari operasi yang harus menjadi machine code.
7. Tambahkan negative tests untuk builtin overload dan argument shape yang belum didukung.

**Exit criteria**
- Source compiler dapat memakai struktur data dan operasi runtime yang diperlukan.
- Tidak ada builtin/emitter yang terdaftar tanpa kontrak semantik dan test.
- Host interface cukup untuk build compiler tanpa membocorkan ketergantungan Bun ke jalur self-host.

## Fase 7 — Self-host build dan rebuild

Validasi bertahap:
1. Bootstrap TypeScript/Bun membangun compiler Onde.
2. Compiler hasil build pertama mengompilasi source compiler yang sama.
3. Executable hasil build pertama lulus smoke test.
4. Compiler hasil build pertama membangun compiler lagi.
5. Hasil build kedua lulus smoke test dan regression tests.

**Exit criteria**
- Bootstrap build tetap lulus.
- Self-host build pertama berhasil.
- Compiler hasil build pertama dapat membangun ulang source compiler.
- Hasil build kedua dapat dijalankan dan lulus test.
- Build dapat diulang dengan hasil yang konsisten.

Jangan menyatakan self-host selesai hanya karena unit tests hijau atau ELF berhasil dibuat.

## Fase 8 — Bootstrap independence

Setelah Fase 7 lulus:
1. Lepaskan TypeScript parser adapter dari jalur self-host.
2. Lepaskan ketergantungan `lib/typescript.js` dari jalur self-host.
3. Jadikan Onde compiler sebagai jalur utama pengembangan compiler.
4. Pertahankan bootstrap sebagai recovery/distribution tool jika masih berguna.
5. Tambahkan CI untuk memastikan jalur self-host tidak diam-diam kembali memakai parser lama.

**Exit criteria**
- Self-host build dan rebuild tidak membutuhkan parser/compiler lama.
- Bootstrap tetap tersedia terpisah bila dibutuhkan.
- CI menguji bootstrap dan self-host sebagai jalur yang berbeda.

## Fase 9 — Performance dan optimasi

Ukur dua sasaran secara terpisah.

| Area | Metrik |
|---|---|
| Compiler | Compile time, throughput source, peak RSS, allocation |
| Executable | Runtime, startup, memory, throughput |
| Codegen | Instruction count, spill/reload, frame size, binary size |

Prioritas optimasi setelah correctness:
1. Register allocation, spill/reload, dan register pressure.
2. Function call dan stack-frame overhead.
3. Loop dan branch codegen.
4. Array/object/memory access.
5. String dan buffer operations.
6. Compile-time data structures dan allocation.

Gunakan Onde Arena untuk regression tracking. Pisahkan benchmark startup dari runtime compute. Jalankan workload kecil, sedang, dan besar; validasi output dan input workload agar perbandingan antar-compiler dan antar-target adil.

**Exit criteria**
- Benchmark reproducible dengan environment dan compiler flags tercatat.
- Baseline compiler-time dan runtime tersedia.
- Setiap optimasi menunjukkan dampak dan regression-nya.
- Tidak ada klaim performa dari workload yang didominasi startup.

## Fase 10 — Backend tambahan

Setelah frontend dan semantic/lowering contract stabil, tambahkan backend lain tanpa menggandakan parser.

Target masa depan:
- Machine code / ELF (target saat ini).
- JavaScript untuk browser.
- JavaScript untuk Node.
- JavaScript untuk Bun.
- Target GTK melalui backend/runtime integration yang sesuai.
- Target lain sesuai kebutuhan.

Setiap backend harus mempertahankan semantik Onde dan mendefinisikan host/runtime capability secara eksplisit. JavaScript output adalah target compile-time, bukan perubahan arah menjadi JS VM/JIT.

**Exit criteria**
- Frontend dan semantic IR yang sama dapat dipakai lintas backend.
- Target-specific runtime/host API terisolasi.
- Conformance tests memastikan semantik konsisten antar-target.

## Svelte — Browser UI dan OS UI

Svelte menjadi salah satu jalur utama pengembangan UI Onde dengan dua target: **Browser UI** dan **OS UI**. Keduanya memakai model component dan authoring Svelte sejauh memungkinkan, tetapi tidak diasumsikan memakai renderer atau host runtime yang sama.

Svelte bukan backend machine-code. Integrasinya berada di atas frontend/compiler Onde dan target platform:
- **Browser UI:** Svelte component menjadi aplikasi web dengan output JavaScript untuk browser.
- **OS UI:** Svelte component menjadi UI aplikasi native melalui host adapter dan renderer platform, misalnya GTK. Target OS UI tidak boleh sekadar menjalankan output DOM/browser di dalam webview lalu dianggap native.

### Browser UI

1. Gunakan compiler resmi Svelte sebagai jalur interop awal untuk mengubah `.svelte` menjadi JavaScript.
2. Kompilasi output JavaScript melalui backend JS Onde setelah subset syntax, module graph, dan runtime contract memadai.
3. Integrasikan Svelte runtime, CSS, asset pipeline, module resolution, browser APIs, dan build tooling.
4. Uji component, props, events, bindings, reactivity, lifecycle, slots/snippets, transitions, dan SSR/hydration bila ditargetkan.

### OS UI

1. Definisikan OS UI host contract: window, application lifecycle, event loop, input, accessibility, layout, drawing, clipboard, filesystem, dan resource management.
2. Buat adapter Svelte ke UI runtime native. Evaluasi apakah compiler Svelte dapat dipakai sebagai frontend dengan custom lowering, atau diperlukan transform/compiler integration khusus.
3. Petakan component, props, events, bindings, reactivity, lifecycle, dan composition ke widget/native view model.
4. Integrasikan renderer dan widget toolkit platform, dengan GTK sebagai target awal yang dapat dievaluasi.
5. Pisahkan styling dan layout semantics yang khusus browser (DOM/CSS) dari styling/layout native; tentukan subset bersama dan extension platform secara eksplisit.
6. Pastikan UI update, event dispatch, memory ownership, dan lifecycle tidak bergantung pada DOM atau browser runtime.

Jangan menganggap output JavaScript Svelte untuk DOM otomatis dapat dirender sebagai GTK/native UI. Berbagi syntax dan component model tidak berarti berbagi renderer.

### Tahapan implementasi

1. **Svelte authoring contract:** tetapkan versi Svelte, syntax yang didukung, component model, dan conformance tests.
2. **Browser pipeline:** buktikan build aplikasi Svelte ke JavaScript browser melalui compiler resmi.
3. **Onde JS target:** penuhi module/runtime/browser contracts yang diperlukan agar output Svelte dapat dikompilasi oleh Onde.
4. **Native UI prototype:** buktikan satu component Svelte dapat menjadi widget native melalui adapter/renderer GTK; validasi event, state update, layout, dan lifecycle.
5. **Cross-target component model:** identifikasi subset component yang dapat dipakai bersama dan dokumentasikan perbedaan browser/native.
6. **Production integration:** build graph, assets, CSS/theme, diagnostics, debugging, packaging, dan platform-specific APIs.

**Exit criteria**
- Aplikasi Svelte berjalan di browser melalui target JavaScript Onde.
- Aplikasi Svelte dapat menghasilkan UI native melalui OS UI host, tanpa mengandalkan DOM/webview sebagai renderer.
- Component model bersama dan perbedaan platform terdokumentasi.
- Conformance tests mencakup props, events, bindings, reactivity, lifecycle, composition, styling/layout, dan module imports.
- Browser dan OS UI memiliki host/runtime contract terpisah.
- Integrasi Svelte tidak menjadi ketergantungan bootstrap atau blocker self-host compiler.

## Struktur test

Pemisahan berdasarkan kontrak yang diuji, bukan semata-mata apakah test menyentuh parser.

| Direktori | Tanggung jawab |
|---|---|
| `tests/parser/` | Lexer, parser, AST, syntax |
| `tests/codegen/` | Lowering, instruction emission, register allocation, frame, ABI |
| `tests/compile/` | Integrasi compiler dari API hingga hasil kompilasi |
| `tests/compile/controls/` | Integrasi control flow |
| `tests/compile/modules/` | Integrasi module graph dan linking |

Skenario `parse()` boleh berada di `tests/compile` jika yang diuji adalah perilaku compiler melalui API tersebut. Jangan menduplikasi seluruh parser unit tests di sana.

## Prioritas implementasi

### P0 — Fondasi yang memblokir self-host
1. Pisahkan global/local storage.
2. Local stack-slot identity.
3. Function frame dengan `rbp`.
4. Hubungkan local load/store ke frame layout.
5. Hapus batas enam local pada jalur produksi.
6. Integrasikan virtual-register allocator dan spill/reload.

### P1 — Lengkapi jalur kompilasi source compiler
7. Module graph dan symbol resolution.
8. Expression lowering.
9. Control-flow lowering.
10. Object/memory dan builtins.
11. Host interface dan executable boundary.

### P2 — Buktikan bootstrap independence
12. Self-host build pertama.
13. Rebuild dari compiler hasil build pertama.
14. Lepaskan parser lama dari jalur self-host.

### P3 — CLI developer workflow (setelah self-host)
15. Implementasikan `onde --watch`: pantau perubahan source dan dependency, lalu jalankan ulang proses build secara otomatis. Hindari rebuild yang tidak perlu dan pastikan error build tidak mematikan watcher.
16. Implementasikan `onde test`: temukan dan jalankan test project, teruskan exit code, dan tampilkan ringkasan pass/fail yang konsisten.
17. Integrasikan keduanya dengan project/configuration model Onde, diagnostic compiler, dan CI.
18. Tambahkan tests untuk file change, dependency change, build failure lalu recovery, test discovery, dan test failure reporting.

### P4 — Optimasi dan ekspansi
19. Benchmark compiler dan executable secara terpisah.
20. Optimasi berdasarkan profiling.
21. Backend JavaScript dan target lain.
22. Integrasi framework Svelte melalui JavaScript target.
## Sprint awal yang disarankan

### Sprint 1 — Storage dan frame
- Audit seluruh pemakaian local/global read/write.
- Migrasikan local ke stack-slot identity.
- Hubungkan frame layout dan function emitter.
- Implementasikan prologue/epilogue dengan `rbp`.
- Hubungkan parameter dan return ke ABI.
- Hilangkan batas enam local di jalur produksi.
- Tambahkan integration tests 7, 16, dan 100 locals; sertakan mutation, nested call, branch, dan loop.

### Sprint 2 — Register allocation
- Hubungkan lowering ke virtual-register IR.
- Bentuk use/def, CFG, dan liveness dari IR produksi.
- Integrasikan allocator ke emitter.
- Implementasikan spill/reload.
- Tambahkan pressure tests untuk banyak live values, branch, loop, dan call.

### Sprint 3 — Self-host blockers
- Selesaikan module graph dan symbol resolution.
- Lengkapi expression dan control-flow lowering.
- Lengkapi object/memory, builtins, dan host contract.
- Jalankan self-host CI dan urutkan ulang pekerjaan berdasarkan diagnostic terbaru.

### Sprint 4 — CLI developer workflow (setelah self-host)
- Rancang lifecycle dan filtering file untuk `onde --watch`.
- Watch source dan dependency; debounce event dan hindari duplicate build.
- Pertahankan watcher saat build gagal, lalu rebuild saat source diperbaiki.
- Rancang test discovery dan command execution untuk `onde test`.
- Standarkan output, exit code, dan diagnostic test.
- Tambahkan integration tests untuk watch/recovery dan test discovery/failure.

## Definition of done

Compiler dianggap mencapai milestone self-host apabila:
- Source compiler diproses frontend Onde.
- Compiler dibangun tanpa parser TypeScript lama pada jalur self-host.
- Executable hasil build pertama berjalan.
- Executable tersebut membangun ulang compiler.
- Hasil build kedua berjalan dan lulus regression tests.
- Bootstrap tetap tersedia sebagai jalur terpisah sampai independence terbukti.
