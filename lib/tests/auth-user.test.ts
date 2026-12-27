import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getAccessError } from "../auth-user.ts";

const INACTIVE = { status: 401, error: "Konto użytkownika jest nieaktywne lub nie istnieje." };
const BLOCKED = { status: 403, error: "Organizacja została zablokowana." };
const activeOrg = { isActive: true };
const blockedOrg = { isActive: false };

describe("getAccessError", () => {
  test("no user and inactive accounts get 401", () => {
    assert.deepEqual(getAccessError(null), INACTIVE);
    assert.deepEqual(getAccessError({ role: "USER", isActive: false, organization: activeOrg }), INACTIVE);
    assert.deepEqual(getAccessError({ role: "ADMIN", isActive: false, organization: null }), INACTIVE);
  });

  test("active accounts are allowed, with or without an organization", () => {
    assert.equal(getAccessError({ role: "USER", isActive: true, organization: activeOrg }), null);
    assert.equal(getAccessError({ role: "USER", isActive: true, organization: null }), null);
  });

  test("blocked organization stops USER and MANAGER with 403", () => {
    assert.deepEqual(getAccessError({ role: "USER", isActive: true, organization: blockedOrg }), BLOCKED);
    assert.deepEqual(getAccessError({ role: "MANAGER", isActive: true, organization: blockedOrg }), BLOCKED);
  });

  test("ADMIN is allowed even in a blocked organization", () => {
    assert.equal(getAccessError({ role: "ADMIN", isActive: true, organization: blockedOrg }), null);
  });
});
