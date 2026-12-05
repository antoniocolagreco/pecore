import { useMemo } from "react";
import type { RiskSnippet, Snippet } from "@pecore/schemas";
import type { ArtifactViewState } from "./artifacts";
import { Button } from "./button";
import { CodeBlock } from "./data";
import { ChevronDownIcon } from "./icons";
import { Text } from "./text";
import s from "./diff.module.css";

type ReviewLine = Snippet;
type Hunk = { header: string; lines: string[]; oldStart: number; newStart: number };
type PatchFile = { name: string; header: string[]; hunks: Hunk[] };
type Row = { kind: "ctx" | "del" | "add" | "meta"; old: number | null; new: number | null; text: string; mark: [number, number] | null };

function patchPath(raw: string): string {
  const path: string = raw.split("\t")[0] ?? "";
  if (!path.startsWith('"')) return path.replace(/^[ab]\//, "");
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  for (const match of path.slice(1, -1).matchAll(/\\([0-7]{3}|.)|([^\\]+)/g)) {
    const escape: string | undefined = match[1];
    if (escape && /^[0-7]{3}$/.test(escape)) bytes.push(Number.parseInt(escape, 8));
    else bytes.push(...encoder.encode(escape === "t" ? "\t" : escape === "n" ? "\n" : escape === "r" ? "\r" : (escape ?? match[2] ?? "")));
  }
  return new TextDecoder().decode(Uint8Array.from(bytes)).replace(/^[ab]\//, "");
}

function parsePatch(content: string): PatchFile[] {
  const files: PatchFile[] = [];
  let file: PatchFile | undefined;
  let hunk: Hunk | undefined;
  for (const line of content.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      const right: string = line.match(/("(?:[^"\\]|\\.)*"|b\/.*)$/)?.[1] ?? "";
      file = { name: patchPath(right), header: [line], hunks: [] };
      files.push(file);
      hunk = undefined;
    } else if (!file && line.startsWith("--- ")) {
      file = { name: patchPath(line.slice(4)), header: [line], hunks: [] };
      files.push(file);
    } else if (file && line.startsWith("@@ ")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
      hunk = { header: line, lines: [], oldStart: Number(m?.[1] ?? 1), newStart: Number(m?.[2] ?? 1) };
      file.hunks.push(hunk);
    } else if (hunk) {
      if (line !== "" || hunk.lines.length > 0) hunk.lines.push(line);
    } else if (file) {
      file.header.push(line);
      if (line.startsWith("+++ ") && line !== "+++ /dev/null") file.name = patchPath(line.slice(4));
      if (line.startsWith("--- ") && line !== "--- /dev/null") file.name = patchPath(line.slice(4));
      if (line.startsWith("rename to ")) file.name = line.slice("rename to ".length);
    }
  }
  for (const f of files) for (const h of f.hunks) while (h.lines.at(-1) === "") h.lines.pop();
  return files;
}

export function diffFiles(content: string): string[] {
  return [...new Set<string>(parsePatch(content).map((file) => file.name).filter(Boolean))];
}

function changedRange(a: string, b: string): [[number, number], [number, number]] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [
    [start, a.length - end],
    [start, b.length - end],
  ];
}

function rows(h: Hunk): Row[] {
  const out: Row[] = [];
  let oldNo = h.oldStart;
  let newNo = h.newStart;
  let i = 0;
  while (i < h.lines.length) {
    const line = h.lines[i]!;
    if (line.startsWith("-") || line.startsWith("+")) {
      const dels: string[] = [];
      const adds: string[] = [];
      while (i < h.lines.length && h.lines[i]!.startsWith("-")) dels.push(h.lines[i++]!.slice(1));
      while (i < h.lines.length && h.lines[i]!.startsWith("+")) adds.push(h.lines[i++]!.slice(1));
      const paired = dels.length === adds.length;
      dels.forEach((text, k) => out.push({ kind: "del", old: oldNo++, new: null, text, mark: paired ? changedRange(text, adds[k]!)[0] : null }));
      adds.forEach((text, k) => out.push({ kind: "add", old: null, new: newNo++, text, mark: paired ? changedRange(dels[k]!, text)[1] : null }));
      continue;
    }
    if (line.startsWith("\\")) out.push({ kind: "meta", old: null, new: null, text: line, mark: null });
    else out.push({ kind: "ctx", old: oldNo++, new: newNo++, text: line.slice(1), mark: null });
    i++;
  }
  return out;
}

function Code({ row }: { row: Row }) {
  if (!row.mark || row.mark[0] >= row.mark[1] || row.mark[1] - row.mark[0] === row.text.length) return <>{row.text}</>;
  const [a, b] = row.mark;
  return (
    <>
      {row.text.slice(0, a)}
      <mark className={row.kind === "del" ? s.markDel : s.markAdd}>{row.text.slice(a, b)}</mark>
      {row.text.slice(b)}
    </>
  );
}

function hunkLines(hunk: Hunk): { oldStart: number; oldEnd: number; newStart: number; newEnd: number } {
  let oldEnd: number = hunk.oldStart - 1;
  let newEnd: number = hunk.newStart - 1;
  for (const line of hunk.lines) {
    if (line.startsWith("+")) newEnd++;
    else if (line.startsWith("-")) oldEnd++;
    else if (!line.startsWith("\\")) {
      oldEnd++;
      newEnd++;
    }
  }
  return { oldStart: hunk.oldStart, oldEnd, newStart: hunk.newStart, newEnd };
}

