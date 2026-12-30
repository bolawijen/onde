import { describe } from "bun:test";
import { installThreadShim } from "./thread-shim";

// Stage0 compatibility is loaded only by the Stage0 test runner.
Object.assign(globalThis, { describe });
installThreadShim();
