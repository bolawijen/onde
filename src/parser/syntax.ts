// Parser-independent syntax-kind IDs used by the lowering backend.
// `typescript` currently emits these numeric IDs; keep that coupling in the
// frontend adapter rather than making every lowering module load its runtime.
export const SyntaxKind = {
  EndOfFileToken: 1,
  OpenBraceToken: 19,
  CloseBraceToken: 20,
  OpenParenToken: 21,
  CloseParenToken: 22,
  OpenBracketToken: 23,
  CloseBracketToken: 24,
  DotToken: 25,
  SemicolonToken: 27,
  CommaToken: 28,
  QuestionDotToken: 29,
  NoSubstitutionTemplateLiteral: 15,
  TemplateHead: 16,
  TemplateMiddle: 17,
  TemplateTail: 18,
  NumericLiteral: 9,
  StringLiteral: 11,
  LessThanToken: 30,
  GreaterThanToken: 32,
  LessThanEqualsToken: 33,
  GreaterThanEqualsToken: 34,
  EqualsEqualsToken: 35,
  ExclamationEqualsToken: 36,
  EqualsEqualsEqualsToken: 37,
  ExclamationEqualsEqualsToken: 38,
  EqualsGreaterThanToken: 39,
  PlusToken: 40,
  MinusToken: 41,
  AsteriskToken: 42,
  AsteriskAsteriskToken: 43,
  SlashToken: 44,
  PercentToken: 45,
  PlusPlusToken: 46,
  MinusMinusToken: 47,
  LessThanLessThanToken: 48,
  GreaterThanGreaterThanToken: 49,
  GreaterThanGreaterThanGreaterThanToken: 50,
  AmpersandToken: 51,
  BarToken: 52,
  CaretToken: 53,
  ExclamationToken: 54,
  TildeToken: 55,
  AmpersandAmpersandToken: 56,
  BarBarToken: 57,
  QuestionToken: 58,
  ColonToken: 59,
  QuestionQuestionToken: 61,
  EqualsToken: 64,
  PlusEqualsToken: 65,
  MinusEqualsToken: 66,
  AsteriskEqualsToken: 67,
  AsteriskAsteriskEqualsToken: 68,
  SlashEqualsToken: 69,
  PercentEqualsToken: 70,
  LessThanLessThanEqualsToken: 71,
  GreaterThanGreaterThanEqualsToken: 72,
  GreaterThanGreaterThanGreaterThanEqualsToken: 73,
  AmpersandEqualsToken: 74,
  BarEqualsToken: 75,
  BarBarEqualsToken: 76,
  AmpersandAmpersandEqualsToken: 77,
  QuestionQuestionEqualsToken: 78,
  Identifier: 80,
  DefaultKeyword: 90,
  ExportKeyword: 95,
  FalseKeyword: 97,
  CaseKeyword: 84,
  CatchKeyword: 85,
  ClassKeyword: 86,
  ConstKeyword: 87,
  ContinueKeyword: 88,
  ElseKeyword: 93,
  ForKeyword: 99,
  FunctionKeyword: 100,
  IfKeyword: 101,
  ImportKeyword: 102,
  InKeyword: 103,
  InstanceOfKeyword: 104,
  NewKeyword: 105,
  NullKeyword: 106,
  ReturnKeyword: 107,
  ThrowKeyword: 111,
  TrueKeyword: 112,
  TryKeyword: 113,
  TypeOfKeyword: 114,
  VarKeyword: 115,
  WhileKeyword: 117,
  LetKeyword: 121,
  AsKeyword: 130,
  AsyncKeyword: 134,
  AwaitKeyword: 135,
  FromKeyword: 161,
  OfKeyword: 165,
  TypeKeyword: 156,
  TypeLiteral: 188,
  NamespaceExportDeclaration: 271,
  ExportAssignment: 278,
  ExportDeclaration: 279,
  NamedExports: 280,
  NamespaceExport: 281,
  ExportSpecifier: 282,
  ArrayLiteralExpression: 210,
  ObjectLiteralExpression: 211,
  PropertyAccessExpression: 212,
  ElementAccessExpression: 213,
  CallExpression: 214,
  NewExpression: 215,
  ParenthesizedExpression: 218,
  FunctionExpression: 219,
  ArrowFunction: 220,
  DeleteExpression: 221,
  TypeOfExpression: 222,
  VoidExpression: 223,
  AwaitExpression: 224,
  PrefixUnaryExpression: 225,
  PostfixUnaryExpression: 226,
  BinaryExpression: 227,
  ConditionalExpression: 228,
  TemplateExpression: 229,
  TemplateSpan: 240,
  NonNullExpression: 236,
  OmittedExpression: 233,
  Block: 242,
  EmptyStatement: 243,
  VariableStatement: 244,
  VariableDeclaration: 261,
  ExpressionStatement: 245,
  IfStatement: 246,
  WhileStatement: 248,
  ForStatement: 249,
  ForInStatement: 250,
  ForOfStatement: 251,
  TryStatement: 259,
  ThrowStatement: 258,
  ContinueStatement: 252,
  BreakStatement: 253,
  ReturnStatement: 254,
  SwitchStatement: 256,
  FunctionDeclaration: 263,
  Parameter: 170,
  PropertyDeclaration: 173,
  MethodDeclaration: 175,
  Constructor: 177,
  ThisKeyword: 110,
  ClassDeclaration: 264,
  EnumDeclaration: 267,
  EnumMember: 307,
  VariableDeclarationList: 262,
  InterfaceDeclaration: 265,
  TypeAliasDeclaration: 266,
  ImportDeclaration: 273,
  DefaultClause: 298,
  CatchClause: 300,
  NamespaceImport: 275,
  ImportSpecifier: 277,
  PropertyAssignment: 304,
  ShorthandPropertyAssignment: 305,
  SourceFile: 308,
};

