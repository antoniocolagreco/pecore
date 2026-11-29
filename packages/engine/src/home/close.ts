import { chmod, lstat, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const opened: RegExp[] = [/^adapters$/, /^chats$/, /^harness\/(?!.*\/)/, /^test$/, /^projects\/[^/]+\/(work|repo\.git)$/];

export async function closeHome(home: string): Promise<void> {
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path: string = join(dir, entry.name);
      const rel: string = relative(home, path);
      if (entry.isSymbolicLink() || opened.some((pattern) => pattern.test(rel))) continue;
      const info = await lstat(path).catch(() => null);
      if (!info) continue;
      const mode: number = info.mode & 0o7777;
      const closed: number = entry.isDirectory() ? mode & ~0o007 : mode & ~0o077;
      if (closed !== mode) await chmod(path, closed);
      if (entry.isDirectory()) await walk(path);
    }
  };
  await walk(home);
}
