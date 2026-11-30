import { describe, expect, it } from "vitest";
import { codeLanguage, codeLanguageName, codeTokens } from "./code-highlight";

function classes(code: string, language: string): string[] {
  return codeTokens(code, language).flatMap((token) => token.classes === null ? [] : token.classes.split(" "));
}

describe("code highlighting", () => {
  it("highlights TypeScript keywords, strings and comments", () => {
    const tokens = codeTokens('const answer: string = "yes"; // note', "ts").filter((token) => token.classes !== null);
    expect(tokens.find((token) => token.text === "const")?.classes).toBe("code-token-keyword");
    expect(tokens.find((token) => token.text === '"yes"')?.classes).toBe("code-token-string");
    expect(tokens.find((token) => token.text.startsWith("// note"))?.classes).toBe("code-token-comment");
  });

  it("highlights shell commands, strings and comments", () => {
    const tokenClasses = classes('echo "$HOME" # note', "sh");
    expect(tokenClasses).toContain("code-token-name");
    expect(tokenClasses).toContain("code-token-string");
    expect(tokenClasses).toContain("code-token-comment");
  });

  it("highlights JSON names, strings and literals", () => {
    const tokenClasses = classes('{"name": "pecore", "ok": true}', "json");
    expect(tokenClasses).toContain("code-token-name");
    expect(tokenClasses).toContain("code-token-string");
    expect(tokenClasses).toContain("code-token-keyword");
  });

  it("keeps unknown and missing languages as plain text", () => {
    for (const language of ["unknown", "", undefined]) {
      expect(codeTokens('const answer: string = "yes";', language)).toEqual([
        { text: 'const answer: string = "yes";', classes: null },
      ]);
    }
  });

  it("accepts language aliases and ignores an info string's extra words", () => {
    for (const language of ["typescript", "ts", "TS", "ts title=example.ts"]) {
      expect(codeLanguage(language)).not.toBeNull();
    }
    expect(codeLanguage("md")).toBe(codeLanguage("markdown"));
    expect(codeLanguage("nope")).toBeNull();
    expect(codeLanguageName("language-ts")).toBe("ts");
    expect(codeLanguageName("language-ts extra")).toBe("ts");
    expect(codeLanguageName(undefined)).toBeUndefined();
  });
});
