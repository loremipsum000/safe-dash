import { statSync } from "node:fs";

export function fileRevision(file: string) {
  const { ino, size, mtimeMs, ctimeMs } = statSync(file);
  return [ino, size, mtimeMs, ctimeMs].join(":");
}

// Only cache public results. A publisher can replace a file with the same mtime.
export function snapshotCache<T>(files: string[], capacity: number) {
  const values = new Map<string, T>();
  let version = "";
  return (key: string, read: () => T) => {
    const next = files.map(fileRevision).join("/");
    if (next !== version) {
      values.clear();
      version = next;
    }
    const hit = values.get(key);
    if (hit !== undefined) return hit;
    const value = read();
    if (values.size >= capacity) values.delete(values.keys().next().value!);
    values.set(key, value);
    return value;
  };
}