export type SyntaxKind = number;

export const syntaxKindNames: string[] = [
  "FirstToken",
  "EndOfFileToken",
  "FirstTriviaToken",
  "MultiLineCommentTrivia",
  "NewLineTrivia",
  "WhitespaceTrivia",
  "ShebangTrivia",
  "LastTriviaToken",
  "NonTextFileMarkerTrivia",
  "FirstLiteralToken",
  "BigIntLiteral",
  "StringLiteral",
  "JsxText",
  "JsxTextAllWhiteSpaces",
  "RegularExpressionLiteral",
  "FirstTemplateToken",
  "TemplateHead",
  "TemplateMiddle",
  "LastTemplateToken",
  "FirstPunctuation",
  "CloseBraceToken",
  "OpenParenToken",
  "CloseParenToken",
  "OpenBracketToken",
  "CloseBracketToken",
  "DotToken",
  "DotDotDotToken",
  "SemicolonToken",
  "CommaToken",
  "QuestionDotToken",
  "FirstBinaryOperator",
  "LessThanSlashToken",
  "GreaterThanToken",
  "LessThanEqualsToken",
  "GreaterThanEqualsToken",
  "EqualsEqualsToken",
  "ExclamationEqualsToken",
  "EqualsEqualsEqualsToken",
  "ExclamationEqualsEqualsToken",
  "EqualsGreaterThanToken",
  "PlusToken",
  "MinusToken",
  "AsteriskToken",
  "AsteriskAsteriskToken",
  "SlashToken",
  "PercentToken",
  "PlusPlusToken",
  "MinusMinusToken",
  "LessThanLessThanToken",
  "GreaterThanGreaterThanToken",
  "GreaterThanGreaterThanGreaterThanToken",
  "AmpersandToken",
  "BarToken",
  "CaretToken",
  "ExclamationToken",
  "TildeToken",
  "AmpersandAmpersandToken",
  "BarBarToken",
  "QuestionToken",
  "ColonToken",
  "AtToken",
  "QuestionQuestionToken",
  "BacktickToken",
  "HashToken",
  "FirstAssignment",
  "FirstCompoundAssignment",
  "MinusEqualsToken",
  "AsteriskEqualsToken",
  "AsteriskAsteriskEqualsToken",
  "SlashEqualsToken",
  "PercentEqualsToken",
  "LessThanLessThanEqualsToken",
  "GreaterThanGreaterThanEqualsToken",
  "GreaterThanGreaterThanGreaterThanEqualsToken",
  "AmpersandEqualsToken",
  "BarEqualsToken",
  "BarBarEqualsToken",
  "AmpersandAmpersandEqualsToken",
  "QuestionQuestionEqualsToken",
  "LastBinaryOperator",
  "Identifier",
  "PrivateIdentifier",
  "JSDocCommentTextToken",
  "FirstKeyword",
  "CaseKeyword",
  "CatchKeyword",
  "ClassKeyword",
  "ConstKeyword",
  "ContinueKeyword",
  "DebuggerKeyword",
  "DefaultKeyword",
  "DeleteKeyword",
  "DoKeyword",
  "ElseKeyword",
  "EnumKeyword",
  "ExportKeyword",
  "ExtendsKeyword",
  "FalseKeyword",
  "FinallyKeyword",
  "ForKeyword",
  "FunctionKeyword",
  "IfKeyword",
  "ImportKeyword",
  "InKeyword",
  "InstanceOfKeyword",
  "NewKeyword",
  "NullKeyword",
  "ReturnKeyword",
  "SuperKeyword",
  "SwitchKeyword",
  "ThisKeyword",
  "ThrowKeyword",
  "TrueKeyword",
  "TryKeyword",
  "TypeOfKeyword",
  "VarKeyword",
  "VoidKeyword",
  "WhileKeyword",
  "LastReservedWord",
  "FirstFutureReservedWord",
  "InterfaceKeyword",
  "LetKeyword",
  "PackageKeyword",
  "PrivateKeyword",
  "ProtectedKeyword",
  "PublicKeyword",
  "StaticKeyword",
  "LastFutureReservedWord",
  "FirstContextualKeyword",
  "AccessorKeyword",
  "AsKeyword",
  "AssertsKeyword",
  "AssertKeyword",
  "AnyKeyword",
  "AsyncKeyword",
  "AwaitKeyword",
  "BooleanKeyword",
  "ConstructorKeyword",
  "DeclareKeyword",
  "GetKeyword",
  "InferKeyword",
  "IntrinsicKeyword",
  "IsKeyword",
  "KeyOfKeyword",
  "ModuleKeyword",
  "NamespaceKeyword",
  "NeverKeyword",
  "OutKeyword",
  "ReadonlyKeyword",
  "RequireKeyword",
  "NumberKeyword",
  "ObjectKeyword",
  "SatisfiesKeyword",
  "SetKeyword",
  "StringKeyword",
  "SymbolKeyword",
  "TypeKeyword",
  "UndefinedKeyword",
  "UniqueKeyword",
  "UnknownKeyword",
  "UsingKeyword",
  "FromKeyword",
  "GlobalKeyword",
  "BigIntKeyword",
  "OverrideKeyword",
  "OfKeyword",
  "LastContextualKeyword",
  "FirstNode",
  "ComputedPropertyName",
  "TypeParameter",
  "Parameter",
  "Decorator",
  "PropertySignature",
  "PropertyDeclaration",
  "MethodSignature",
  "MethodDeclaration",
  "ClassStaticBlockDeclaration",
  "Constructor",
  "GetAccessor",
  "SetAccessor",
  "CallSignature",
  "ConstructSignature",
  "IndexSignature",
  "FirstTypeNode",
  "TypeReference",
  "FunctionType",
  "ConstructorType",
  "TypeQuery",
  "TypeLiteral",
  "ArrayType",
  "TupleType",
  "OptionalType",
  "RestType",
  "UnionType",
  "IntersectionType",
  "ConditionalType",
  "InferType",
  "ParenthesizedType",
  "ThisType",
  "TypeOperator",
  "IndexedAccessType",
  "MappedType",
  "LiteralType",
  "NamedTupleMember",
  "TemplateLiteralType",
  "TemplateLiteralTypeSpan",
  "LastTypeNode",
  "ObjectBindingPattern",
  "ArrayBindingPattern",
  "BindingElement",
  "ArrayLiteralExpression",
  "ObjectLiteralExpression",
  "PropertyAccessExpression",
  "ElementAccessExpression",
  "CallExpression",
  "NewExpression",
  "TaggedTemplateExpression",
  "TypeAssertionExpression",
  "ParenthesizedExpression",
  "FunctionExpression",
  "ArrowFunction",
  "DeleteExpression",
  "TypeOfExpression",
  "VoidExpression",
  "AwaitExpression",
  "PrefixUnaryExpression",
  "PostfixUnaryExpression",
  "BinaryExpression",
  "ConditionalExpression",
  "TemplateExpression",
  "YieldExpression",
  "SpreadElement",
  "ClassExpression",
  "OmittedExpression",
  "ExpressionWithTypeArguments",
  "AsExpression",
  "NonNullExpression",
  "MetaProperty",
  "SyntheticExpression",
  "SatisfiesExpression",
  "TemplateSpan",
  "SemicolonClassElement",
  "Block",
  "EmptyStatement",
  "FirstStatement",
  "ExpressionStatement",
  "IfStatement",
  "DoStatement",
  "WhileStatement",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "ContinueStatement",
  "BreakStatement",
  "ReturnStatement",
  "WithStatement",
  "SwitchStatement",
  "LabeledStatement",
  "ThrowStatement",
  "TryStatement",
  "LastStatement",
  "VariableDeclaration",
  "VariableDeclarationList",
  "FunctionDeclaration",
  "ClassDeclaration",
  "InterfaceDeclaration",
  "TypeAliasDeclaration",
  "EnumDeclaration",
  "ModuleDeclaration",
  "ModuleBlock",
  "CaseBlock",
  "NamespaceExportDeclaration",
  "ImportEqualsDeclaration",
  "ImportDeclaration",
  "ImportClause",
  "NamespaceImport",
  "NamedImports",
  "ImportSpecifier",
  "ExportAssignment",
  "ExportDeclaration",
  "NamedExports",
  "NamespaceExport",
  "ExportSpecifier",
  "MissingDeclaration",
  "ExternalModuleReference",
  "JsxElement",
  "JsxSelfClosingElement",
  "JsxOpeningElement",
  "JsxClosingElement",
  "JsxFragment",
  "JsxOpeningFragment",
  "JsxClosingFragment",
  "JsxAttribute",
  "JsxAttributes",
  "JsxSpreadAttribute",
  "JsxExpression",
  "JsxNamespacedName",
  "CaseClause",
  "DefaultClause",
  "HeritageClause",
  "CatchClause",
  "AssertClause",
  "AssertEntry",
  "ImportTypeAssertionContainer",
  "PropertyAssignment",
  "ShorthandPropertyAssignment",
  "SpreadAssignment",
  "EnumMember",
  "SourceFile",
  "Bundle",
  "FirstJSDocNode",
  "JSDocNameReference",
  "JSDocMemberName",
  "JSDocAllType",
  "JSDocUnknownType",
  "JSDocNullableType",
  "JSDocNonNullableType",
  "JSDocOptionalType",
  "JSDocFunctionType",
  "JSDocVariadicType",
  "JSDocNamepathType",
  "JSDocComment",
  "JSDocText",
  "JSDocTypeLiteral",
  "JSDocSignature",
  "JSDocLink",
  "JSDocLinkCode",
  "JSDocLinkPlain",
  "FirstJSDocTagNode",
  "JSDocAugmentsTag",
  "JSDocImplementsTag",
  "JSDocAuthorTag",
  "JSDocDeprecatedTag",
  "JSDocClassTag",
  "JSDocPublicTag",
  "JSDocPrivateTag",
  "JSDocProtectedTag",
  "JSDocReadonlyTag",
  "JSDocOverrideTag",
  "JSDocCallbackTag",
  "JSDocOverloadTag",
  "JSDocEnumTag",
  "JSDocParameterTag",
  "JSDocReturnTag",
  "JSDocThisTag",
  "JSDocTypeTag",
  "JSDocTemplateTag",
  "JSDocTypedefTag",
  "JSDocSeeTag",
  "JSDocPropertyTag",
  "JSDocThrowsTag",
  "JSDocSatisfiesTag",
  "LastJSDocTagNode",
  "SyntaxList",
  "NottedStatement",
  "NottedTypeElement",
  "PartiallytedExpression",
  "CommaListExpression",
  "SyntheticReferenceExpression",
  "Count",
];