function riskAt(snippets: readonly RiskSnippet[], file: string, hunk: Hunk): RiskSnippet | undefined {
  const range = hunkLines(hunk);
  return snippets.find((snippet) => {
    if (snippet.location.path !== file) return false;
    return snippet.location.side === "base"
      ? snippet.location.startLine <= range.oldEnd && snippet.location.endLine >= range.oldStart
      : snippet.location.startLine <= range.newEnd && snippet.location.endLine >= range.newStart;
  });
}

function HunkTable({ hunk, risk, file, onComment }: { hunk: Hunk; risk: RiskSnippet | undefined; file: string; onComment: ((line: ReviewLine) => void) | undefined }) {
  const lines = useMemo(() => rows(hunk), [hunk]);
  return (
    <table className={s.table}>
      <colgroup>
        <col className={s.numCol} />
        <col className={s.numCol} />
        <col className={s.signCol} />
        <col />
      </colgroup>
      <tbody>
        <tr className={s.hunkRow}>
          <td className={s.num} colSpan={2} />
          <td className={s.code} colSpan={2}>
            {hunk.header}
            {risk !== undefined ? <span className={s.risk} title={risk.riskAnalysis}>Risky{risk.description ? ` · ${risk.description}` : ""}</span> : null}
          </td>
        </tr>
        {lines.map((r, i) => {
          const line: number | null = r.new ?? r.old;
          const side: Snippet["side"] = r.new !== null ? "head" : "base";
          return (
            <tr key={i} className={s[r.kind]}>
              <td className={s.num}>{r.old ?? ""}</td>
              <td className={s.num}>{r.new ?? ""}</td>
              <td className={s.sign}>{r.kind === "del" ? "-" : r.kind === "add" ? "+" : ""}</td>
              <td className={s.code}>
                {onComment && line !== null
                  ? <button type="button" className={s.comment} aria-label={`Comment on line ${line}`} onClick={() => onComment({ path: file, side, startLine: line, endLine: line })}><Code row={r} /></button>
                  : <Code row={r} />}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function FileBlock({ file, hunks, onComment, open, onToggle }: {
  file: PatchFile;
  hunks: { hunk: Hunk; risk: RiskSnippet | undefined }[];
  onComment: ((line: ReviewLine) => void) | undefined;
  open: boolean;
  onToggle(): void;
}) {
  const adds = file.hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith("+")).length, 0);
  const dels = file.hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith("-")).length, 0);
  const binary = file.hunks.length === 0;
  return (
    <section className={s.file}>
      <button type="button" className={s.fileHeader} aria-expanded={open} onClick={onToggle}>
        <ChevronDownIcon style={open ? undefined : { rotate: "-90deg" }} />
        <span className={s.fileName}>{file.name || "patch"}</span>
        <span className={s.adds}>+{adds}</span>
        <span className={s.dels}>−{dels}</span>
        {hunks.some((h) => h.risk !== undefined) ? <span className={s.risk}>Risky</span> : null}
      </button>
      {open ? binary ? <pre className={s.meta}>{file.header.slice(1).join("\n") || "No text changes"}</pre> : hunks.map((h, i) => <HunkTable key={i} hunk={h.hunk} risk={h.risk} file={file.name} onComment={onComment} />) : null}
    </section>
  );
}

export function DiffView({
  content, risk, onComment, state,
}: {
  content: string;
  risk?: readonly RiskSnippet[] | undefined;
  onComment?: ((line: ReviewLine) => void) | undefined;
  state: Pick<ArtifactViewState, "collapsedFiles" | "onCollapseChange" | "limit" | "onLimitChange">;
}) {
  const files = useMemo(() => parsePatch(content), [content]);
  const snippets: readonly RiskSnippet[] = risk ?? [];
  const blocks = files
    .map((file, index) => {
      const hunks = file.hunks.map((hunk) => ({ hunk, risk: riskAt(snippets, file.name, hunk) }));
      return { file, index, hunks: [...hunks.filter((h) => h.risk !== undefined), ...hunks.filter((h) => h.risk === undefined)] };
    })
    .sort((a, b) => Number(b.hunks.some((h) => h.risk !== undefined)) - Number(a.hunks.some((h) => h.risk !== undefined)));
  if (blocks.length === 0) return <CodeBlock label="Diff">{content || "Empty diff"}</CodeBlock>;
  return (
    <div className={s.diff}>
      <Text tone="muted">
        {files.length} file{files.length === 1 ? "" : "s"} changed{snippets.length ? ` · ${snippets.length} risky snippet${snippets.length === 1 ? "" : "s"} shown first` : ""}
      </Text>
      {blocks.slice(0, state.limit).map((b) => {
        const open: boolean = !state.collapsedFiles.has(b.file.name);
        return <FileBlock key={`${b.file.name}:${b.index}`} file={b.file} hunks={b.hunks}
          open={open}
          onToggle={() => state.onCollapseChange(b.file.name, open)}
          onComment={onComment} />;
      })}
      {blocks.length > state.limit ? <Button onClick={() => state.onLimitChange(state.limit + 30)}>Show {Math.min(30, blocks.length - state.limit)} more files</Button> : null}
    </div>
  );
}
