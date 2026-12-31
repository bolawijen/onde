import { Worker as NodeWorker } from "node:worker_threads";
import { parseParserTask } from "../node_modules/compiler/parser-task";
import { isParserResultColumns } from "../node_modules/compiler/parser-result-validation";
import { nodeWorkerExecArguments } from "./bootstrap-runtime";
import type {
  ParserResultColumns, ParserTaskColumns,
} from "../node_modules/compiler/parser-columns";

type ParserThread = { asyncJoin(): Promise<ParserResultColumns> };
type ParserThreadConstructor = new (
  run: typeof parseParserTask, tasks: ParserTaskColumns,
) => ParserThread;
type ThreadRuntime = typeof globalThis & { Thread?: ParserThreadConstructor };
const workerUrl = new URL("../node_modules/compiler/worker.ts", import.meta.url);

function validateResult(result: ParserResultColumns, tasks: ParserTaskColumns): ParserResultColumns {
  const taskPaths: string[] = tasks[0];
  const taskIds: number[] = tasks[1];
  if (!isParserResultColumns(
    result.sourcePaths, result.sourceIds, result.requiresGlobalStorage,
    result.sources, result.errors, result.specifierStarts, result.specifierCounts,
    result.specifiers, result.specifierTotals, result.exportStarts, result.exportCounts,
    result.exportNames, result.exportTargets, result.exportSpecifiers, result.exportTotals,
  ) || result.sourceIds.length !== taskIds.length)
    throw new TypeError("parser worker returned invalid result columns");
  for (let i = 0; i < taskIds.length; i++) {
    if (result.sourcePaths[i] !== taskPaths[i] ||
        result.sourceIds[i] !== taskIds[i])
      throw new Error("parser worker returned mismatched source identity");
  }
  return result;
}

function runWebWorker(tasks: ParserTaskColumns): Promise<ParserResultColumns> {
  const worker = new Worker(workerUrl.href);
  return new Promise((resolve, reject) => {
    worker.onmessage = event => {
      worker.terminate();
      try {
        resolve(validateResult(event.data as ParserResultColumns, tasks));
      } catch (error) {
        reject(error);
      }
    };
    worker.onerror = event => {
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

function runNodeWorker(tasks: ParserTaskColumns): Promise<ParserResultColumns> {
  const worker = new NodeWorker(workerUrl, {
    execArgv: nodeWorkerExecArguments(process.execArgv),
  });
  return new Promise((resolve, reject) => {
    worker.once("message", (result: unknown) => {
      void worker.terminate();
      try {
        resolve(validateResult(result as ParserResultColumns, tasks));
      } catch (error) {
        reject(error);
      }
    });
    worker.once("error", error => {
      void worker.terminate();
      reject(new Error("parser worker failed: " + error.message));
    });
    try {
      worker.postMessage(tasks);
    } catch (error) {
      void worker.terminate();
      reject(error);
    }
  });
}

/** Worker-backed Thread compatibility for the Stage0 seed process only. */
export class ThreadShim implements ParserThread {
  private result: Promise<ParserResultColumns>;

  constructor(run: typeof parseParserTask, tasks: ParserTaskColumns) {
    if (run !== parseParserTask)
      throw new TypeError("Stage0 Thread shim only supports parser tasks");
    if (tasks[0].length !== tasks[1].length)
      throw new RangeError("parser task columns have different lengths");
    this.result = typeof globalThis.Worker === "function"
      ? runWebWorker(tasks)
      : runNodeWorker(tasks);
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
