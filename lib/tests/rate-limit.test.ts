import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getClientIp, isRateLimited } from "../rate-limit.ts";

describe("getClientIp", () => {
  test("takes the last x-forwarded-for entry, not the client-supplied ones", () => {
    const headers = new Headers({ "x-forwarded-for": "1.1.1.1, 2.2.2.2 , 3.3.3.3" });
    assert.equal(getClientIp(headers), "3.3.3.3");
  });

  test("ignores empty entries", () => {
    assert.equal(getClientIp(new Headers({ "x-forwarded-for": "2.2.2.2, , " })), "2.2.2.2");
  });

  test("falls back to x-real-ip, then to localhost", () => {
    assert.equal(getClientIp(new Headers({ "x-real-ip": "4.4.4.4" })), "4.4.4.4");
    assert.equal(getClientIp(new Headers({ "x-forwarded-for": " , ", "x-real-ip": "4.4.4.4" })), "4.4.4.4");
    assert.equal(getClientIp(new Headers()), "127.0.0.1");
  });
});

describe("isRateLimited", () => {
  test("allows the maximum number of attempts, then limits that key only", () => {
    for (let i = 0; i < 20; i++) {
      assert.equal(isRateLimited("test_account", "a@example.com", 20, 60_000).limited, false);
    }
    const blocked = isRateLimited("test_account", "a@example.com", 20, 60_000);
    assert.equal(blocked.limited, true);
    assert.ok(blocked.resetMs > 0 && blocked.resetMs <= 60_000);
    assert.equal(isRateLimited("test_account", "b@example.com", 20, 60_000).limited, false);
  });
});
