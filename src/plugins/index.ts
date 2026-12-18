// Static API registry. Importing a spec has no registration side effects.
import type { OndeModule } from "../plugin";
import { api as consoleApi } from "./console";
import { api as processApi } from "./process";
import { api as pathApi } from "./path";
import { api as fsApi } from "./fs";
import { api as bunApi } from "./bun";
import { api as mathApi } from "./math";
import { api as arrayApi } from "./array";
import { api as arrayBufferApi } from "../api/ArrayBuffer";
import { api as dataViewApi } from "../api/DataView";
import { api as mapApi } from "../api/Map";
import { api as setApi } from "../api/Set";
import { api as textEncoderApi } from "../api/TextEncoder";

export const modules: OndeModule[] = [
  ...consoleApi, ...processApi, ...pathApi, ...fsApi, ...bunApi, ...mathApi,
  ...arrayApi, ...arrayBufferApi, ...dataViewApi, ...mapApi, ...setApi,
  ...textEncoderApi,
];

// Always-on syntax lowerers are not global API modules.
export * from "../codegen/object";
export * from "../codegen/array";
export * from "../codegen/string";
