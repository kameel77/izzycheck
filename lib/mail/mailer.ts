import nodemailer, { type Transporter } from "nodemailer";

export type MailConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
};

export type SendMailOptions = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export type MailTransport = {
  sendMail: (message: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html?: string;
  }) => Promise<{ messageId?: string }>;
};

export type SendMailResult =
  | { status: "sent"; messageId?: string }
  | { status: "skipped"; reason: "not_configured" }
  | { status: "failed"; error: string };

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

/**
 * Reads SMTP configuration from env. Returns null if any required field is missing/blank
 * or if SMTP_PORT is invalid.
 */
export function getMailConfig(env: Record<string, string | undefined> = process.env): MailConfig | null {
  const read = (name: string) => (env[name] ?? "").trim();
  const host = read("SMTP_HOST");
  const user = read("SMTP_USER");
  const password = read("SMTP_PASSWORD");
  const from = read("EMAIL_FROM");

  if (!host || !user || !password || !from) {
    return null;
  }

  const rawPort = read("SMTP_PORT");
  let port = 587;
  if (rawPort) {
    if (!/^\d+$/.test(rawPort)) return null;
    port = Number(rawPort);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
      return null;
    }
  }

  const rawSecure = read("SMTP_SECURE").toLowerCase();
  const secure = rawSecure === "true" || rawSecure === "1";

  return { host, port, secure, user, password, from };
}

export function isMailConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return getMailConfig(env) !== null;
}

export function getAppUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = (env.APP_URL ?? "").trim() || (env.NEXTAUTH_URL ?? "").trim() || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

let cachedTransporterKey: string | null = null;
let cachedTransporter: Transporter | null = null;

function getOrCreateTransporter(config: MailConfig): Transporter {
  const key = JSON.stringify([config.host, config.port, config.secure, config.user, config.password]);
  if (cachedTransporter && cachedTransporterKey === key) {
    return cachedTransporter;
  }

  cachedTransporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.password,
    },
  });
  cachedTransporterKey = key;
  return cachedTransporter;
}

export async function sendMail(
  options: SendMailOptions,
  deps: {
    env?: Record<string, string | undefined>;
    transport?: MailTransport;
  } = {},
): Promise<SendMailResult> {
  const env = deps.env ?? process.env;
  const config = getMailConfig(env);

  if (!config) {
    console.warn("[mail] SMTP credentials missing – skipping email to", options.to);
    return { status: "skipped", reason: "not_configured" };
  }

  const transport: MailTransport = deps.transport ?? getOrCreateTransporter(config);

  try {
    const info = await transport.sendMail({
      from: config.from,
      to: options.to,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
    console.info(
      `[mail] Sent message "${options.subject}" to ${options.to} (id: ${info.messageId ?? "n/a"})`,
    );
    return { status: "sent", messageId: info.messageId };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[mail] Failed to send message", {
      to: options.to,
      subject: options.subject,
      error: message,
    });
    return { status: "failed", error: message };
  }
}

export function buildUserInviteEmail(options: {
  to: string;
  name?: string | null;
  temporaryPassword: string;
  appUrl?: string;
}): SendMailOptions {
  const baseUrl = (options.appUrl ?? getAppUrl()).replace(/\/+$/, "");
  const loginUrl = `${baseUrl}/login`;
  const greeting = options.name?.trim() ? `Cześć ${options.name.trim()},` : "Cześć,";
  const safeGreeting = escapeHtml(greeting);
  const safeEmail = escapeHtml(options.to);
  const safePassword = escapeHtml(options.temporaryPassword);
  const safeLoginUrl = escapeHtml(loginUrl);

  const subject = "Zaproszenie do systemu IzzyCheck";
  const text = [
    greeting,
    "",
    "Administrator utworzył dla Ciebie konto w systemie IzzyCheck.",
    `Login (e-mail): ${options.to}`,
    `Hasło startowe: ${options.temporaryPassword}`,
    "",
    `Zaloguj się pod adresem: ${loginUrl}`,
    "",
    "Po pierwszym logowaniu zalecamy zmianę hasła (lub użycie opcji „Nie pamiętasz hasła?” na stronie logowania).",
  ].join("\n");

  const html = `<p>${safeGreeting}</p>
<p>Administrator utworzył dla Ciebie konto w systemie <strong>IzzyCheck</strong>.</p>
<p><strong>Login (e-mail):</strong> ${safeEmail}<br/>
<strong>Hasło startowe:</strong> <code>${safePassword}</code></p>
<p>Zaloguj się pod adresem: <a href="${safeLoginUrl}">${safeLoginUrl}</a></p>
<p>Po pierwszym logowaniu zalecamy zmianę hasła (lub użycie opcji „Nie pamiętasz hasła?” na stronie logowania).</p>`;

  return { to: options.to, subject, text, html };
}

