import { createHmac } from "node:crypto";
import { SignJWT, decodeJwt, jwtVerify } from "jose";

const RESET_PURPOSE = "password_reset";

function resolveJwtSecret(jwtSecret?: string): string {
  const secret = jwtSecret ?? process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("Brak zmiennej środowiskowej JWT_SECRET do obsługi resetu hasła.");
  }
  return secret;
}

/**
 * Derives a per-user signing key from JWT_SECRET and the current passwordHash.
 * Changing the passwordHash immediately invalidates all previously issued reset tokens (single-use).
 */
export function deriveResetKey(passwordHash: string, jwtSecret?: string): Uint8Array {
  const secret = resolveJwtSecret(jwtSecret);
  const digest = createHmac("sha256", secret).update(passwordHash).digest();
  return new Uint8Array(digest);
}

export async function createPasswordResetToken(
  user: { id: string; email: string; passwordHash: string },
  jwtSecret?: string,
): Promise<string> {
  const key = deriveResetKey(user.passwordHash, jwtSecret);
  return await new SignJWT({
    sub: user.id,
    email: user.email,
    purpose: RESET_PURPOSE,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(key);
}

export function decodePasswordResetUserId(token: string): string | null {
  try {
    const payload = decodeJwt(token) as { sub?: unknown; purpose?: unknown };
    if (payload.purpose !== RESET_PURPOSE || typeof payload.sub !== "string" || !payload.sub.trim()) {
      return null;
    }
    return payload.sub;
  } catch {
    return null;
  }
}

export async function verifyPasswordResetToken(
  token: string,
  user: { id: string; passwordHash: string },
  jwtSecret?: string,
): Promise<boolean> {
  try {
    const key = deriveResetKey(user.passwordHash, jwtSecret);
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return payload.sub === user.id && payload.purpose === RESET_PURPOSE;
  } catch {
    return false;
  }
}
