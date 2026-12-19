import type { CompilerContext } from "../codegen/context";
import { collectionCall, collectionSize, constructCollection } from "../codegen/collection";
import { MAP_KIND } from "../codegen/builtin-values";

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

