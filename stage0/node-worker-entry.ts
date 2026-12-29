import { parentPort, workerData } from "node:worker_threads";

type WorkerEvent = { data: unknown };
type WorkerScope = {
  onmessage?: (event: WorkerEvent) => void;
  postMessage: (message: unknown, transfer?: ArrayBuffer[]) => void;
};
type WorkerData = { target?: unknown };

if (parentPort === null)
  throw new Error("Stage0 Node worker has no parent port");

const target = (workerData as WorkerData).target;
if (typeof target !== "string")
  throw new TypeError("Stage0 Node worker target must be a module URL");

const scope: WorkerScope = {
  postMessage(message, transfer) {
    if (transfer === undefined) parentPort.postMessage(message);
    else parentPort.postMessage(message, transfer);
  },
};
Object.defineProperty(globalThis, "self", { value: scope, configurable: true });

await import(target);
parentPort.on("message", (data: unknown) => {
  scope.onmessage?.({ data });
});
