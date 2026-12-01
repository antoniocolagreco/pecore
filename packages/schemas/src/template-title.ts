const nameWords: ReadonlyMap<string, string> = new Map<string, string>([
  ["ci", "CI"],
  ["bugfix", "Bug Fix"],
  ["eslint", "ESLint"],
  ["github", "GitHub"],
  ["gitlab", "GitLab"],
  ["mr", "MR"],
  ["on", "on"],
  ["pr", "PR"],
  ["to", "to"],
  ["typecheck", "Type Check"],
]);

export function templateTitle(name: string): string {
  return name.split("-").filter(Boolean).map((word) => nameWords.get(word) ?? word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export function definitionTitle(name: string, title: unknown): string {
  return typeof title === "string" && title.trim() ? title.trim() : templateTitle(name);
}
