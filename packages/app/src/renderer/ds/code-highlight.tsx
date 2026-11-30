import { Fragment } from "react";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import type { Language } from "@codemirror/language";
import { c, cpp, csharp, java, kotlin, scala } from "@codemirror/legacy-modes/mode/clike";
import { css, less, sCSS } from "@codemirror/legacy-modes/mode/css";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { go } from "@codemirror/legacy-modes/mode/go";
import { javascript, typescript } from "@codemirror/legacy-modes/mode/javascript";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { python } from "@codemirror/legacy-modes/mode/python";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { rust } from "@codemirror/legacy-modes/mode/rust";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { mySQL, pgSQL, standardSQL } from "@codemirror/legacy-modes/mode/sql";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { html, xml } from "@codemirror/legacy-modes/mode/xml";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { highlightTree, tags } from "@lezer/highlight";
import "./code-highlight.css";

const shellLanguage: Language = StreamLanguage.define(shell);
const pythonLanguage: Language = StreamLanguage.define(python);
const rustLanguage: Language = StreamLanguage.define(rust);
const yamlLanguage: Language = StreamLanguage.define(yaml);
const diffLanguage: Language = StreamLanguage.define(diff);
const javascriptLanguage: Language = StreamLanguage.define(javascript);
const typescriptLanguage: Language = StreamLanguage.define(typescript);
const htmlLanguage: Language = StreamLanguage.define(html);
const xmlLanguage: Language = StreamLanguage.define(xml);
const cssLanguage: Language = StreamLanguage.define(css);
const scssLanguage: Language = StreamLanguage.define(sCSS);
const lessLanguage: Language = StreamLanguage.define(less);
const sqlLanguage: Language = StreamLanguage.define(standardSQL);
const mysqlLanguage: Language = StreamLanguage.define(mySQL);
const postgresLanguage: Language = StreamLanguage.define(pgSQL);
const goLanguage: Language = StreamLanguage.define(go);
const cLanguage: Language = StreamLanguage.define(c);
const cppLanguage: Language = StreamLanguage.define(cpp);
const csharpLanguage: Language = StreamLanguage.define(csharp);
const javaLanguage: Language = StreamLanguage.define(java);
const kotlinLanguage: Language = StreamLanguage.define(kotlin);
const scalaLanguage: Language = StreamLanguage.define(scala);
const tomlLanguage: Language = StreamLanguage.define(toml);
const dockerfileLanguage: Language = StreamLanguage.define(dockerFile);
const propertiesLanguage: Language = StreamLanguage.define(properties);
const powershellLanguage: Language = StreamLanguage.define(powerShell);
const rubyLanguage: Language = StreamLanguage.define(ruby);
const swiftLanguage: Language = StreamLanguage.define(swift);
const luaLanguage: Language = StreamLanguage.define(lua);
const jsonLanguage: Language = json().language;
const markdownLanguage: Language = markdown().language;

const languages: Record<string, Language> = {
  ts: typescriptLanguage,
  typescript: typescriptLanguage,
  mts: typescriptLanguage,
  cts: typescriptLanguage,
  tsx: typescriptLanguage,
  js: javascriptLanguage,
  javascript: javascriptLanguage,
  mjs: javascriptLanguage,
  cjs: javascriptLanguage,
  jsx: javascriptLanguage,
  json: jsonLanguage,
  jsonc: jsonLanguage,
  sh: shellLanguage,
  bash: shellLanguage,
  shell: shellLanguage,
  zsh: shellLanguage,
  console: shellLanguage,
  shellsession: shellLanguage,
  py: pythonLanguage,
  python: pythonLanguage,
  rs: rustLanguage,
  rust: rustLanguage,
  yaml: yamlLanguage,
  yml: yamlLanguage,
  md: markdownLanguage,
  markdown: markdownLanguage,
  mdx: markdownLanguage,
  diff: diffLanguage,
  patch: diffLanguage,
  html: htmlLanguage,
  htm: htmlLanguage,
  xml: xmlLanguage,
  svg: xmlLanguage,
  css: cssLanguage,
  scss: scssLanguage,
  less: lessLanguage,
  sql: sqlLanguage,
  mysql: mysqlLanguage,
  pgsql: postgresLanguage,
  postgres: postgresLanguage,
  sqlite: sqlLanguage,
  go: goLanguage,
  golang: goLanguage,
  c: cLanguage,
  h: cLanguage,
  cpp: cppLanguage,
  "c++": cppLanguage,
  cc: cppLanguage,
  hpp: cppLanguage,
  cs: csharpLanguage,
  csharp: csharpLanguage,
  "c#": csharpLanguage,
  java: javaLanguage,
  kt: kotlinLanguage,
  kotlin: kotlinLanguage,
  scala: scalaLanguage,
  toml: tomlLanguage,
  dockerfile: dockerfileLanguage,
  docker: dockerfileLanguage,
  ini: propertiesLanguage,
  properties: propertiesLanguage,
  env: propertiesLanguage,
  ps1: powershellLanguage,
  powershell: powershellLanguage,
  pwsh: powershellLanguage,
  rb: rubyLanguage,
  ruby: rubyLanguage,
  swift: swiftLanguage,
  lua: luaLanguage,
};

export const codeHighlightStyle: HighlightStyle = HighlightStyle.define([
  { tag: [tags.propertyName, tags.variableName], class: "code-token-name" },
  { tag: tags.string, class: "code-token-string" },
  { tag: tags.number, class: "code-token-number" },
  { tag: [tags.keyword, tags.bool, tags.null, tags.atom], class: "code-token-keyword" },
  { tag: tags.comment, class: "code-token-comment" },
  { tag: tags.heading, class: "code-token-heading" },
  { tag: tags.strong, class: "code-token-strong" },
  { tag: tags.emphasis, class: "code-token-emphasis" },
  { tag: [tags.link, tags.url], class: "code-token-link" },
  { tag: tags.monospace, class: "code-token-monospace" },
  { tag: [tags.processingInstruction, tags.list, tags.quote], class: "code-token-punctuation" },
]);

export const highlight = syntaxHighlighting(codeHighlightStyle);

export function codeLanguage(info: string | undefined): Language | null {
  if (!info) return null;
  const name: string | undefined = /^[\w#+.-]+/.exec(info.trim().toLowerCase())?.[0];
  return name !== undefined && Object.hasOwn(languages, name) ? languages[name]! : null;
}

export function codeLanguageName(className: string | undefined): string | undefined {
  return className === undefined ? undefined : /(?:^|\s)language-(\S+)/.exec(className)?.[1];
}

export type CodeToken = { text: string; classes: string | null };

export function codeTokens(code: string, language: string | undefined): CodeToken[] {
  const parsed: Language | null = codeLanguage(language);
  if (!parsed) return [{ text: code, classes: null }];
  const tokens: CodeToken[] = [];
  let at: number = 0;
  highlightTree(parsed.parser.parse(code), codeHighlightStyle, (from: number, to: number, classes: string) => {
    if (from > at) tokens.push({ text: code.slice(at, from), classes: null });
    tokens.push({ text: code.slice(from, to), classes });
    at = to;
  });
  if (at < code.length) tokens.push({ text: code.slice(at), classes: null });
  return tokens;
}

export function HighlightedCode({ code, language }: { code: string; language: string | undefined }) {
  return (
    <>
      {codeTokens(code, language).map((token, index) => token.classes === null
        ? <Fragment key={index}>{token.text}</Fragment>
        : <span key={index} className={token.classes}>{token.text}</span>)}
    </>
  );
}
