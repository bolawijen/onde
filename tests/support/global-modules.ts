import * as console from "../../node_modules/global/console";
import { moduleDefinitions } from "../../node_modules/global";
import { setGlobalModules } from "../../node_modules/global/registry";

const moduleIndex = moduleDefinitions[0].indexOf("console");
if (moduleIndex < 0) throw new Error("console global module is missing");
const memberStart = moduleDefinitions[4].length;
moduleDefinitions[2][moduleIndex] = memberStart;
moduleDefinitions[3][moduleIndex] = 2;
moduleDefinitions[4].push("log", "error");
moduleDefinitions[5].push(console.log, console.error);
setGlobalModules(moduleDefinitions);

export { moduleDefinitions };
