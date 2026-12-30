import { parseParserTask } from "../node_modules/compiler/parser-task";
import { isParserResultColumns } from "../node_modules/compiler/parser-result-validation";
import type {
  ParserResultColumns, ParserTaskColumns,
} from "../node_modules/compiler/parser-columns";

type ParserThread = { asyncJoin(): Promise<ParserResultColumns> };
type ParserThreadConstructor = new (
  run: typeof parseParserTask, tasks: ParserTaskColumns,
) => ParserThread;
type ThreadRuntime = typeof globalThis & { Thread?: ParserThreadConstructor };

/** Worker-backed Thread compatibility for the Stage0 seed process only. */
export class ThreadShim implements ParserThread {
  private result: Promise<ParserResultColumns>;

  constructor(run: typeof parseParserTask, tasks: ParserTaskColumns) {
    if (run !== parseParserTask)
      throw new TypeError("Stage0 Thread shim only supports parser tasks");
    if (tasks.sourcePaths.length !== tasks.sourceIds.length)
      throw new RangeError("parser task columns have different lengths");

    const worker = new Worker(new URL("../node_modules/compiler/worker.ts", import.meta.url).href);
    this.result = new Promise((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ParserResultColumns>) => {
        worker.terminate();
        const result = event.data;
        if (!isParserResultColumns(result) || result.sourceIds.length !== tasks.sourceIds.length) {
          reject(new TypeError("parser worker returned invalid result columns"));
          return;
        }
        for (let i = 0; i < tasks.sourceIds.length; i++) {
          if (result.sourcePaths[i] !== tasks.sourcePaths[i] ||
              result.sourceIds[i] !== tasks.sourceIds[i]) {
            reject(new Error("parser worker returned mismatched source identity"));
            return;
          }
        }
        resolve(result);
      };
      worker.onerror = (event: ErrorEvent) => {
        worker.terminate();
        reject(new Error("parser worker failed: " + event.message));
      };
      try {
        worker.postMessage(tasks);
      } catch (error) {
        worker.terminate();
        reject(error);
      }
    });
  }

  asyncJoin(): Promise<ParserResultColumns> {
    return this.result;
  }
}

/** Install the shim only in the Stage0 seed process when native Thread is absent. */
export function installThreadShim(): void {
  const runtime = globalThis as ThreadRuntime;
  if (runtime.Thread === undefined) runtime.Thread = ThreadShim;
}
