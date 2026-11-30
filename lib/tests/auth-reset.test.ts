import assert from "node:assert";
import { describe, test } from "node:test";
import { SignJWT } from "jose";
import {
  createPasswordResetToken,
  decodePasswordResetUserId,
  deriveResetKey,
  verifyPasswordResetToken,
} from "../auth-reset.ts";

const TEST_SECRET = "test-jwt-secret-value-at-least-32-chars";

describe("auth-reset tokens", () => {
  test("creates and verifies a valid token for the matching user and passwordHash", async () => {
    const user = { id: "user-1", email: "user@example.com", passwordHash: "$2b$10$hashA" };
    const token = await createPasswordResetToken(user, TEST_SECRET);

    assert.strictEqual(decodePasswordResetUserId(token), "user-1");
    assert.strictEqual(await verifyPasswordResetToken(token, user, TEST_SECRET), true);
  });

  test("invalidates existing token once passwordHash changes (single-use)", async () => {
    const user = { id: "user-1", email: "user@example.com", passwordHash: "$2b$10$hashA" };
    const token = await createPasswordResetToken(user, TEST_SECRET);

    const updatedUser = { id: "user-1", passwordHash: "$2b$10$hashB" };
    assert.strictEqual(await verifyPasswordResetToken(token, updatedUser, TEST_SECRET), false);
  });

  test("rejects tokens signed for another user or wrong purpose", async () => {
    const user = { id: "user-1", email: "user@example.com", passwordHash: "$2b$10$hashA" };
    const token = await createPasswordResetToken(user, TEST_SECRET);

    assert.strictEqual(
      await verifyPasswordResetToken(token, { id: "user-2", passwordHash: "$2b$10$hashA" }, TEST_SECRET),
      false,
    );

    const wrongPurposeToken = await new SignJWT({
      sub: "user-1",
      email: "user@example.com",
      purpose: "session",
    })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("15m")
      .sign(deriveResetKey(user.passwordHash, TEST_SECRET));

    assert.strictEqual(decodePasswordResetUserId(wrongPurposeToken), null);
    assert.strictEqual(await verifyPasswordResetToken(wrongPurposeToken, user, TEST_SECRET), false);
  });

  test("decodePasswordResetUserId returns null for malformed token", () => {
    assert.strictEqual(decodePasswordResetUserId("not-a-jwt"), null);
  });
});
