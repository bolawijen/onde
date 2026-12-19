// A module contributed by an onde extension (a Bun-style plugin). Member
// names and emitters occupy parallel columns, not a record keyed by name.
import { Bytes } from "../bytes";
import type * as ts from "typescript";
import type { AstTable } from "../parser/ast";
import type { FunctionFrameLayout } from "./frame-layout";

export type PluginModuleTable = [
  string[],
  string[],
  number[],
  number[],
  string[],
  ((argList: number, ctx: CompilerContext) => any)[],
];

export const PARAM_LAYOUT_LINKED_SOURCE_ARRAY = 3;
export const PARAM_LAYOUT_AST_TABLE = 4;
export const PARAM_LAYOUT_LINKED_IMPORT_ARRAY = 5;

export type CompilerContext = {
  [key: string]: unknown,
  instructLength: number,
  instructs: Bytes,

  internPool: Bytes,
  internStarts: number[],
  internLengths: number[],
  astNameIds: number[],
  dataOffsets: number[],
  arrayRegistryHeadOffset: number,

  builtins: Function[],
  namedImports: number[],

  importOffsets: number[],

  callArgStarts: number[];
  callArgCounts: number[];
  argKinds: Bytes;
  argVals: Bytes;
  argNumbers: number[];
  stringVals: Bytes;
  runtimeStringVars: number[];
  floatVars: number[];
  booleanVars: number[];
  undefinedVars: number[];
  nullVars: number[];
  integerVars: Uint8Array;
  bufferSizes: number[];
  arrayVars: number[];
  integerArrayVars: number[];
  bufferSigned: number[];
  bufferLengths: number[];
  objectPropStarts: number[];
  objectPropCounts: number[];
  objectPropNames: number[];
  objectPropValues: (number | undefined)[];
  objectLayouts: number[];
  objectPropRootNames: string[];
  objectPropRootLayouts: number[];
  objectPropValueTypes: number[];
  objectPropObjectIds: number[];
  objectDepth: number;
  objectInitIndices: number[];
  blobLengths: number[];
  blobOffsets: number[];
  blobTypes: number[];

  patchOffsets: number[],
  patchIndexes: number[],
  patchKinds: number[],

  identifiers: number[],
  identifierPaths: number[],
  imports: number[],

  // Name ids are indexes into the intern table; variable register = 12 + index.
  vars: number[],
  constantIds: number[],
  constantValues: number[],


  // Function/call compile state. One flat record per top-level function,
  // indexed by function id (fi). funcStmts holds the index into sf.statements
  // of each function rather than the node pointer itself.
  funcNames: number[],
  funcParamStarts: number[],
  funcParamCounts: number[],
  funcParamNames: number[],
  funcLocalCounts: number[],
  funcStmts: number[],
  funcSources: (ts.SourceFile | AstTable)[],
  // Source that owns the symbol; differs from funcSources for imported aliases.
  funcOwnerSources: (ts.SourceFile | AstTable)[],
  funcOffsets: number[],
  funcReturnLayouts: number[],
  funcReturnParamIndices: number[],
  funcReturnArraySizes: number[],
  funcReturnArrayFlags: number[],
  // Byte state per parameter: 0 unknown, 1 known, 2 conflicting call sites.
  // Keep byte metadata before the numeric layout-id array (SoA, bytes first).
  funcParamLayoutStates: Uint8Array,
  funcParamLayoutIds: number[],
  activeFunction: number,
  currentSourceFileName: string | undefined,
  callOperands: number[],
  callFuncs: number[],
  loopBreakJumps: number[],
  loopContinueJumps: number[],
  // Pending explicit throws targeting the innermost native try/catch.
  exceptionJumps: number[][],
  exceptionFinallyDepths: number[],
  finallyStack: { table: AstTable; node: number; breakDepth: number; continueDepth: number; localScopeDepth: number; scopeCache: Map<number, { nameIds: number[]; slots: number[] }> }[],
  finallyScopeCache: Map<number, { nameIds: number[]; slots: number[] }> | null,
  loopBreakStarts: number[],
  loopContinueStarts: number[],
  switchDispatchJumps: number[],
  switchClauseStarts: number[],
  switchDispatchStarts: number[],
  switchClauseStartStarts: number[],
  switchDefaultNodes: number[],
  switchDefaultIndexes: number[],
  switchCurrentClauses: number[],
  switchNodes: number[],

  // Transient per-function scratch: non-null only while a body is emitted.
  localNames: number[] | null,
  functionFrame: FunctionFrameLayout | null,
  localNameScopes: { nameIds: number[]; slots: number[] }[],
  returnJumps: number[] | null,
  // Returns that propagate an exception use a separate epilogue entry so the
  // normal-return status reset cannot erase the exceptional status.
  exceptionReturnJumps: number[] | null,
  callExceptionHandlerEnabled: boolean,
  // Temporary stack saves owned by the currently emitted API plugin call.
  runtimeExceptionSavedRegisters: number[] | null,
  entryStackBaseReady: boolean,
  entryStackBaseOffset: number,
  // Data offset containing the process-entry rsp, initialized at code start.
  processStackBaseOffset: number,

  // Packed global compile-time flags: a bitset over the FLAG_* bit masks below.
  // Test a flag with `flags & FLAG_X`, set it with `flags |= FLAG_X`.
  flags: number,
  warnings: Set<string>,
  warningKeys: Set<string>,
  warningMessages: string[],
  pluginErrors: string[],
  sourceCallResult: unknown,
  deferPluginErrors: boolean,

  // Source named imports resolved from the in-memory function-module linker.
  localModuleSpecs: string[],
  localModuleImportTables: AstTable[],
  localModuleImportSpecs: string[],
  moduleSourceNames: string[],
  localImportNames: number[],
  namespaceImportIds: number[],
  namespaceImportStarts: number[],
  namespaceImportCounts: number[],
  namespaceImportMemberIds: number[],
  namespaceImportFunctions: number[],
  namespaceConstantIds: number[],
  namespaceConstantStarts: number[],
  namespaceConstantCounts: number[],
  namespaceConstantMemberIds: number[],
  namespaceConstantValueIds: number[],

  // Modules registered by the enabled extensions. Module resolution
  // (`import ... from "<spec>"` and `<spec>.<member>(...)`) consults this list.
  modules: PluginModuleTable,
  moduleEntryId: string | undefined,
  apiResultKind: number,
  apiResultBufferSize: number,
  apiResultSigned: number,
  apiResultLength: number,
}