export async function sendUserInviteEmail(
  options: {
    to: string;
    name?: string | null;
    temporaryPassword: string;
    appUrl?: string;
  },
  deps?: { env?: Record<string, string | undefined>; transport?: MailTransport },
): Promise<SendMailResult> {
  return sendMail(buildUserInviteEmail(options), deps);
}

export function buildPasswordResetByAdminEmail(options: {
  to: string;
  name?: string | null;
  newPassword: string;
  appUrl?: string;
}): SendMailOptions {
  const baseUrl = (options.appUrl ?? getAppUrl()).replace(/\/+$/, "");
  const loginUrl = `${baseUrl}/login`;
  const greeting = options.name?.trim() ? `Cześć ${options.name.trim()},` : "Cześć,";
  const safeGreeting = escapeHtml(greeting);
  const safePassword = escapeHtml(options.newPassword);
  const safeLoginUrl = escapeHtml(loginUrl);

  const subject = "Hasło do konta IzzyCheck zostało zmienione";
  const text = [
    greeting,
    "",
    "Twoje hasło w systemie IzzyCheck zostało zmienione przez administratora lub managera.",
    `Nowe hasło: ${options.newPassword}`,
    "",
    `Zaloguj się pod adresem: ${loginUrl}`,
    "",
    "Jeśli nie spodziewałeś(-aś) się tej zmiany, skontaktuj się z administratorem.",
  ].join("\n");

  const html = `<p>${safeGreeting}</p>
<p>Twoje hasło w systemie <strong>IzzyCheck</strong> zostało zmienione przez administratora lub managera.</p>
<p><strong>Nowe hasło:</strong> <code>${safePassword}</code></p>
<p>Zaloguj się pod adresem: <a href="${safeLoginUrl}">${safeLoginUrl}</a></p>
<p>Jeśli nie spodziewałeś(-aś) się tej zmiany, skontaktuj się z administratorem.</p>`;

  return { to: options.to, subject, text, html };
}

export async function sendPasswordResetByAdminEmail(
  options: {
    to: string;
    name?: string | null;
    newPassword: string;
    appUrl?: string;
  },
  deps?: { env?: Record<string, string | undefined>; transport?: MailTransport },
): Promise<SendMailResult> {
  return sendMail(buildPasswordResetByAdminEmail(options), deps);
}

export function buildPasswordResetLinkEmail(options: {
  to: string;
  name?: string | null;
  resetUrl: string;
}): SendMailOptions {
  const greeting = options.name?.trim() ? `Cześć ${options.name.trim()},` : "Cześć,";
  const safeGreeting = escapeHtml(greeting);
  const safeResetUrl = escapeHtml(options.resetUrl);

  const subject = "Reset hasła w IzzyCheck";
  const text = [
    greeting,
    "",
    "Otrzymaliśmy prośbę o zresetowanie hasła do Twojego konta w IzzyCheck.",
    "Kliknij w poniższy link (ważny przez 15 minut), aby ustawić nowe hasło:",
    options.resetUrl,
    "",
    "Jeśli to nie Ty prosiłeś(-aś) o zmianę hasła, zignoruj tę wiadomość – Twoje dotychczasowe hasło pozostaje bez zmian.",
  ].join("\n");

  const html = `<p>${safeGreeting}</p>
<p>Otrzymaliśmy prośbę o zresetowanie hasła do Twojego konta w <strong>IzzyCheck</strong>.</p>
<p><a href="${safeResetUrl}">Ustaw nowe hasło (link ważny 15 minut)</a></p>
<p>Jeśli to nie Ty prosiłeś(-aś) o zmianę hasła, zignoruj tę wiadomość – Twoje dotychczasowe hasło pozostaje bez zmian.</p>`;

  return { to: options.to, subject, text, html };
}

export async function sendPasswordResetLinkEmail(
  options: {
    to: string;
    name?: string | null;
    resetUrl: string;
  },
  deps?: { env?: Record<string, string | undefined>; transport?: MailTransport },
): Promise<SendMailResult> {
  return sendMail(buildPasswordResetLinkEmail(options), deps);
}
