export function requiredFields(properties: Record<string, object>) {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

export function isEmptyObject(body: unknown) {
  return (
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.keys(body).length === 0
  );
}

function parseField(key: string, value: unknown, context?: { source?: string }) {
  if (key === "__proto__" || key === "constructor") {
    throw new SyntaxError("Unsupported JSON property");
  }

  // Check the token before validation sees a rounded value such as 1.0000000000000001 → 1.
  if (typeof value === "number" && !/^\d+$/.test(context?.source ?? "")) {
    throw new SyntaxError("Expected an unsigned integer token");
  }
  return value;
}

export function parseIntegerJson(raw: string): unknown {
  return JSON.parse(raw, parseField);
}
