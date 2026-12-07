import { dirname, isAbsolute, join, resolve } from "node:path";
import { repositoryDir } from "../workdir/worktrees";

function linux(): void {
  if (process.platform === "darwin") throw new Error("not supported on macOS yet");
}

function quote(value: string): string {
  if (value.includes("\0")) throw new Error("Shell arguments cannot contain NUL");
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function appAccount(user: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_.-]*\$?$/.test(user) || user === "root") {
    throw new Error("Invalid app user");
  }
  return user;
}

export function projectAccessScript(projectDir: string, appUser: string, repositoryIds: readonly string[]): string {
  linux();
  const app = appAccount(appUser);
  if (!isAbsolute(projectDir) || resolve(projectDir) === "/") throw new Error("Invalid project directory");
  const project = resolve(projectDir);
  const work = join(project, "work");
  const owner = `${quote(app)}:"$(id -gn -- ${quote(app)})"`;
  const commands = [
    "set -eu",
    "export PATH=/usr/sbin:/usr/bin:/sbin:/bin",
    ...[project, work, join(project, "repositories")].map((path) => `test ! -L ${quote(path)} && test -d ${quote(path)} || exit 1`),
    `chown -- ${owner} ${quote(work)}`,
    `chmod 00700 -- ${quote(work)}`,
    `find -P ${quote(work)} -mindepth 1 -maxdepth 1 -type d -exec chown -hRP -- ${owner} {} +`,
  ];
  for (const id of repositoryIds) {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("Invalid repository ID");
    const repo: string = repositoryDir(project, id);
    commands.push(...[dirname(repo), repo].map((path) => `test ! -L ${quote(path)} && test -d ${quote(path)} || exit 1`));
  for (const name of ["config", "HEAD", "hooks", "info"]) {
    const path = quote(join(repo, name));
    commands.push(`test ! -L ${path}`);
    commands.push(name === "hooks" || name === "info" ? `mkdir -p -- ${path}` : `test -f ${path}`);
    commands.push(`chown -hRP -- ${quote(app)} ${path}`, `chmod -R go-w,a+rX -- ${path}`);
  }
  for (const name of ["objects", "refs", "logs", "worktrees"]) {
    const path = quote(join(repo, name));
    commands.push(
      `test ! -L ${path}`,
      `if test -d ${path}; then`,
      `  chown -hRP -- ${quote(app)} ${path}`,
      `  chmod -R g-w -- ${path}`,
      `  find -P ${path} -type d -exec chmod g-s -- {} +`,
      "fi",
    );
  }
  const packedRefs = quote(join(repo, "packed-refs"));
  commands.push(
    `test ! -L ${packedRefs}`,
    `if test -f ${packedRefs}; then chown -- ${quote(app)} ${packedRefs}; chmod g-w -- ${packedRefs}; fi`,
    `chown -- ${owner} ${quote(repo)}`,
    `chmod 00755 -- ${quote(repo)}`,
  );
  }
  return [...commands, ""].join("\n");
}
