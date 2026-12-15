import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { loadConfig } from "../src/config/config.ts";

function dataDirectory(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "wallet-config-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("first run creates a private key and subsequent runs reuse it", (t) => {
  const dir = dataDirectory(t);
  const config = loadConfig({}, dir);
  assert.match(config.apiKey, /^[a-f0-9]{64}$/);
  assert.deepEqual(loadConfig({}, dir), config);
  if (process.platform !== "win32") {
    assert.equal(statSync(join(dir, "api-key")).mode & 0o077, 0);
  }
});

test("an explicit key stays out of the filesystem and invalid settings fail closed", (t) => {
  const dir = dataDirectory(t);
  const key = "k".repeat(32);
  assert.equal(loadConfig({ WALLET_API_KEY: key }, dir).apiKey, key);
  assert.throws(() => loadConfig({ WALLET_API_KEY: "" }, dir), /API key/);
  assert.throws(() => loadConfig({ PORT: "65536" }, dir), /PORT/);
  assert.equal(existsSync(join(dir, "api-key")), false);
});
