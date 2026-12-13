import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

export function temporaryDirectory(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "safe-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