export function namespaceFunction(namespaceId: number, memberId: number, ctx: CompilerContext): number | undefined {
  const namespaceIndex = ctx.namespaceImportIds.indexOf(namespaceId);
  if (namespaceIndex === -1) return undefined;
  let start = ctx.namespaceImportStarts[namespaceIndex];
  const end = start + ctx.namespaceImportCounts[namespaceIndex];
  for (; start < end; start++)
    if (ctx.namespaceImportMemberIds[start] === memberId) return ctx.namespaceImportFunctions[start];
  return undefined;
}

export function namespaceConstant(namespaceId: number, memberId: number, ctx: CompilerContext): number | undefined {
  const namespaceIndex = ctx.namespaceConstantIds.indexOf(namespaceId);
  if (namespaceIndex === -1) return undefined;
  let start = ctx.namespaceConstantStarts[namespaceIndex];
  const end = start + ctx.namespaceConstantCounts[namespaceIndex];
  for (; start < end; start++)
    if (ctx.namespaceConstantMemberIds[start] === memberId) return ctx.namespaceConstantValueIds[start];
  return undefined;
}

export function configureSelfhostContext(ctx: CompilerContext): void {
  ctx.deferPluginErrors = true;
  ctx.ignoredImports = ["./parser/typescript", "./api/index", "typescript"];
}

