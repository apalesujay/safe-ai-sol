import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config/config.ts";

const { apiKey, port } = loadConfig(process.env);
const base = `http://127.0.0.1:${port}`;

async function request(path: string, status: number, body?: object, key = randomUUID()) {
  const response = await fetch(base + path, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      ...(body && { "Content-Type": "application/json", "Idempotency-Key": key }),
    },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  const result = await response.json();
  console.log(response.status, path, result);
  assert.equal(response.status, status);
  return result;
}

const sender = await request("/accounts", 201, {});
const recipient = await request("/accounts", 201, {});
await request(`/accounts/${sender.id}/deposits`, 200, { amountPaise: 500 });

const transfer = { fromAccountId: sender.id, toAccountId: recipient.id, amountPaise: 125 };
const key = randomUUID();
const receipt = await request("/transfers", 200, transfer, key);
assert.deepEqual(await request("/transfers", 200, transfer, key), receipt);

const refused = await request("/transfers", 409, { ...transfer, amountPaise: 376 });
assert.equal(refused.error, "INSUFFICIENT_FUNDS");
assert.equal((await request(`/accounts/${sender.id}/balance`, 200)).balancePaise, 375);
assert.equal((await request(`/accounts/${recipient.id}/balance`, 200)).balancePaise, 125);
console.log("Verified: 375 + 125 = 500 paise after a retry and a refused transfer.");
