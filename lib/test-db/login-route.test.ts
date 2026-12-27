import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import bcrypt from "bcryptjs";
import { POST } from "../../app/api/auth/login/route.ts";
import { prisma } from "../db.ts";
import { createOrg, resetDb, testPrisma } from "./helpers.ts";

process.env.JWT_SECRET = "login-route-test-secret";
delete process.env.INITIAL_ADMIN_EMAIL;
delete process.env.INITIAL_ADMIN_PASSWORD;

const PASSWORD = "correct-password";
const WRONG = { error: "Nieprawidłowy e-mail lub hasło." };

before(async () => {
  await resetDb();
});

after(async () => {
  await testPrisma.$disconnect();
  await prisma.$disconnect();
});

// The rate limiter is in memory, so every test uses its own e-mail addresses.
async function addUser(email: string, data: { isActive?: boolean; organizationId?: string } = {}) {
  await testPrisma.user.create({
    data: { email, name: "Login Test", passwordHash: await bcrypt.hash(PASSWORD, 10), ...data },
  });
}

function login(email: string, password: string, forwardedFor = "10.0.0.1") {
  return POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": forwardedFor },
      body: JSON.stringify({ email, password }),
    }),
  );
}

async function answer(res: Response) {
  return { status: res.status, body: await res.json() };
}

test("the account limit blocks attempt 21 even when the client IP rotates", async () => {
  await addUser("rotating@example.com");
  for (let i = 1; i <= 20; i++) {
    const res = await login("rotating@example.com", "bad-password", `10.0.1.${i}`);
    assert.equal(res.status, 401, `attempt ${i}`);
  }
  const res = await login("rotating@example.com", PASSWORD, "10.0.1.21");
  assert.equal(res.status, 429);
  assert.match((await res.json()).error, /^Zbyt wiele prób logowania\. Spróbuj ponownie za \d+ sekund\.$/);
});

test("a correct password clears the account limit", async () => {
  await addUser("clears@example.com");
  for (let i = 1; i <= 19; i++) await login("clears@example.com", "bad-password", `10.0.3.${i}`);
  assert.equal((await login("clears@example.com", PASSWORD, "10.0.3.20")).status, 200);
  assert.equal((await login("clears@example.com", "bad-password", "10.0.3.21")).status, 401);
  assert.equal((await login("clears@example.com", PASSWORD, "10.0.3.22")).status, 200);
});

test("forged leading x-forwarded-for entries do not bypass the per-IP limit", async () => {
  for (let i = 1; i <= 5; i++) {
    const res = await login("forged@example.com", "bad-password", `203.0.113.${i}, 10.0.2.1`);
    assert.equal(res.status, 401, `attempt ${i}`);
  }
  const res = await login("forged@example.com", "bad-password", "203.0.113.6, 10.0.2.1");
  assert.equal(res.status, 429);
});

test("a disabled account and a blocked organization are disclosed only with the correct password", async () => {
  const org = await createOrg();
  await testPrisma.organization.update({ where: { id: org.id }, data: { isActive: false } });
  await addUser("disabled@example.com", { isActive: false });
  await addUser("blocked-org@example.com", { organizationId: org.id });

  const unknown = await answer(await login("nobody@example.com", "bad-password"));
  assert.deepEqual(unknown, { status: 401, body: WRONG });
  assert.deepEqual(await answer(await login("disabled@example.com", "bad-password")), unknown);
  assert.deepEqual(await answer(await login("blocked-org@example.com", "bad-password")), unknown);

  const disabled = await login("disabled@example.com", PASSWORD);
  assert.equal(disabled.status, 403);
  assert.match((await disabled.json()).error, /zdeaktywowane/);
  const blocked = await login("blocked-org@example.com", PASSWORD);
  assert.equal(blocked.status, 403);
  assert.match((await blocked.json()).error, /organizacja została zablokowana/);
  assert.equal(blocked.headers.get("set-cookie"), null);
});

test("a valid login returns 200 and sets the session cookie", async () => {
  await addUser("valid@example.com");
  const res = await login("valid@example.com", PASSWORD);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") ?? "", /izzycheck_session=/);
});
