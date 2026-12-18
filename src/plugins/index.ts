// Bundled API plugins register static module records here. Core syntax
// lowerers are always included independently of these API modules.
import "./console";
import "./process";
import "./path";
import "./fs";
import "./bun";
import "./math";
import "./array";
import "../api/ArrayBuffer";
import "../api/DataView";
import "../api/Map";
import "../api/Set";
import "../api/TextEncoder";

// Always-on syntax lowering for built-in values. These exports are not
// package-configurable API plugins: ordinary object, array, and string
// syntax remains available in every compilation.
export * from "../codegen/object";
export * from "../codegen/array";
export * from "../codegen/string";
