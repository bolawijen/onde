import { parseParserTask } from "../node_modules/compiler/parser-task";
import type { ParserResult, ParserTask } from "../node_modules/compiler/parser-task";

type ParserThread = { asyncJoin(): Promise<ParserResult> };
type ParserThreadConstructor = new (
  run: typeof parseParserTask, task: ParserTask,
) => ParserThread;
type ThreadRuntime = typeof globalThis & { Thread?: ParserThreadConstructor };

/** Worker-backed Thread compatibility for the Stage0 seed process only. */
export class ThreadShim implements ParserThread {
  private result: Promise<ParserResult>;

  constructor(run: typeof parseParserTask, task: ParserTask) {
    if (run !== parseParserTask)
      throw new TypeError("Stage0 Thread shim only supports parser tasks");

    const worker = new Worker(new URL("../node_modules/compiler/worker.ts", import.meta.url).href);
    this.result = new Promise((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ParserResult>) => {
        worker.terminate();
        const result = event.data;
        if (result.sourcePath !== task.sourcePath || result.sourceId !== task.sourceId) {
          reject(new Error("parser worker returned a mismatched source identity"));
          return;
        }
        if (result.error !== undefined) {
          reject(new SyntaxError(result.error + " in " + result.sourcePath));
          return;
        }
        if (!(result.source instanceof Uint8Array) ||
            !Array.isArray(result.specifiers) ||
            !Array.isArray(result.exportNames) ||
            !Array.isArray(result.exportTargets) ||
            !Array.isArray(result.exportSpecifiers) ||
            typeof result.requiresGlobalStorage !== "boolean" ||
            result.exportNames.length !== result.exportSpecifiers.length ||
            result.exportNames.length !== result.exportTargets.length) {
          reject(new TypeError("parser worker returned an invalid result"));
          return;
        }
        resolve(result);
      };
      worker.onerror = (event: ErrorEvent) => {
        worker.terminate();
        reject(new Error("parser worker failed for " + task.sourcePath + ": " + event.message));
      };
      try {
        worker.postMessage(task);
      } catch (error) {
        worker.terminate();
        reject(error);
      }
    });
  }

  asyncJoin(): Promise<ParserResult> {
    return this.result;
  }
}

/** Install the shim only in the Stage0 seed process when native Thread is absent. */
export function installThreadShim(): void {
  const runtime = globalThis as ThreadRuntime;
  if (runtime.Thread === undefined) runtime.Thread = ThreadShim;
}
