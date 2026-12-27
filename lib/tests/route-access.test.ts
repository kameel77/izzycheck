import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { register } from "tsx/cjs/api";

// The routes import through the "@/" alias, which the plain test loader does not resolve.
register();

// Every route below must decide on the current DB state, not on the session token.
const ROUTES: [string, string][] = [
  ["credit-packages", "GET"],
  ["credits/balance", "GET"],
  ["credits/ledger", "GET"],
  ["orders", "GET"],
  ["orders", "POST"],
  ["orders/[id]", "GET"],
  ["organization/team", "GET"],
  ["organization/team", "POST"],
  ["organization/team/[id]", "PATCH"],
  ["reports", "POST"],
  ["reports/history", "GET"],
  ["reports/[id]", "GET"],
  ["reports/[id]/pdf", "GET"],
  ["reports/[id]/freeze", "POST"],
  ["reports/[id]/modules/[moduleId]", "POST"],
  ["reports/[id]/modules/[moduleId]/skip", "POST"],
];

async function call(path: string, method: string): Promise<Response> {
  const route = await import(`../../app/api/${path}/route.ts`);
  const request = new Request(`http://localhost/api/${path}`, { method, ...(method === "GET" ? {} : { body: "{}" }) });
  return route[method](request, { params: Promise.resolve({ id: "x", moduleId: "VALUATION" }) });
}

const session = (role: "ADMIN" | "MANAGER") => ({ userId: "u1", email: "u1@example.com", name: "Test", role });

afterEach(() => {
  globalThis.__mockCurrentUser = undefined;
  globalThis.__mockFreshUser = undefined;
});

describe("routes use the current account state", () => {
  for (const [path, method] of ROUTES) {
    test(`${method} ${path}: disabled account 401, blocked organization 403`, async () => {
      globalThis.__mockCurrentUser = session("MANAGER");

      globalThis.__mockFreshUser = { isActive: false };
      const disabled = await call(path, method);
      assert.equal(disabled.status, 401);
      assert.match((await disabled.json()).error, /nieaktywne/);

      globalThis.__mockFreshUser = { organization: { isActive: false } };
      const blocked = await call(path, method);
      assert.equal(blocked.status, 403);
      assert.equal((await blocked.json()).error, "Organizacja została zablokowana.");
    });
  }

  test("GET audit: a demoted or disabled admin gets 403", async () => {
    globalThis.__mockCurrentUser = session("ADMIN");
    for (const fresh of [{ role: "MANAGER" as const }, { isActive: false }]) {
      globalThis.__mockFreshUser = fresh;
      assert.equal((await call("audit", "GET")).status, 403);
    }
  });
});
