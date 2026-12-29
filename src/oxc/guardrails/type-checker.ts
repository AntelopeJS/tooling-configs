import ts from "../../typescript6.ts";

import { normalize, programConfig, project } from "./tsconfig-program.ts";
import { isTsx, lintedSource, scriptView } from "./vue-script.ts";

/** A linted file as the TypeScript program of its tsconfig types it. */
export interface TypedFile {
  checker: ts.TypeChecker;
  program: ts.Program;
  options: ts.CompilerOptions;
  sourceFile: ts.SourceFile;
}

/** The program of the tsconfig that lists the file typed last. The lint run holds no other: the programs of all the tsconfigs of a large repository do not fit in Node's default heap. */
let current: { config: string; program: ts.Program } | undefined;

/** The parsed files, which consecutive programs share while their compiler options parse a file alike, as those of a monorepo's Nuxt sites do. */
let documents = {
  settings: "",
  registry: ts.createDocumentRegistry(ts.sys.useCaseSensitiveFileNames),
};

/** The registry of {@link documents} for `settings`, a new one when they parse a file another way than the current program's. */
function registryFor(settings: ts.CompilerOptions): ts.DocumentRegistry {
  const key = documents.registry.getKeyForCompilationSettings(settings);
  if (documents.settings !== key)
    documents = {
      settings: key,
      registry: ts.createDocumentRegistry(ts.sys.useCaseSensitiveFileNames),
    };
  return documents.registry;
}

/** `options` without `pathsBasePath`, the directory of the config that declares `paths`, which TypeScript adds to the key of a parse in {@link documents} though it changes no parse. The programs of configs that keep `paths` in different directories, as the tsconfig Nuxt generates for each site does, then share the files they all read. */
function registrySettings(options: ts.CompilerOptions): ts.CompilerOptions {
  return { ...options, pathsBasePath: undefined };
}

function isVue(path: string): boolean {
  return path.endsWith(".vue");
}

/** A file as the program reads it, and whether it holds JSX that its extension does not announce, as a `lang="tsx"` component does. */
interface View {
  text: string;
  tsx: boolean;
}

/** A file as the program reads it: a component as its script view, undefined when it has none, and any other file as written. */
function viewOf(path: string, text: string): View | undefined {
  if (!isVue(path)) return { text, tsx: false };
  const view = scriptView(text);
  return view === undefined ? undefined : { text: view, tsx: isTsx(text) };
}

/** The TSX component views, parsed outside {@link documents}, which keeps one parse kind per path and fails on a path whose script changes between `lang="ts"` and `lang="tsx"`. */
const tsxViews = new Map<string, ts.SourceFile>();

function tsxView(
  name: string,
  text: string,
  language: ts.ScriptTarget | ts.CreateSourceFileOptions,
): ts.SourceFile {
  const cached = tsxViews.get(name);
  if (cached?.text === text) return cached;
  const parsed = ts.createSourceFile(
    name,
    text,
    language,
    true,
    ts.ScriptKind.TSX,
  );
  tsxViews.set(name, parsed);
  return parsed;
}

function readView(host: ts.CompilerHost, name: string): View | undefined {
  const text = host.readFile(name);
  return text === undefined ? undefined : viewOf(name, text);
}

/** Whether `sourceFile` is `view` parsed as its kind. Only a component changes kind with its text; the extension of any other file decides whether it holds JSX, as a `.js` or `.tsx` file does. */
function parses(sourceFile: ts.SourceFile | undefined, view: View): boolean {
  return (
    sourceFile?.text === view.text &&
    (!isVue(sourceFile.fileName) ||
      (sourceFile.languageVariant === ts.LanguageVariant.JSX) === view.tsx)
  );
}

/** The files of a tsconfig whose program was dropped, as that program read them. */
type Dropped = ReadonlyMap<string, View>;

const dropped = new Map<string, Dropped>();

type Recorder = (files: Dropped, typed: TypedFile, node: ts.Node) => void;

const recorders: Recorder[] = [];

