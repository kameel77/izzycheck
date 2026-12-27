import { SignJWT, jwtVerify } from "jose";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";

function getJwtSecret(): Uint8Array {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error("KRYTYCZNY BŁĄD KONFIGURACJI: Zmienna środowiskowa JWT_SECRET nie została skonfigurowana.");
  }
  return new TextEncoder().encode(secret);
}

import { prisma } from "./db.ts";

export interface JWTPayload {
  userId: string;
  email: string;
  name: string;
  role: "ADMIN" | "MANAGER" | "USER" | "OPERATOR";
  organizationId?: string | null;
}

export async function getFreshUser(userId: string) {
  if (globalThis.__mockCurrentUser !== undefined) {
    if (!globalThis.__mockCurrentUser) return null;
    return {
      id: globalThis.__mockCurrentUser.userId,
      email: globalThis.__mockCurrentUser.email,
      name: globalThis.__mockCurrentUser.name,
      role: globalThis.__mockCurrentUser.role,
      isActive: true,
      organizationId: globalThis.__mockCurrentUser.organizationId || null,
      canGenerateValuation: true,
      canGenerateClaimCheck: true,
      canGenerateClaimDetails: true,
      canViewOrgReports: true,
      organization: null,
      ...globalThis.__mockFreshUser,
    };
  }

  return await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isActive: true,
      organizationId: true,
      canGenerateValuation: true,
      canGenerateClaimCheck: true,
      canGenerateClaimDetails: true,
      canViewOrgReports: true,
      organization: {
        select: {
          id: true,
          name: true,
          nip: true,
          street: true,
          postalCode: true,
          city: true,
          country: true,
          billingEmail: true,
          isActive: true,
        },
      },
    },
  });
}

declare global {
  var __mockCurrentUser: JWTPayload | null | undefined;
  /** Current DB state that differs from the session, e.g. a disabled account. */
  var __mockFreshUser: { role?: JWTPayload["role"]; isActive?: boolean; organization?: any } | undefined;
}

export async function hashPassword(password: string): Promise<string> {
  return await bcrypt.hash(password, 10);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return await bcrypt.compare(password, hash);
}

export async function createToken(payload: JWTPayload): Promise<string> {
  const secret = getJwtSecret();
  return await new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("24h")
    .sign(secret);
}

export async function verifyToken(token: string): Promise<JWTPayload | null> {
  try {
    const secret = getJwtSecret();
    const verified = await jwtVerify(token, secret);
    return verified.payload as unknown as JWTPayload;
  } catch (err) {
    return null;
  }
}

export async function getCurrentUser(): Promise<JWTPayload | null> {
  if (globalThis.__mockCurrentUser !== undefined) {
    return globalThis.__mockCurrentUser;
  }
  const cookieStore = await cookies();
  const token = cookieStore.get("izzycheck_session")?.value;
  if (!token) return null;
  return await verifyToken(token);
}
