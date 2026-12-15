import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

function isExistingFileError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "EEXIST";
}

export function loadOrCreateLocalKey(path: string): string {
  // Exclusive creation prevents a restart from overwriting the existing credential.
  try {
    writeFileSync(path, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (!isExistingFileError(error)) throw error;
  }
  return readFileSync(path, "utf8").trim();
}

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

export function createSecretVerifier(secret: string) {
  // Hash the expected secret once. Fixed-size digests let timingSafeEqual
  // compare credentials even when the supplied value has a different length.
  const expected = digest(secret);
  return (candidate: string) => timingSafeEqual(digest(candidate), expected);
}
