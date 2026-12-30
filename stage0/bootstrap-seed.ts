import { installThreadShim } from "./thread-shim";

installThreadShim();
await import("../bin/onde");
