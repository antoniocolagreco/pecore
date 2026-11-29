const documentWideSyntax: RegExp = /^ {0,3}(?:\[[^\]\n]+\]:|<[A-Za-z!?/]|:::|\$\$)|\[\^/m;
const fencePattern: RegExp = /^ {0,3}(`{3,}(?![^`\n]*`)|~{3,})/;
const continuationPattern: RegExp = /^(?:[ \t]|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$))/;
const setextUnderlinePattern: RegExp = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*(?:=+|-+)[ \t]*$/;

export function splitMarkdownBlocks(text: string): string[] | null {
  if (text.startsWith("\ufeff") || text.includes("\r") || documentWideSyntax.test(text)) return null;
  const blocks: string[] = [];
  let blockStart: number = 0;
  let lineStart: number = 0;
  let fence: string | null = null;
  let fenceIndent: number = 0;
  let afterBlankLine: boolean = false;
  let afterContentLine: boolean = false;
  for (const line of text.split("\n")) {
    const opener: string | undefined = fencePattern.exec(line)?.[1];
    const mayUnderline: boolean = afterContentLine;
    afterContentLine = false;
    if (fence !== null) {
      if (/\S/.test(line.slice(0, fenceIndent))) return null;
      if (opener && opener[0] === fence[0] && opener.length >= fence.length && line.trim() === opener) {
        fence = null;
      }
    } else if (line.trim() === "") {
      afterBlankLine = true;
    } else {
      if (mayUnderline && setextUnderlinePattern.test(line)) return null;
      afterContentLine = opener === undefined;
      if (afterBlankLine && lineStart > blockStart && !continuationPattern.test(line)) {
        blocks.push(text.slice(blockStart, lineStart));
        blockStart = lineStart;
      }
      afterBlankLine = false;
      fence = opener ?? null;
      if (opener) fenceIndent = line.indexOf(opener);
    }
    lineStart += line.length + 1;
  }
  blocks.push(text.slice(blockStart));
  return blocks;
}