export function syntaxKindName(kind: number): string {
  switch (kind) {
    case 1: return "EndOfFileToken";
    case 19: return "OpenBraceToken";
    case 20: return "CloseBraceToken";
    case 21: return "OpenParenToken";
    case 22: return "CloseParenToken";
    case 23: return "OpenBracketToken";
    case 24: return "CloseBracketToken";
    case 25: return "DotToken";
    case 27: return "SemicolonToken";
    case 28: return "CommaToken";
    case 29: return "QuestionDotToken";
    case 15: return "NoSubstitutionTemplateLiteral";
    case 16: return "TemplateHead";
    case 17: return "TemplateMiddle";
    case 18: return "TemplateTail";
    case 9: return "NumericLiteral";
    case 11: return "StringLiteral";
    case 30: return "LessThanToken";
    case 32: return "GreaterThanToken";
    case 33: return "LessThanEqualsToken";
    case 34: return "GreaterThanEqualsToken";
    case 35: return "EqualsEqualsToken";
    case 36: return "ExclamationEqualsToken";
    case 37: return "EqualsEqualsEqualsToken";
    case 38: return "ExclamationEqualsEqualsToken";
    case 39: return "EqualsGreaterThanToken";
    case 40: return "PlusToken";
    case 41: return "MinusToken";
    case 42: return "AsteriskToken";
    case 43: return "AsteriskAsteriskToken";
    case 44: return "SlashToken";
    case 45: return "PercentToken";
    case 46: return "PlusPlusToken";
    case 47: return "MinusMinusToken";
    case 48: return "LessThanLessThanToken";
    case 49: return "GreaterThanGreaterThanToken";
    case 50: return "GreaterThanGreaterThanGreaterThanToken";
    case 51: return "AmpersandToken";
    case 52: return "BarToken";
    case 53: return "CaretToken";
    case 54: return "ExclamationToken";
    case 55: return "TildeToken";
    case 56: return "AmpersandAmpersandToken";
    case 57: return "BarBarToken";
    case 58: return "QuestionToken";
    case 59: return "ColonToken";
    case 61: return "QuestionQuestionToken";
    case 64: return "EqualsToken";
    case 65: return "PlusEqualsToken";
    case 66: return "MinusEqualsToken";
    case 67: return "AsteriskEqualsToken";
    case 68: return "AsteriskAsteriskEqualsToken";
    case 69: return "SlashEqualsToken";
    case 70: return "PercentEqualsToken";
    case 71: return "LessThanLessThanEqualsToken";
    case 72: return "GreaterThanGreaterThanEqualsToken";
    case 73: return "GreaterThanGreaterThanGreaterThanEqualsToken";
    case 74: return "AmpersandEqualsToken";
    case 75: return "BarEqualsToken";
    case 76: return "BarBarEqualsToken";
    case 77: return "AmpersandAmpersandEqualsToken";
    case 78: return "QuestionQuestionEqualsToken";
    case 80: return "Identifier";
    case 90: return "DefaultKeyword";
    case 95: return "ExportKeyword";
    case 97: return "FalseKeyword";
    case 84: return "CaseKeyword";
    case 85: return "CatchKeyword";
    case 86: return "ClassKeyword";
    case 87: return "ConstKeyword";
    case 88: return "ContinueKeyword";
    case 93: return "ElseKeyword";
    case 99: return "ForKeyword";
    case 100: return "FunctionKeyword";
    case 101: return "IfKeyword";
    case 102: return "ImportKeyword";
    case 103: return "InKeyword";
    case 104: return "InstanceOfKeyword";
    case 105: return "NewKeyword";
    case 106: return "NullKeyword";
    case 107: return "ReturnKeyword";
    case 111: return "ThrowKeyword";
    case 112: return "TrueKeyword";
    case 113: return "TryKeyword";
    case 114: return "TypeOfKeyword";
    case 115: return "VarKeyword";
    case 117: return "WhileKeyword";
    case 121: return "LetKeyword";
    case 130: return "AsKeyword";
    case 134: return "AsyncKeyword";
    case 135: return "AwaitKeyword";
    case 161: return "FromKeyword";
    case 165: return "OfKeyword";
    case 156: return "TypeKeyword";
    case 188: return "TypeLiteral";
    case 271: return "NamespaceExportDeclaration";
    case 278: return "ExportAssignment";
    case 279: return "ExportDeclaration";
    case 280: return "NamedExports";
    case 281: return "NamespaceExport";
    case 282: return "ExportSpecifier";
    case 210: return "ArrayLiteralExpression";
    case 211: return "ObjectLiteralExpression";
    case 212: return "PropertyAccessExpression";
    case 213: return "ElementAccessExpression";
    case 214: return "CallExpression";
    case 215: return "NewExpression";
    case 218: return "ParenthesizedExpression";
    case 219: return "FunctionExpression";
    case 220: return "ArrowFunction";
    case 221: return "DeleteExpression";
    case 222: return "TypeOfExpression";
    case 223: return "VoidExpression";
    case 224: return "AwaitExpression";
    case 225: return "PrefixUnaryExpression";
    case 226: return "PostfixUnaryExpression";
    case 227: return "BinaryExpression";
    case 228: return "ConditionalExpression";
    case 229: return "TemplateExpression";
    case 240: return "TemplateSpan";
    case 236: return "NonNullExpression";
    case 233: return "OmittedExpression";
    case 242: return "Block";
    case 243: return "EmptyStatement";
    case 244: return "VariableStatement";
    case 261: return "VariableDeclaration";
    case 245: return "ExpressionStatement";
    case 246: return "IfStatement";
    case 248: return "WhileStatement";
    case 249: return "ForStatement";
    case 250: return "ForInStatement";
    case 251: return "ForOfStatement";
    case 259: return "TryStatement";
    case 258: return "ThrowStatement";
    case 252: return "ContinueStatement";
    case 253: return "BreakStatement";
    case 254: return "ReturnStatement";
    case 256: return "SwitchStatement";
    case 263: return "FunctionDeclaration";
    case 170: return "Parameter";
    case 173: return "PropertyDeclaration";
    case 175: return "MethodDeclaration";
    case 177: return "Constructor";
    case 110: return "ThisKeyword";
    case 264: return "ClassDeclaration";
    case 267: return "EnumDeclaration";
    case 307: return "EnumMember";
    case 262: return "VariableDeclarationList";
    case 265: return "InterfaceDeclaration";
    case 266: return "TypeAliasDeclaration";
    case 273: return "ImportDeclaration";
    case 298: return "DefaultClause";
    case 300: return "CatchClause";
    case 275: return "NamespaceImport";
    case 277: return "ImportSpecifier";
    case 304: return "PropertyAssignment";
    case 305: return "ShorthandPropertyAssignment";
    case 308: return "SourceFile";
    default: return `SyntaxKind(${kind})`;
  }
}
