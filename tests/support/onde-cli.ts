import { installThreadShim } from "../../stage0/thread-shim";

installThreadShim();
await import("../../node_modules/onde/index.ts");
