import type { CompilerContext } from "../codegen/context";
import { plugin } from "../plugin";
import { collectionCall, collectionSize, constructCollection } from "./Collection";
import { MAP_KIND } from "./runtime";

export function construct(args: number, ctx: CompilerContext): number {
  return constructCollection(args, ctx, MAP_KIND);
}
export function set(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, MAP_KIND, "set");
}
export function get(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, MAP_KIND, "get");
}
export function has(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, MAP_KIND, "has");
}
export function deleteEntry(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, MAP_KIND, "delete");
}
export function clear(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, MAP_KIND, "clear");
}
export function size(args: number, ctx: CompilerContext): number {
  return collectionSize(args, ctx, MAP_KIND);
}

plugin([["Map", "object", ["constructor", "set", "get", "has", "delete", "clear", "size"],
  [construct, set, get, has, deleteEntry, clear, size]]]);