/** Drops the current program, once every question has recorded what a rule may still ask about the files its tsconfig lists: oxlint interleaves the files of every tsconfig. */
function dropCurrent(): void {
  if (current === undefined) return;
  const { config, program } = current;
  current = undefined;
  const files = new Map<string, View>();
  for (const file of project(config)?.files ?? []) {
    const sourceFile = program.getSourceFile(file);
    if (
      sourceFile === undefined ||
      sourceFile.isDeclarationFile ||
      file.includes("/node_modules/")
    )
      continue;
    files.set(normalize(file), {
      text: sourceFile.text,
      tsx: isVue(file) && sourceFile.languageVariant === ts.LanguageVariant.JSX,
    });
    const typed = typedBy(program, sourceFile);
    const visit = (node: ts.Node): void => {
      for (const record of recorders) record(files, typed, node);
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  dropped.set(config, files);
}

function build(
  config: string,
  path: string,
  view: View,
): ts.Program | undefined {
  const parsed = project(config);
  if (parsed === undefined) return undefined;
  const oldProgram = current?.config === config ? current.program : undefined;
  if (oldProgram === undefined) dropCurrent();
  dropped.delete(config);
  const rootNames = [...parsed.files];
  const options = rootNames.some(isVue)
    ? { ...parsed.options, allowNonTsExtensions: true }
    : parsed.options;
  const host = ts.createCompilerHost(options, true);
  const settings = registrySettings(options);
  const registry = registryFor(settings);
  host.getSourceFile = (name, language) => {
    const content = normalize(name) === path ? view : readView(host, name);
    if (content === undefined) return undefined;
    return content.tsx
      ? tsxView(name, content.text, language)
      : registry.acquireDocument(
          name,
          settings,
          ts.ScriptSnapshot.fromString(content.text),
          content.text,
          undefined,
          language,
        );
  };
  const program = ts.createProgram({
    rootNames,
    options,
    host,
    oldProgram,
  });
  current = { config, program };
  return program;
}

function typedBy(program: ts.Program, sourceFile: ts.SourceFile): TypedFile {
  return {
    checker: program.getTypeChecker(),
    program,
    options: program.getCompilerOptions(),
    sourceFile,
  };
}

/**
 * The type checker of the tsconfig program that lists `file`, rebuilt from the
 * previous one when `text` differs from what it read, and built again when the
 * file typed before is another tsconfig's: a rule that types many files asks a
 * {@link typeQuestion} instead. Undefined when no tsconfig lists the file, or
 * when it is a component with no script view.
 */
export function typedFile(file: string, text: string): TypedFile | undefined {
  const config = programConfig(file);
  if (config === undefined) return undefined;
  const path = normalize(file);
  const view = viewOf(path, text);
  if (view === undefined) return undefined;
  const cached = current?.config === config ? current.program : undefined;
  const program = parses(cached?.getSourceFile(path), view)
    ? cached
    : build(config, path, view);
  const sourceFile = program?.getSourceFile(path);
  return program && sourceFile ? typedBy(program, sourceFile) : undefined;
}

/** Data that holds no type or node, either of which would keep its whole program in the heap. */
type Plain =
  | string
  | number
  | boolean
  | readonly Plain[]
  | { readonly [key: string]: Plain };

/** What a rule asks the type checker about the nodes `matches` accepts. */
interface TypeQuestion<N extends ts.Node, A extends Plain> {
  matches: (node: ts.Node) => node is N;
  /** Whether a rule may ask about `node`, whose answer is then recorded before its program is dropped. A node this leaves out costs a program built again when a rule asks about it, never another answer. */
  mayAsk: (node: N) => boolean;
  answer: (typed: TypedFile, node: N) => A;
}

/** Asks about the node that spans `range` in `file`, whose text is `text`; undefined when no tsconfig lists the file or no such node matches. */
type AskType<A> = (
  file: string,
  text: string,
  range: readonly [number, number],
) => A | undefined;

/** A question to the type checker whose answers outlive the program that gave them, so the lint run holds one program at a time. */
export function typeQuestion<N extends ts.Node, A extends Plain>({
  matches,
  mayAsk,
  answer,
}: TypeQuestion<N, A>): AskType<A> {
  const recorded = new WeakMap<Dropped, Map<string, A>>();
  function keyOf(path: string, start: number, end: number): string {
    return `${path}:${start}:${end}`;
  }
  recorders.push((files, typed, node) => {
    if (!matches(node) || !mayAsk(node)) return;
    const { sourceFile } = typed;
    const answers = recorded.get(files) ?? new Map<string, A>();
    recorded.set(files, answers);
    const key = keyOf(
      normalize(sourceFile.fileName),
      node.getStart(sourceFile),
      node.end,
    );
    if (!answers.has(key)) answers.set(key, answer(typed, node));
  });
  return (file, text, range) => {
    const config = programConfig(file);
    const files = config === undefined ? undefined : dropped.get(config);
    const path = normalize(file);
    const read = files?.get(path);
    const view = viewOf(path, text);
    if (
      files !== undefined &&
      read !== undefined &&
      read.text === view?.text &&
      read.tsx === view.tsx
    ) {
      const known = recorded.get(files)?.get(keyOf(path, ...range));
      if (known !== undefined) return known;
    }
    const typed = typedFile(file, text);
    const node = typed && nodeAt(typed.sourceFile, { range }, matches);
    return node && answer(typed, node);
  };
}

/** Answers `ask` for `range` in a linted file, shifting the range into a Vue component's script view when oxlint passes the script alone. */
export function askLinted<A>(
  ask: AskType<A>,
  filename: string,
  text: string,
  [start, end]: readonly [number, number],
): A | undefined {
  const linted = lintedSource(filename, text);
  return (
    linted &&
    ask(filename, linted.text, [start + linted.offset, end + linted.offset])
  );
}

/** The members of a union type, or the type itself as a single-element list. */
export function unionMembers(type: ts.Type): readonly ts.Type[] {
  return type.isUnion() ? type.types : [type];
}

/** Whether `node` is the parentheses, `as`, `<T>`, `satisfies` or `!` around an expression, which change no value. */
export function isWrapper(
  node: ts.Node,
): node is
  | ts.ParenthesizedExpression
  | ts.AssertionExpression
  | ts.SatisfiesExpression
  | ts.NonNullExpression {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  );
}

/** The node `test` accepts that spans exactly the `range` of an ESTree node, as oxlint and ESLint give it. */
function nodeAt<T extends ts.Node>(
  sourceFile: ts.SourceFile,
  { range: [start, end] }: { range: readonly [number, number] },
  test: (node: ts.Node) => node is T,
): T | undefined {
  let found: T | undefined;
  function visit(node: ts.Node): void {
    if (found !== undefined || node.pos > start || node.end < end) return;
    if (test(node) && node.getStart(sourceFile) === start && node.end === end)
      found = node;
    else ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}
