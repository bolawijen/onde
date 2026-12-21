import { describe } from "bun:test";

// A few legacy suites use describe without importing it. Keep their runtime
// compatibility local to the test runner rather than changing each test file.
Object.assign(globalThis, { describe });
