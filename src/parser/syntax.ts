// Parser-independent syntax-kind IDs used by the lowering backend.
// `typescript` currently emits these numeric IDs; keep that coupling in the
// frontend adapter rather than making every lowering module load its runtime.
export const SyntaxKind = {
  RegularExpressionLiteral: 14,
  EnumKeyword: 94,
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
  BigIntLiteral: 10,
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
  BreakKeyword: 83,
  CatchKeyword: 85,
  ClassKeyword: 86,
  ConstKeyword: 87,
  ContinueKeyword: 88,
  DeleteKeyword: 91,
  ElseKeyword: 93,
  FinallyKeyword: 98,
  ForKeyword: 99,
  FunctionKeyword: 100,
  IfKeyword: 101,
  ImportKeyword: 102,
  InKeyword: 103,
  InstanceOfKeyword: 104,
  NewKeyword: 105,
  NullKeyword: 106,
  ReturnKeyword: 107,
  SwitchKeyword: 109,
  ThrowKeyword: 111,
  TrueKeyword: 112,
  TryKeyword: 113,
  TypeOfKeyword: 114,
  VarKeyword: 115,
  WhileKeyword: 117,
  LetKeyword: 121,
  InterfaceKeyword: 120,
  AsKeyword: 130,
  SatisfiesKeyword: 152,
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
  ClassExpression: 232,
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
  AsExpression: 235,
  NonNullExpression: 236,
  SatisfiesExpression: 239,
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
  CaseClause: 297,
  FunctionDeclaration: 263,
  Parameter: 169,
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
  ObjectBindingPattern: 207,
  ArrayBindingPattern: 208,
  BindingElement: 209,
  SpreadElement: 231,
  SpreadAssignment: 306,
  CommaListExpression: 357,
  DotDotDotToken: 26,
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
    case 0: return "FirstToken";
    case 1: return "EndOfFileToken";
    case 2: return "FirstTriviaToken";
    case 3: return "MultiLineCommentTrivia";
    case 4: return "NewLineTrivia";
    case 5: return "WhitespaceTrivia";
    case 6: return "ShebangTrivia";
    case 7: return "LastTriviaToken";
    case 8: return "NonTextFileMarkerTrivia";
    case 9: return "FirstLiteralToken";
    case 10: return "BigIntLiteral";
    case 11: return "StringLiteral";
    case 12: return "JsxText";
    case 13: return "JsxTextAllWhiteSpaces";
    case 14: return "RegularExpressionLiteral";
    case 15: return "FirstTemplateToken";
    case 16: return "TemplateHead";
    case 17: return "TemplateMiddle";
    case 18: return "LastTemplateToken";
    case 19: return "FirstPunctuation";
    case 20: return "CloseBraceToken";
    case 21: return "OpenParenToken";
    case 22: return "CloseParenToken";
    case 23: return "OpenBracketToken";
    case 24: return "CloseBracketToken";
    case 25: return "DotToken";
    case 26: return "DotDotDotToken";
    case 27: return "SemicolonToken";
    case 28: return "CommaToken";
    case 29: return "QuestionDotToken";
    case 30: return "FirstBinaryOperator";
    case 31: return "LessThanSlashToken";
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
    case 60: return "AtToken";
    case 61: return "QuestionQuestionToken";
    case 62: return "BacktickToken";
    case 63: return "HashToken";
    case 64: return "FirstAssignment";
    case 65: return "FirstCompoundAssignment";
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
    case 79: return "LastBinaryOperator";
    case 80: return "Identifier";
    case 81: return "PrivateIdentifier";
    case 82: return "JSDocCommentTextToken";
    case 83: return "FirstKeyword";
    case 84: return "CaseKeyword";
    case 85: return "CatchKeyword";
    case 86: return "ClassKeyword";
    case 87: return "ConstKeyword";
    case 88: return "ContinueKeyword";
    case 89: return "DebuggerKeyword";
    case 90: return "DefaultKeyword";
    case 91: return "DeleteKeyword";
    case 92: return "DoKeyword";
    case 93: return "ElseKeyword";
    case 94: return "EnumKeyword";
    case 95: return "ExportKeyword";
    case 96: return "ExtendsKeyword";
    case 97: return "FalseKeyword";
    case 98: return "FinallyKeyword";
    case 99: return "ForKeyword";
    case 100: return "FunctionKeyword";
    case 101: return "IfKeyword";
    case 102: return "ImportKeyword";
    case 103: return "InKeyword";
    case 104: return "InstanceOfKeyword";
    case 105: return "NewKeyword";
    case 106: return "NullKeyword";
    case 107: return "ReturnKeyword";
    case 108: return "SuperKeyword";
    case 109: return "SwitchKeyword";
    case 110: return "ThisKeyword";
    case 111: return "ThrowKeyword";
    case 112: return "TrueKeyword";
    case 113: return "TryKeyword";
    case 114: return "TypeOfKeyword";
    case 115: return "VarKeyword";
    case 116: return "VoidKeyword";
    case 117: return "WhileKeyword";
    case 118: return "LastReservedWord";
    case 119: return "FirstFutureReservedWord";
    case 120: return "InterfaceKeyword";
    case 121: return "LetKeyword";
    case 122: return "PackageKeyword";
    case 123: return "PrivateKeyword";
    case 124: return "ProtectedKeyword";
    case 125: return "PublicKeyword";
    case 126: return "StaticKeyword";
    case 127: return "LastFutureReservedWord";
    case 128: return "FirstContextualKeyword";
    case 129: return "AccessorKeyword";
    case 130: return "AsKeyword";
    case 131: return "AssertsKeyword";
    case 132: return "AssertKeyword";
    case 133: return "AnyKeyword";
    case 134: return "AsyncKeyword";
    case 135: return "AwaitKeyword";
    case 136: return "BooleanKeyword";
    case 137: return "ConstructorKeyword";
    case 138: return "DeclareKeyword";
    case 139: return "GetKeyword";
    case 140: return "InferKeyword";
    case 141: return "IntrinsicKeyword";
    case 142: return "IsKeyword";
    case 143: return "KeyOfKeyword";
    case 144: return "ModuleKeyword";
    case 145: return "NamespaceKeyword";
    case 146: return "NeverKeyword";
    case 147: return "OutKeyword";
    case 148: return "ReadonlyKeyword";
    case 149: return "RequireKeyword";
    case 150: return "NumberKeyword";
    case 151: return "ObjectKeyword";
    case 152: return "SatisfiesKeyword";
    case 153: return "SetKeyword";
    case 154: return "StringKeyword";
    case 155: return "SymbolKeyword";
    case 156: return "TypeKeyword";
    case 157: return "UndefinedKeyword";
    case 158: return "UniqueKeyword";
    case 159: return "UnknownKeyword";
    case 160: return "UsingKeyword";
    case 161: return "FromKeyword";
    case 162: return "GlobalKeyword";
    case 163: return "BigIntKeyword";
    case 164: return "OverrideKeyword";
    case 165: return "OfKeyword";
    case 166: return "LastContextualKeyword";
    case 167: return "FirstNode";
    case 168: return "ComputedPropertyName";
    case 169: return "TypeParameter";
    case 170: return "Parameter";
    case 171: return "Decorator";
    case 172: return "PropertySignature";
    case 173: return "PropertyDeclaration";
    case 174: return "MethodSignature";
    case 175: return "MethodDeclaration";
    case 176: return "ClassStaticBlockDeclaration";
    case 177: return "Constructor";
    case 178: return "GetAccessor";
    case 179: return "SetAccessor";
    case 180: return "CallSignature";
    case 181: return "ConstructSignature";
    case 182: return "IndexSignature";
    case 183: return "FirstTypeNode";
    case 184: return "TypeReference";
    case 185: return "FunctionType";
    case 186: return "ConstructorType";
    case 187: return "TypeQuery";
    case 188: return "TypeLiteral";
    case 189: return "ArrayType";
    case 190: return "TupleType";
    case 191: return "OptionalType";
    case 192: return "RestType";
    case 193: return "UnionType";
    case 194: return "IntersectionType";
    case 195: return "ConditionalType";
    case 196: return "InferType";
    case 197: return "ParenthesizedType";
    case 198: return "ThisType";
    case 199: return "TypeOperator";
    case 200: return "IndexedAccessType";
    case 201: return "MappedType";
    case 202: return "LiteralType";
    case 203: return "NamedTupleMember";
    case 204: return "TemplateLiteralType";
    case 205: return "TemplateLiteralTypeSpan";
    case 206: return "LastTypeNode";
    case 207: return "ObjectBindingPattern";
    case 208: return "ArrayBindingPattern";
    case 209: return "BindingElement";
    case 210: return "ArrayLiteralExpression";
    case 211: return "ObjectLiteralExpression";
    case 212: return "PropertyAccessExpression";
    case 213: return "ElementAccessExpression";
    case 214: return "CallExpression";
    case 215: return "NewExpression";
    case 216: return "TaggedTemplateExpression";
    case 217: return "TypeAssertionExpression";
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
    case 230: return "YieldExpression";
    case 231: return "SpreadElement";
    case 232: return "ClassExpression";
    case 233: return "OmittedExpression";
    case 234: return "ExpressionWithTypeArguments";
    case 235: return "AsExpression";
    case 236: return "NonNullExpression";
    case 237: return "MetaProperty";
    case 238: return "SyntheticExpression";
    case 239: return "SatisfiesExpression";
    case 240: return "TemplateSpan";
    case 241: return "SemicolonClassElement";
    case 242: return "Block";
    case 243: return "EmptyStatement";
    case 244: return "FirstStatement";
    case 245: return "ExpressionStatement";
    case 246: return "IfStatement";
    case 247: return "DoStatement";
    case 248: return "WhileStatement";
    case 249: return "ForStatement";
    case 250: return "ForInStatement";
    case 251: return "ForOfStatement";
    case 252: return "ContinueStatement";
    case 253: return "BreakStatement";
    case 254: return "ReturnStatement";
    case 255: return "WithStatement";
    case 256: return "SwitchStatement";
    case 257: return "LabeledStatement";
    case 258: return "ThrowStatement";
    case 259: return "TryStatement";
    case 260: return "LastStatement";
    case 261: return "VariableDeclaration";
    case 262: return "VariableDeclarationList";
    case 263: return "FunctionDeclaration";
    case 264: return "ClassDeclaration";
    case 265: return "InterfaceDeclaration";
    case 266: return "TypeAliasDeclaration";
    case 267: return "EnumDeclaration";
    case 268: return "ModuleDeclaration";
    case 269: return "ModuleBlock";
    case 270: return "CaseBlock";
    case 271: return "NamespaceExportDeclaration";
    case 272: return "ImportEqualsDeclaration";
    case 273: return "ImportDeclaration";
    case 274: return "ImportClause";
    case 275: return "NamespaceImport";
    case 276: return "NamedImports";
    case 277: return "ImportSpecifier";
    case 278: return "ExportAssignment";
    case 279: return "ExportDeclaration";
    case 280: return "NamedExports";
    case 281: return "NamespaceExport";
    case 282: return "ExportSpecifier";
    case 283: return "MissingDeclaration";
    case 284: return "ExternalModuleReference";
    case 285: return "JsxElement";
    case 286: return "JsxSelfClosingElement";
    case 287: return "JsxOpeningElement";
    case 288: return "JsxClosingElement";
    case 289: return "JsxFragment";
    case 290: return "JsxOpeningFragment";
    case 291: return "JsxClosingFragment";
    case 292: return "JsxAttribute";
    case 293: return "JsxAttributes";
    case 294: return "JsxSpreadAttribute";
    case 295: return "JsxExpression";
    case 296: return "JsxNamespacedName";
    case 297: return "CaseClause";
    case 298: return "DefaultClause";
    case 299: return "HeritageClause";
    case 300: return "CatchClause";
    case 301: return "AssertClause";
    case 302: return "AssertEntry";
    case 303: return "ImportTypeAssertionContainer";
    case 304: return "PropertyAssignment";
    case 305: return "ShorthandPropertyAssignment";
    case 306: return "SpreadAssignment";
    case 307: return "EnumMember";
    case 308: return "SourceFile";
    case 309: return "Bundle";
    case 310: return "FirstJSDocNode";
    case 311: return "JSDocNameReference";
    case 312: return "JSDocMemberName";
    case 313: return "JSDocAllType";
    case 314: return "JSDocUnknownType";
    case 315: return "JSDocNullableType";
    case 316: return "JSDocNonNullableType";
    case 317: return "JSDocOptionalType";
    case 318: return "JSDocFunctionType";
    case 319: return "JSDocVariadicType";
    case 320: return "JSDocNamepathType";
    case 321: return "JSDocComment";
    case 322: return "JSDocText";
    case 323: return "JSDocTypeLiteral";
    case 324: return "JSDocSignature";
    case 325: return "JSDocLink";
    case 326: return "JSDocLinkCode";
    case 327: return "JSDocLinkPlain";
    case 328: return "FirstJSDocTagNode";
    case 329: return "JSDocAugmentsTag";
    case 330: return "JSDocImplementsTag";
    case 331: return "JSDocAuthorTag";
    case 332: return "JSDocDeprecatedTag";
    case 333: return "JSDocClassTag";
    case 334: return "JSDocPublicTag";
    case 335: return "JSDocPrivateTag";
    case 336: return "JSDocProtectedTag";
    case 337: return "JSDocReadonlyTag";
    case 338: return "JSDocOverrideTag";
    case 339: return "JSDocCallbackTag";
    case 340: return "JSDocOverloadTag";
    case 341: return "JSDocEnumTag";
    case 342: return "JSDocParameterTag";
    case 343: return "JSDocReturnTag";
    case 344: return "JSDocThisTag";
    case 345: return "JSDocTypeTag";
    case 346: return "JSDocTemplateTag";
    case 347: return "JSDocTypedefTag";
    case 348: return "JSDocSeeTag";
    case 349: return "JSDocPropertyTag";
    case 350: return "JSDocThrowsTag";
    case 351: return "JSDocSatisfiesTag";
    case 352: return "LastJSDocTagNode";
    case 353: return "SyntaxList";
    case 354: return "NottedStatement";
    case 355: return "NottedTypeElement";
    case 356: return "PartiallytedExpression";
    case 357: return "CommaListExpression";
    case 358: return "SyntheticReferenceExpression";
    case 359: return "Count";
    default: return `SyntaxKind(${kind})`;
  }
}
