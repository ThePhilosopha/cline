import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach } from "vitest";

// Tests must never write into the real Nimble data folder. Set again before
// each test because some tests clear the variable when they finish.
const dataDir = mkdtempSync(join(tmpdir(), "nimble-test-data-"));
process.env.CLINE_DATA_DIR ??= dataDir;
beforeEach(() => {
	process.env.CLINE_DATA_DIR ??= dataDir;
});
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));
