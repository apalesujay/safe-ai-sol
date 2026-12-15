import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { buildApp } from "../src/app.ts";
import { testDatabase } from "./support/database.ts";

let client: Awaited<ReturnType<typeof setup>>;

beforeEach(async () => {
  client = await setup();
});

afterEach(async () => {
  await client.app.close();
  client.file.remove();
});

async function setup() {
  const apiKey = randomUUID();
  const file = testDatabase();
  const app = await buildApp({ apiKey, database: file.path });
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
    expect(response.statusCode).toBe(201);
    const { id, balancePaise } = response.json<{ id: string; balancePaise: number }>();
    expect(balancePaise).toBe(0);
    return id;
  };
  const balance = async (id: string) => {
    const response = await app.inject({ method: "GET", url: `/accounts/${id}/balance`, headers });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    return response.json().balancePaise;
  };
  return { app, file, headers, post, create, balance };
}

test("HTTP transfer returns and persists both balances and is safe to retry", async () => {
  const { post, create, balance } = client;
  const fromAccountId = await create();
  const toAccountId = await create();
  const deposit = await post(`/accounts/${fromAccountId}/deposits`, { amountPaise: 500 });
  expect(deposit.statusCode).toBe(200);
  const body = { fromAccountId, toAccountId, amountPaise: 125 };
  const transfer = await post("/transfers", body, "pay-1");
  expect(transfer.statusCode).toBe(200);
  expect(transfer.json()).toEqual({
    from: { id: fromAccountId, balancePaise: 375 },
    to: { id: toAccountId, balancePaise: 125 },
  });
  const retry = await post("/transfers", body, "pay-1");
  expect(retry.json()).toEqual(transfer.json());
  const conflict = await post("/transfers", { ...body, amountPaise: 1 }, "pay-1");
  expect(conflict.statusCode).toBe(409);
  expect(conflict.json().error).toBe("IDEMPOTENCY_CONFLICT");
  expect(await balance(fromAccountId)).toBe(375);
  expect(await balance(toAccountId)).toBe(125);
});

test("HTTP refuses an overdraft without moving money", async () => {
  const { post, create, balance } = client;
  const fromAccountId = await create();
  const toAccountId = await create();
  await post(`/accounts/${fromAccountId}/deposits`, { amountPaise: 100 });
  const result = await post("/transfers", { fromAccountId, toAccountId, amountPaise: 101 });
  expect(result.statusCode).toBe(409);
  expect(result.json()).toEqual({ error: "INSUFFICIENT_FUNDS" });
  expect(await balance(fromAccountId)).toBe(100);
  expect(await balance(toAccountId)).toBe(0);
});

test("a missing account and a self-transfer return distinct errors", async () => {
  const { post, create } = client;
  const id = await create();
  const unknown = await post(`/accounts/${randomUUID()}/deposits`, { amountPaise: 1 });
  expect(unknown.statusCode).toBe(404);
  expect(unknown.json().error).toBe("ACCOUNT_NOT_FOUND");
  const self = await post("/transfers", { fromAccountId: id, toAccountId: id, amountPaise: 1 });
  expect(self.statusCode).toBe(400);
  expect(self.json().error).toBe("SAME_ACCOUNT");
});

test("account creation accepts only an empty body or an empty object", async () => {
  const { post, create } = client;
  await create();
  expect((await post("/accounts", {})).statusCode).toBe(201);
  expect((await post("/accounts", [])).statusCode).toBe(400);
  expect((await post("/accounts", { balancePaise: 1 })).statusCode).toBe(400);
});

test("account creation validates the retry key and returns the original account", async () => {
  const { post } = client;
  expect((await post("/accounts", {}, "bad key")).statusCode).toBe(400);
  expect((await post("/accounts", {}, "k".repeat(129))).statusCode).toBe(400);
  const account = await post("/accounts", {}, "retry");
  expect(account.statusCode).toBe(201);
  expect((await post("/accounts", {}, "retry")).json()).toEqual(account.json());
});

test("malformed, excessive and ambiguous inputs never change the balance", async () => {
  const { app, headers, post, create, balance } = client;
  const id = await create();
  const url = `/accounts/${id}/deposits`;
  for (const amountPaise of [0, -1, 1.5, "1", true, null, [5], Number.MAX_SAFE_INTEGER + 1]) {
    expect((await post(url, { amountPaise })).statusCode).toBe(400);
  }
  expect((await post(url, { amountPaise: 1, extra: 1 })).statusCode).toBe(400);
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
    expect((await raw(payload)).statusCode).toBe(400);
  }
  expect((await raw("x".repeat(4097))).statusCode).toBe(413);
  expect((await raw("1", "text/plain")).statusCode).toBe(415);
  expect(await balance(id)).toBe(0);
});

test("authentication runs before body parsing and rejects untrusted clients", async () => {
  const { app } = client;
  const response = await app.inject({
    method: "POST",
    url: "/transfers",
    headers: { "content-type": "application/json" },
    payload: "{",
  });
  expect(response.statusCode).toBe(401);
  expect(response.headers["www-authenticate"]).toBe("Bearer");
  expect(response.headers["cache-control"]).toBe("no-store");
});

test("missing and incorrect bearer credentials are rejected and rate limited", async () => {
  const { app } = client;
  const request = { method: "POST", url: "/accounts" } as const;
  expect((await app.inject(request)).statusCode).toBe(401);
  for (let n = 1; n < 120; n++) {
    const response = await app.inject({ ...request, headers: { authorization: "Bearer wrong" } });
    expect(response.statusCode).toBe(401);
  }
  const limited = await app.inject(request);
  expect(limited.statusCode).toBe(429);
  expect(limited.headers["retry-after"]).toBeTruthy();
});

test("simultaneous retries on one Prisma client credit a deposit only once", async () => {
  const { post, create, balance } = client;
  const id = await create();
  const amountPaise = 4_294_967_297;
  const replies = await Promise.all(
    Array.from({ length: 8 }, () =>
      post(`/accounts/${id}/deposits`, { amountPaise }, "same-deposit"),
    ),
  );
  for (const reply of replies) {
    expect(reply.statusCode).toBe(200);
    expect(reply.json()).toEqual({ id, balancePaise: amountPaise });
  }
  expect(await balance(id)).toBe(amountPaise);
});
