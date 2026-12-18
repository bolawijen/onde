import type { CompilerContext } from "../codegen/context";
import type { OndeModule } from "../plugin";
import { collectionCall, collectionSize, constructCollection } from "../api-internal/Collection";
import { SET_KIND } from "../api-internal/runtime";

export function construct(args: number, ctx: CompilerContext): number {
  return constructCollection(args, ctx, SET_KIND);
}
export function add(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, SET_KIND, "add");
}
export function has(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, SET_KIND, "has");
}
export function deleteEntry(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, SET_KIND, "delete");
}
export function clear(args: number, ctx: CompilerContext): number {
  return collectionCall(args, ctx, SET_KIND, "clear");
}
export function size(args: number, ctx: CompilerContext): number {
  return collectionSize(args, ctx, SET_KIND);
}

export const api: OndeModule[] = [["Set", "object", ["constructor", "add", "has", "delete", "clear", "size"],
  [construct, add, has, deleteEntry, clear, size]]];
