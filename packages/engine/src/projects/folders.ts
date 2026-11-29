import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";

export class UnsafeProjectFolder extends Error {}

function within(parent: string, path: string): boolean {
  const offset: string = relative(parent, path);
  return offset !== "" && offset !== ".." && !offset.startsWith(`..${sep}`) && !isAbsolute(offset);
}

export function overlaps(a: string, b: string): boolean {
  return a === b || within(a, b) || within(b, a);
}

export async function canonicalPath(path: string): Promise<string> {
  const absolute: string = resolve(path);
  const missing: string[] = [];
  let current: string = absolute;
  for (;;) {
    try {
      return resolve(await realpath(current), ...missing);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent: string = dirname(current);
      if (parent === current) return absolute;
      missing.unshift(basename(current));
      current = parent;
    }
  }
}

export function absoluteProjectFolder(input: string | null): string | null {
  if (input === null) return null;
  const folder: string = input === "~" || input.startsWith("~/") ? join(homedir(), input.slice(1)) : input;
  if (!isAbsolute(folder) || folder.includes("\0")) throw new Error("Enter an absolute path for the project folder.");
  return resolve(folder);
}

export async function checkSafeProjectFolder(path: string, home: string, others: readonly string[] = []): Promise<string> {
  const resolved: string = await canonicalPath(path);
  const data: string = await canonicalPath(home);
  const userHome: string = await canonicalPath(homedir());
  if (resolved === parse(resolved).root) throw new UnsafeProjectFolder(`The project folder ${path} is a filesystem root.`);
  if (resolved === userHome || within(resolved, userHome)) {
    throw new UnsafeProjectFolder(`The project folder ${path} is the home folder or contains it.`);
  }
  if (overlaps(resolved, data)) throw new UnsafeProjectFolder(`The project folder ${path} overlaps ${data}.`);
  for (const other of others) {
    const folder: string = await canonicalPath(other);
    if (overlaps(resolved, folder)) throw new UnsafeProjectFolder(`The project folder ${path} overlaps another project's folder ${other}.`);
  }
  return resolved;
}