export function createContext(): CompilerContext {
  const instructs = new Bytes(32);
  const internPool = new Bytes(32);
  const argKinds = new Bytes(32);
  const argVals = new Bytes(32);
  const stringVals = new Bytes(32);
  const integerVars = new Uint8Array(0);
  const funcParamLayoutStates = new Uint8Array(0);
  const warnings = new Set<string>();
  const warningKeys = new Set<string>();
  const namespaceImports = new Map();
  const moduleIdentifierCounts = new Map();
  const materializedConstants = new Map();
  const context: CompilerContext = {
    instructLength: 0,
    instructs,
    // symbolPool: new Bytes(0, { maxByteLength: 256 }),
    internPool,
    internStarts: [],
    internLengths: [],
    astNameIds: [],
    dataOffsets: [],
    arrayRegistryHeadOffset: -1,
    builtins: [],
    namedImports: [],
    importOffsets: [],

    // func calls
    callArgStarts: [],
    callArgCounts: [],
    argKinds,
    argVals,
    argNumbers: [],
    stringVals,
    runtimeStringVars: [],
    floatVars: [],
    booleanVars: [],
    undefinedVars: [],
    nullVars: [],
    integerVars,
    bufferSizes: [],
    arrayVars: [],
    integerArrayVars: [],
    bufferSigned: [],
    bufferLengths: [],
    objectPropStarts: [],
    objectPropCounts: [],
    objectPropNames: [],
    objectPropValues: [],
    objectLayouts: [],
    objectPropRootNames: [],
    objectPropRootLayouts: [],
    objectPropValueTypes: [],
    objectPropObjectIds: [],
    objectDepth: 0,
    objectInitIndices: [],
    blobLengths: [],
    blobOffsets: [],
    blobTypes: [],

    // Relocations
    patchIndexes: [],
    patchOffsets: [],
    patchKinds: [],

    identifiers: [],
    identifierPaths: [],
    vars: [],
    globalNameIds: [],
    globalOffsets: [],
    constantIds: [],
    constantValues: [],
    imports: [],

    funcNames: [],
    funcParamStarts: [],
    funcParamCounts: [],
    funcParamNames: [],
    funcLocalCounts: [],
    funcStmts: [],
    funcSources: [],
    funcOwnerSources: [],
    funcOffsets: [],
    funcReturnLayouts: [],
    funcReturnParamIndices: [],
    funcReturnArraySizes: [],
    funcReturnArrayFlags: [],
    funcParamLayoutStates,
    funcParamLayoutIds: [],
    activeFunction: -1,
    currentSourceFileName: undefined,
    callOperands: [],
    callFuncs: [],
    loopBreakJumps: [],
    loopContinueJumps: [],
    exceptionJumps: [],
    exceptionFinallyDepths: [],
    finallyStack: [],
    finallyScopeCache: null,
    loopBreakStarts: [],
    loopContinueStarts: [],
    switchDispatchJumps: [],
    switchClauseStarts: [],
    switchDispatchStarts: [],
    switchClauseStartStarts: [],
    switchDefaultNodes: [],
    switchDefaultIndexes: [],
    switchCurrentClauses: [],
    switchNodes: [],

    localNames: null,
    functionFrame: null,
    localNameScopes: [],
    returnJumps: null,
    exceptionReturnJumps: null,
    callExceptionHandlerEnabled: false,
    runtimeExceptionSavedRegisters: null,
    entryStackBaseReady: false,
    entryStackBaseOffset: -1,
    processStackBaseOffset: -1,

    flags: 0,
    warnings,
    warningKeys,
    warningMessages: [],
    pluginErrors: [],
    sourceCallResult: undefined,
    deferPluginErrors: false,
    localModuleSpecs: [],
    localModuleImportTables: [],
    localModuleImportSpecs: [],
    localImportNames: [],
    namespaceImportIds: [],
    namespaceImportStarts: [],
    namespaceImportCounts: [],
    namespaceImportMemberIds: [],
    namespaceImportFunctions: [],
    namespaceConstantIds: [],
    namespaceConstantStarts: [],
    namespaceConstantCounts: [],
    namespaceConstantMemberIds: [],
    namespaceConstantValueIds: [],

    modules: [[], [], [], [], [], []],
    ignoredImports: [],
    moduleImports: [],
    namespaceImports,
    moduleSources: [],
    moduleSourceNames: [],
    moduleIdentifierCounts,
    materializedConstants,
    moduleEntryId: undefined,
    apiResultKind: 0,
    apiResultBufferSize: 0,
    apiResultSigned: 0,
    apiResultLength: 0,
  };
  return context;
}

export default createContext;
