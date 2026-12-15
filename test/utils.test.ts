import { expect, test } from "@jest/globals";
import { createSecretVerifier } from "../src/utils/credentials.ts";
import { isEmptyObject, parseIntegerJson, requiredFields } from "../src/utils/json.ts";

test("a verifier handles exact matches, mismatches and missing credentials", () => {
  const verify = createSecretVerifier("example");
  expect(verify("example")).toBe(true);
  expect(verify("Example")).toBe(false);
  expect(verify("")).toBe(false);
});

test("only an empty JSON object counts as an empty object", () => {
  expect(isEmptyObject({})).toBe(true);
  for (const value of [null, undefined, [], "", 0, { amount: 0 }]) {
    expect(isEmptyObject(value)).toBe(false);
  }
});

test("object schemas require every declared field and reject extra fields", () => {
  const properties = { id: { type: "string" }, amount: { type: "integer" } };
  expect(requiredFields(properties)).toEqual({
    type: "object",
    properties,
    required: ["id", "amount"],
    additionalProperties: false,
  });
});

test("integer JSON checks numeric tokens without changing strings", () => {
  expect(parseIntegerJson('{"amount":50,"label":"1e2"}')).toEqual({ amount: 50, label: "1e2" });
  for (const token of ["-1", "1e2", "1.0000000000000001"]) {
    expect(() => parseIntegerJson(`{"amount":${token}}`)).toThrow(SyntaxError);
  }
});

test("reserved JSON keys are rejected at any depth", () => {
  for (const key of ["constructor", "__proto__"]) {
    expect(() => parseIntegerJson(`{"nested":{"${key}":{}}}`)).toThrow(SyntaxError);
  }
});
