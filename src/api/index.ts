// Static API registry. Each spec is defined here from exported TypeScript emitters.
import type { OndeModule } from "../plugin";
import * as ConsoleAPI from "../plugins/console";
import * as ProcessAPI from "../plugins/process";
import * as PathAPI from "../plugins/path";
import * as FsAPI from "../node_modules/fs";
import * as BunAPI from "../plugins/bun";
import * as MathAPI from "./Math";
import * as ArrayAPI from "./Array";
import * as ArrayBufferAPI from "./ArrayBuffer";
import * as DataViewAPI from "./DataView";
import * as MapAPI from "./Map";
import * as SetAPI from "./Set";
import * as TextEncoderAPI from "./TextEncoder";

export const modules: OndeModule[] = [
  ["console", "object", ["log", "error"], [ConsoleAPI.log, ConsoleAPI.error]],
  ["process", "object", ["exit", "cwd"], [ProcessAPI.exit, ProcessAPI.cwd]],
  ["path", "object", ["basename", "dirname", "extname", "join", "resolve"],
    [PathAPI.basename, PathAPI.dirname, PathAPI.extname, PathAPI.join, PathAPI.resolve]],
  ["fs", "object",
    ["openSync", "closeSync", "readSync", "readFileSync", "readdirSync", "existsSync", "chmodSync", "writeSync", "writevSync"],
    [FsAPI.openSync, FsAPI.closeSync, FsAPI.readSync, FsAPI.readFileSync, FsAPI.readdirSync, FsAPI.existsSync, FsAPI.chmodSync, FsAPI.writeSync, FsAPI.writevSync]],
  ["bun", "object", ["mmap", "spawn", "nanoseconds"], [BunAPI.mmap, BunAPI.spawn, BunAPI.nanoseconds]],
  ["Bun", "object", ["mmap", "spawn", "nanoseconds"], [BunAPI.mmap, BunAPI.spawn, BunAPI.nanoseconds]],
  ["Math", "object", ["max"], [MathAPI.max]],
  ["Array", "object", ["isArray"], [ArrayAPI.isArray]],
  ["ArrayBuffer", "object", ["constructor", "byteLength"], [ArrayBufferAPI.construct, ArrayBufferAPI.byteLength]],
  ["DataView", "object", ["constructor", "getUint8", "setFloat64", "byteLength"],
    [DataViewAPI.construct, DataViewAPI.getUint8, DataViewAPI.setFloat64, DataViewAPI.byteLength]],
  ["Map", "object", ["constructor", "set", "get", "has", "delete", "clear", "size"],
    [MapAPI.construct, MapAPI.set, MapAPI.get, MapAPI.has, MapAPI.deleteEntry, MapAPI.clear, MapAPI.size]],
  ["Set", "object", ["constructor", "add", "has", "delete", "clear", "size"],
    [SetAPI.construct, SetAPI.add, SetAPI.has, SetAPI.deleteEntry, SetAPI.clear, SetAPI.size]],
  ["TextEncoder", "object", ["constructor", "encode"], [TextEncoderAPI.construct, TextEncoderAPI.encode]],
];

// Always-on syntax lowerers are not global API modules.
export * from "../codegen/object";
export * from "../codegen/array";
export * from "../codegen/string";
