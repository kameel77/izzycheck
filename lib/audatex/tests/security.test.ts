import assert from "node:assert";
import { test, describe } from "node:test";
import { AudatexValuationAdapter } from "../valuation.ts";
import { AudatexHistoryAdapter } from "../history.ts";
import { NonRetryableError } from "../types.ts";
import { computeRequestHash } from "../hash.ts";

process.env.AUDATEX_MOCK_MODE = "true";
process.env.JWT_SECRET = "test-jwt-secret-key-123456789";

describe("Production Security & Resilience Tests", () => {
  test("NonRetryableError is immediately re-thrown without retrying", async () => {
    const valuationAdapter = new AudatexValuationAdapter();

    let callCount = 0;
    const originalFetch = global.fetch;
    global.fetch = (async () => {
      callCount++;
      return {
        ok: false,
        status: 401,
        text: async () => "<soapenv:Envelope><soapenv:Body><soapenv:Fault><faultstring>Access Denied XML Payload</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>",
      } as Response;
    }) as typeof fetch;

    try {
      await valuationAdapter.postSoapWithRetry("https://example.com/soap", "<xml/>", "SOAPAction");
      assert.fail("Should have thrown NonRetryableError");
    } catch (err: any) {
      assert.strictEqual(err instanceof NonRetryableError, true);
      assert.strictEqual(err.isNonRetryable, true);
      assert.strictEqual(callCount, 1, "401 Unauthorized must NOT be retried");

      assert.strictEqual(err.message.includes("<soapenv:Envelope>"), false, "Raw XML response body MUST NOT be exposed in error.message");
      assert.strictEqual(err.message.includes("Access Denied XML Payload"), false, "Internal XML faultstring MUST NOT be exposed in error.message");
      assert.strictEqual(err.message.includes("AUDATEX_VALUATION_ERROR"), true, "Error message must contain clean sanitized error code");
    } finally {
      global.fetch = originalFetch;
    }
  });

  test("Sanitizes Audatex CHE SOAP error messages", async () => {
    const historyAdapter = new AudatexHistoryAdapter();

    let callCount = 0;
    const originalFetch = global.fetch;
    global.fetch = (async () => {
      callCount++;
      return {
        ok: false,
        status: 500,
        text: async () => "<ns2:Fault><ns2:message>Secret Database Credentials Exception</ns2:message></ns2:Fault>",
      } as Response;
    }) as typeof fetch;

    try {
      await historyAdapter.postSoapWithRetry("https://example.com/che", "<xml/>");
      assert.fail("Should have thrown NonRetryableError");
    } catch (err: any) {
      assert.strictEqual(err instanceof NonRetryableError, true);
      assert.strictEqual(callCount, 1, "500 SOAP Fault must NOT be retried");
      assert.strictEqual(err.message.includes("Secret Database Credentials Exception"), false, "Internal XML must be masked");
      assert.strictEqual(err.message.includes("AUDATEX_CHE_ERROR"), true, "Error message must contain clean sanitized code");
    } finally {
      global.fetch = originalFetch;
    }
  });

  describe("502-504 stay retryable", () => {
    const soapFault = (text: string) =>
      `<soapenv:Envelope><soapenv:Body><soapenv:Fault><faultstring>${text}</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`;

    /** Stubs fetch with the given responses and records retry backoffs without waiting for them. */
    async function withFetch(
      responses: { status: number; body: string }[],
      fn: (state: { calls: number; backoffs: number[] }) => Promise<void>,
    ) {
      const originalFetch = global.fetch;
      const originalSetTimeout = global.setTimeout;
      const state = { calls: 0, backoffs: [] as number[] };
      global.fetch = (async () => {
        const r = responses[Math.min(state.calls, responses.length - 1)];
        state.calls++;
        return { ok: r.status === 200, status: r.status, text: async () => r.body } as Response;
      }) as typeof fetch;
      global.setTimeout = ((cb: any, ms?: number, ...args: any[]) => {
        // Only the backoff (attempt * 1000) is short-circuited; the abort timer keeps the adapter timeout.
        if (ms === 1000) {
          state.backoffs.push(ms);
          return originalSetTimeout(cb, 0, ...args);
        }
        return originalSetTimeout(cb, ms, ...args);
      }) as typeof setTimeout;
      try {
        await fn(state);
      } finally {
        global.fetch = originalFetch;
        global.setTimeout = originalSetTimeout;
      }
    }

    const adapters = [
      {
        name: "history",
        create: () => {
          const a = new AudatexHistoryAdapter();
          (a as any).maxRetries = 2;
          return () => a.postSoapWithRetry("https://example.com/che", "<xml/>");
        },
        message: "AUDATEX_CHE_ERROR: Błąd serwera historii szkód Audatex (HTTP 503).",
      },
      {
        name: "valuation",
        create: () => {
          const a = new AudatexValuationAdapter();
          (a as any).maxRetries = 2;
          return () => a.postSoapWithRetry("https://example.com/soap", "<xml/>", "SOAPAction");
        },
        message: "AUDATEX_VALUATION_ERROR: Serwis wycen Audatex jest chwilowo niedostępny (HTTP 503).",
      },
    ];

    for (const { name, create, message } of adapters) {
      test(`${name}: 503 twice gives a retryable error after one backoff`, async () => {
        await withFetch([{ status: 503, body: "<html>unavailable</html>" }], async (state) => {
          await assert.rejects(create(), (err: any) => {
            assert.ok(!(err instanceof NonRetryableError));
            assert.ok(!err.isNonRetryable);
            assert.strictEqual(err.message, message);
            return true;
          });
          assert.strictEqual(state.calls, 2);
          assert.deepStrictEqual(state.backoffs, [1000]);
        });
      });

      test(`${name}: 503 then 200 succeeds`, async () => {
        await withFetch([{ status: 503, body: "" }, { status: 200, body: "<ok/>" }], async (state) => {
          assert.strictEqual(await create()(), "<ok/>");
          assert.strictEqual(state.calls, 2);
        });
      });
    }

    for (const fault of ["Pojazd nie może być sklasyfikowany", "Brak dopasowania"]) {
      test(`valuation: 503 with permanent fault "${fault}" is not retried`, async () => {
        const [, valuation] = adapters;
        await withFetch([{ status: 503, body: soapFault(fault) }], async (state) => {
          await assert.rejects(valuation.create(), (err: any) => err instanceof NonRetryableError);
          assert.strictEqual(state.calls, 1);
        });
      });
    }
  });

  test("Computes canonical request hashes correctly regardless of object key order", () => {
    const payload1 = {
      vin: "WBA3N51030KS15173",
      firstRegistrationDate: "2021-04-15",
      mileage: 45200,
      valuationDate: "2026-08-05",
      modules: { includeValuation: true, includeClaimCheck: true },
    };

    const payloadUnsortedKeys = {
      vin: "wba-3n51030ks15173",
      firstRegistrationDate: "2021-04-15",
      mileage: 45200,
      valuationDate: "2026-08-05",
      modules: { includeClaimCheck: true, includeValuation: true }, // Reversed key order!
    };

    const payloadDifferentModule = {
      vin: "WBA3N51030KS15173",
      firstRegistrationDate: "2021-04-15",
      mileage: 45200,
      valuationDate: "2026-08-05",
      modules: { includeValuation: true, includeClaimCheck: true, includeClaimDetails: true },
    };

    const hash1 = computeRequestHash(payload1);
    const hashUnsorted = computeRequestHash(payloadUnsortedKeys);
    const hashDiff = computeRequestHash(payloadDifferentModule);

    assert.strictEqual(hash1, hashUnsorted, "Canonical hashing MUST produce identical hashes for semantically identical payloads regardless of key ordering");
    assert.notStrictEqual(hash1, hashDiff, "Different module selections MUST yield different hashes");
  });

  test("Negative claim check returns hasHistory: false for WVW vin", async () => {
    const historyAdapter = new AudatexHistoryAdapter();
    const res = await historyAdapter.checkClaimHistory({ vin: "WVWZZZ3CZWE123456" });

    assert.strictEqual(res.hasHistory, false);
    assert.strictEqual(res.photosStatus, "NO_PHOTOS");
  });
});
