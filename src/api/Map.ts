import type { CompilerContext } from "../codegen/context";
import type { OndeModule } from "../plugin";
import { collectionCall, collectionSize, constructCollection } from "../api-internal/Collection";
import { MAP_KIND } from "../api-internal/runtime";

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

export const api: OndeModule[] = [["Map", "object", ["constructor", "set", "get", "has", "delete", "clear", "size"],
  [construct, set, get, has, deleteEntry, clear, size]]];
