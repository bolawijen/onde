import { Worker as NodeWorker } from "node:worker_threads";

type WorkerMessageHandler = ((event: MessageEvent<unknown>) => void) | null;
type WorkerErrorHandler = ((event: ErrorEvent) => void) | null;

class NodeWebWorkerAdapter {
  onmessage: WorkerMessageHandler = null;
  onerror: WorkerErrorHandler = null;
  private readonly worker: NodeWorker;

  constructor(target: string | URL) {
    this.worker = new NodeWorker(new URL("./node-worker-entry.ts", import.meta.url), {
      workerData: { target: String(target) },
      execArgv: process.execArgv,
    });
    this.worker.on("message", (data: unknown) => {
      this.onmessage?.({ data } as MessageEvent<unknown>);
    });
    this.worker.on("error", (error: Error) => {
      this.onerror?.({ message: error.message } as ErrorEvent);
    });
  }

  postMessage(message: unknown): void {
    this.worker.postMessage(message);
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

/** Install the web-worker-shaped host surface expected by the native compiler. */
export function installNodeWorkerHost(): void {
  Reflect.set(globalThis, "Worker", NodeWebWorkerAdapter);
}
