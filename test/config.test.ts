import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { loadConfig } from "../src/config/config.ts";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "wallet-config-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

test("first run creates a private key and subsequent runs reuse it", () => {
  const config = loadConfig({}, dir);
  expect(config.apiKey).toMatch(/^[a-f0-9]{64}$/);
  expect(loadConfig({}, dir)).toEqual(config);
  if (process.platform !== "win32") {
    expect(statSync(join(dir, "api-key")).mode & 0o077).toBe(0);
  }
});

test("an explicit key stays out of the filesystem and invalid settings fail closed", () => {
  const key = "k".repeat(32);
  expect(loadConfig({ WALLET_API_KEY: key }, dir).apiKey).toBe(key);
  expect(() => loadConfig({ WALLET_API_KEY: "" }, dir)).toThrow(/API key/);
  expect(() => loadConfig({ PORT: "65536" }, dir)).toThrow(/PORT/);
  expect(existsSync(join(dir, "api-key"))).toBe(false);
});
