import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import { resetDb, testPrisma } from "./helpers.ts";

const EMAIL = "seed-admin@example.com";
const PASSWORD = "seed-test-password";
const NIP = "6871964402";

function runSeed(): string {
  return execFileSync("node", ["scripts/seed.mjs"], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: {
      ...process.env,
      INITIAL_ADMIN_EMAIL: EMAIL,
      INITIAL_ADMIN_PASSWORD: PASSWORD,
      INITIAL_ADMIN_NAME: "Seed Admin",
    },
    encoding: "utf8",
  });
}

beforeEach(async () => {
  await resetDb();
});

after(async () => {
  await testPrisma.$disconnect();
});

test("seed creates the admin and the default organization in an empty database", async () => {
  const output = runSeed();

  const admin = await testPrisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  assert.equal(admin.role, "ADMIN");
  assert.equal(admin.name, "Seed Admin");
  assert.equal(await bcrypt.compare(PASSWORD, admin.passwordHash), true);
  const org = await testPrisma.organization.findUniqueOrThrow({ where: { nip: NIP } });
  assert.equal(org.billingMode, "UNLIMITED");
  assert.equal(org.isActive, true);
  assert.ok(!output.includes(EMAIL), "the e-mail address must not be logged");
});

test("a second run changes nothing on the existing admin and organization", async () => {
  runSeed();
  await testPrisma.user.update({
    where: { email: EMAIL },
    data: { passwordHash: "changed-hash", role: "USER", isActive: false, name: "Changed Name" },
  });
  await testPrisma.organization.update({ where: { nip: NIP }, data: { isActive: false, name: "Changed Org" } });
  const adminBefore = await testPrisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
  const orgBefore = await testPrisma.organization.findUniqueOrThrow({ where: { nip: NIP } });

  const output = runSeed();

  assert.deepEqual(await testPrisma.user.findUniqueOrThrow({ where: { email: EMAIL } }), adminBefore);
  assert.deepEqual(await testPrisma.organization.findUniqueOrThrow({ where: { nip: NIP } }), orgBefore);
  assert.match(output, /already exists, left unchanged/);
  assert.ok(!output.includes(EMAIL), "the e-mail address must not be logged");
});
