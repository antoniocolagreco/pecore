import type { Login } from "./types";

const locks = new Map<string, Promise<void>>();

function key(login: Login): string {
  return `${login.osUser}\0${login.configDir}`;
}

export async function acquireLoginStart(login: Login): Promise<() => void> {
  const name: string = key(login);
  const previous: Promise<void> = locks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail: Promise<void> = previous.then(() => current);
  locks.set(name, tail);
  await previous;
  let released: boolean = false;
  return () => {
    if (released) return;
    released = true;
    release();
    if (locks.get(name) === tail) locks.delete(name);
  };
}

export async function withLoginStart<T>(login: Login, work: () => Promise<T>): Promise<T> {
  const release: () => void = await acquireLoginStart(login);
  try {
    return await work();
  } finally {
    release();
  }
}
