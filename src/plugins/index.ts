// Bundled API plugins register here. `onde.plugins` controls these optional
// modules. Core syntax lowerers are always included and are deliberately not
// toggled by package configuration.
import "./console";
import "./process";
import "./path";
import "./fs";
import "./bun";
import "./math";
import "./array";

// Always-on syntax lowering for built-in values. These exports are not
// package-configurable API plugins: ordinary object, array, and string
// syntax remains available in every compilation.
export * from "../codegen/object";
export * from "../codegen/array";
export * from "../codegen/string";
