import assert from "node:assert";
import { describe, test } from "node:test";
import {
  buildPasswordResetByAdminEmail,
  buildPasswordResetLinkEmail,
  buildUserInviteEmail,
  escapeHtml,
  getAppUrl,
  getMailConfig,
  isMailConfigured,
  sendMail,
} from "../mailer.ts";

const VALID_ENV = {
  SMTP_HOST: "smtp.example.com",
  SMTP_PORT: "465",
  SMTP_USER: "mailer@example.com",
  SMTP_PASSWORD: "secret",
  SMTP_SECURE: "true",
  EMAIL_FROM: "IzzyCheck <no-reply@example.com>",
};

describe("getMailConfig & isMailConfigured", () => {
  test("returns null when required env vars are missing", () => {
    assert.strictEqual(getMailConfig({}), null);
    assert.strictEqual(getMailConfig({ SMTP_HOST: "smtp.example.com" }), null);
    assert.strictEqual(isMailConfigured({}), false);
  });

  test("returns null when SMTP_PORT is invalid", () => {
    assert.strictEqual(getMailConfig({ ...VALID_ENV, SMTP_PORT: "abc" }), null);
    assert.strictEqual(getMailConfig({ ...VALID_ENV, SMTP_PORT: "0" }), null);
    assert.strictEqual(getMailConfig({ ...VALID_ENV, SMTP_PORT: "70000" }), null);
  });

  test("parses valid config with defaults", () => {
    const cfg = getMailConfig({
      SMTP_HOST: " smtp.example.com ",
      SMTP_USER: "user",
      SMTP_PASSWORD: "pw",
      EMAIL_FROM: "no-reply@example.com",
    });
    assert.deepStrictEqual(cfg, {
      host: "smtp.example.com",
      port: 587,
      secure: false,
      user: "user",
      password: "pw",
      from: "no-reply@example.com",
    });
    assert.strictEqual(isMailConfigured(VALID_ENV), true);
  });

  test("parses custom port and secure flag", () => {
    const cfg = getMailConfig(VALID_ENV);
    assert.deepStrictEqual(cfg, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      user: "mailer@example.com",
      password: "secret",
      from: "IzzyCheck <no-reply@example.com>",
    });
  });
});

describe("getAppUrl & escapeHtml", () => {
  test("resolves APP_URL > NEXTAUTH_URL > localhost and trims trailing slashes", () => {
    assert.strictEqual(getAppUrl({ APP_URL: "https://new.izzycheck.pl///" }), "https://new.izzycheck.pl");
    assert.strictEqual(getAppUrl({ NEXTAUTH_URL: "https://alt.izzycheck.pl/" }), "https://alt.izzycheck.pl");
    assert.strictEqual(getAppUrl({}), "http://localhost:3000");
  });

  test("escapes HTML special characters", () => {
    assert.strictEqual(
      escapeHtml(`<script>"alert('x')" &</script>`),
      "&lt;script&gt;&quot;alert(&#39;x&#39;)&quot; &amp;&lt;/script&gt;",
    );
  });
});

describe("email builders", () => {
  test("buildUserInviteEmail escapes HTML and includes login URL and temporary password", () => {
    const msg = buildUserInviteEmail({
      to: "user@example.com",
      name: `Jan <Admin>`,
      temporaryPassword: `Abc&123<"'>`,
      appUrl: "https://new.izzycheck.pl/",
    });
    assert.strictEqual(msg.to, "user@example.com");
    assert.strictEqual(msg.subject, "Zaproszenie do systemu IzzyCheck");
    assert.match(msg.text, /https:\/\/new\.izzycheck\.pl\/login/);
    assert.match(msg.text, /Abc&123<"'>/);
    assert.ok(msg.html?.includes("Jan &lt;Admin&gt;"));
    assert.ok(msg.html?.includes("Abc&amp;123&lt;&quot;&#39;&gt;"));
  });

  test("buildPasswordResetByAdminEmail includes new password and login link", () => {
    const msg = buildPasswordResetByAdminEmail({
      to: "user@example.com",
      name: "Anna",
      newPassword: "NewSecretPassword123",
      appUrl: "https://new.izzycheck.pl",
    });
    assert.strictEqual(msg.subject, "Hasło do konta IzzyCheck zostało zmienione");
    assert.match(msg.text, /NewSecretPassword123/);
    assert.match(msg.text, /https:\/\/new\.izzycheck\.pl\/login/);
    assert.ok(msg.html?.includes("Cześć Anna,"));
  });

  test("buildPasswordResetLinkEmail includes reset URL and escapes HTML", () => {
    const msg = buildPasswordResetLinkEmail({
      to: "user@example.com",
      name: null,
      resetUrl: "https://new.izzycheck.pl/reset-password?token=a&b=1",
    });
    assert.strictEqual(msg.subject, "Reset hasła w IzzyCheck");
    assert.match(msg.text, /Cześć,/);
    assert.match(msg.text, /reset-password\?token=a&b=1/);
    assert.ok(msg.html?.includes("https://new.izzycheck.pl/reset-password?token=a&amp;b=1"));
  });
});

describe("sendMail", () => {
  test("returns skipped when SMTP is not configured", async () => {
    let called = false;
    const res = await sendMail(
      { to: "a@b.pl", subject: "Test", text: "Hi" },
      {
        env: {},
        transport: {
          sendMail: async () => {
            called = true;
            return { messageId: "1" };
          },
        },
      },
    );
    assert.deepStrictEqual(res, { status: "skipped", reason: "not_configured" });
    assert.strictEqual(called, false);
  });

  test("returns sent with messageId on transport success", async () => {
    const sentMessages: unknown[] = [];
    const res = await sendMail(
      { to: "a@b.pl", subject: "Test", text: "Hi", html: "<p>Hi</p>" },
      {
        env: VALID_ENV,
        transport: {
          sendMail: async (msg) => {
            sentMessages.push(msg);
            return { messageId: "msg-42" };
          },
        },
      },
    );
    assert.deepStrictEqual(res, { status: "sent", messageId: "msg-42" });
    assert.strictEqual(sentMessages.length, 1);
  });

  test("catches transport errors and returns failed without throwing", async () => {
    const res = await sendMail(
      { to: "a@b.pl", subject: "Test", text: "Hi" },
      {
        env: VALID_ENV,
        transport: {
          sendMail: async () => {
            throw new Error("ECONNREFUSED");
          },
        },
      },
    );
    assert.deepStrictEqual(res, { status: "failed", error: "ECONNREFUSED" });
  });
});
