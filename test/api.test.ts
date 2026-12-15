import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test, type TestContext } from "node:test";
import { buildApp } from "../src/http/api.ts";

async function setup(t: TestContext) {
  const apiKey = randomUUID();
  const app = await buildApp({ apiKey, database: ":memory:" });
  t.after(() => app.close());
  const headers = { authorization: `Bearer ${apiKey}` };
  const post = (url: string, payload: object, key?: string) =>
    app.inject({
      method: "POST",
      url,
      payload,
      headers: key === undefined ? headers : { ...headers, "idempotency-key": key },
    });
  const create = async () => {
    const response = await app.inject({ method: "POST", url: "/accounts", headers });
    assert.equal(response.statusCode, 201);
    const { id, balancePaise } = response.json<{ id: string; balancePaise: number }>();
    assert.equal(balancePaise, 0);
    return id;
  };
  const balance = async (id: string) => {
    const response = await app.inject({ method: "GET", url: `/accounts/${id}/balance`, headers });
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    return response.json().balancePaise;
  };
  return { app, headers, post, create, balance };
}

test("HTTP transfer returns and persists both balances and is safe to retry", async (t) => {
  const { post, create, balance } = await setup(t);
  const fromAccountId = await create();
  const toAccountId = await create();
  const deposit = await post(`/accounts/${fromAccountId}/deposits`, { amountPaise: 500 });
  assert.equal(deposit.statusCode, 200);
  const body = { fromAccountId, toAccountId, amountPaise: 125 };
  const transfer = await post("/transfers", body, "pay-1");
  assert.equal(transfer.statusCode, 200);
  assert.deepEqual(transfer.json(), {
    from: { id: fromAccountId, balancePaise: 375 },
    to: { id: toAccountId, balancePaise: 125 },
  });
  const retry = await post("/transfers", body, "pay-1");
  assert.deepEqual(retry.json(), transfer.json());
  const conflict = await post("/transfers", { ...body, amountPaise: 1 }, "pay-1");
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.json().error, "IDEMPOTENCY_CONFLICT");
  assert.equal(await balance(fromAccountId), 375);
  assert.equal(await balance(toAccountId), 125);
});

test("HTTP refuses an overdraft without moving money", async (t) => {
  const { post, create, balance } = await setup(t);
  const fromAccountId = await create();
  const toAccountId = await create();
  await post(`/accounts/${fromAccountId}/deposits`, { amountPaise: 100 });
  const result = await post("/transfers", { fromAccountId, toAccountId, amountPaise: 101 });
  assert.equal(result.statusCode, 409);
  assert.deepEqual(result.json(), { error: "INSUFFICIENT_FUNDS" });
  assert.equal(await balance(fromAccountId), 100);
  assert.equal(await balance(toAccountId), 0);
});

test("unknown accounts, self-transfers and invalid keys have distinct outcomes", async (t) => {
  const { post, create } = await setup(t);
  const id = await create();
  const unknown = await post(`/accounts/${randomUUID()}/deposits`, { amountPaise: 1 });
  assert.equal(unknown.statusCode, 404);
  const self = await post("/transfers", { fromAccountId: id, toAccountId: id, amountPaise: 1 });
  assert.equal(self.statusCode, 400);
  assert.equal(self.json().error, "SAME_ACCOUNT");
  assert.equal((await post("/accounts", {}, "bad key")).statusCode, 400);
  assert.equal((await post("/accounts", { balancePaise: 1 })).statusCode, 400);
  const account = await post("/accounts", {}, "retry");
  assert.equal(account.statusCode, 201);
  assert.deepEqual((await post("/accounts", {}, "retry")).json(), account.json());
});

test("malformed, excessive and ambiguous inputs never change the balance", async (t) => {
  const { app, headers, post, create, balance } = await setup(t);
  const id = await create();
  const url = `/accounts/${id}/deposits`;
  for (const amountPaise of [0, -1, 1.5, "1", true, null, [5], Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal((await post(url, { amountPaise })).statusCode, 400);
  }
  assert.equal((await post(url, { amountPaise: 1, extra: 1 })).statusCode, 400);
  const raw = (payload: string, contentType = "application/json") =>
    app.inject({
      method: "POST",
      url,
      headers: { ...headers, "content-type": contentType },
      payload,
    });
  for (const payload of [
    '{"amountPaise":1.0000000000000001}',
    '{"amountPaise":1e2}',
    "{",
    '{"__proto__":{},"amountPaise":1}',
  ]) {
    assert.equal((await raw(payload)).statusCode, 400);
  }
  assert.equal((await raw("x".repeat(4097))).statusCode, 413);
  assert.equal((await raw("1", "text/plain")).statusCode, 415);
  assert.equal(await balance(id), 0);
});

test("missing and incorrect bearer credentials are rejected and rate limited", async (t) => {
  const { app } = await setup(t);
  const request = { method: "POST", url: "/accounts" } as const;
  assert.equal((await app.inject(request)).statusCode, 401);
  for (let n = 1; n < 120; n++) {
    const response = await app.inject({ ...request, headers: { authorization: "Bearer wrong" } });
    assert.equal(response.statusCode, 401);
  }
  const limited = await app.inject(request);
  assert.equal(limited.statusCode, 429);
  assert.ok(limited.headers["retry-after"]);
});
