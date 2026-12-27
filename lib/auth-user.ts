import { NextResponse } from "next/server";
import { getCurrentUser, getFreshUser } from "./auth.ts";

interface AccessSubject {
  role: string;
  isActive: boolean;
  organization?: { isActive: boolean } | null;
}

/** Returns null when the account may use the app, otherwise the status and message to answer with. */
export function getAccessError(user: AccessSubject | null): { status: number; error: string } | null {
  if (!user || !user.isActive) {
    return { status: 401, error: "Konto użytkownika jest nieaktywne lub nie istnieje." };
  }
  if (user.role !== "ADMIN" && user.organization && !user.organization.isActive) {
    return { status: 403, error: "Organizacja została zablokowana." };
  }
  return null;
}

/** Resolves the fresh DB user behind the current session, or a ready 401/403 response. */
export async function requireUser(): Promise<
  { error: NextResponse } | { user: NonNullable<Awaited<ReturnType<typeof getFreshUser>>> }
> {
  const sessionUser = await getCurrentUser();
  if (!sessionUser) {
    return { error: NextResponse.json({ error: "Brak autoryzacji." }, { status: 401 }) };
  }

  // A DB failure throws on purpose: the JWT is never a fallback for the current permissions.
  const freshUser = await getFreshUser(sessionUser.userId);
  const accessError = getAccessError(freshUser);
  if (accessError) {
    return { error: NextResponse.json({ error: accessError.error }, { status: accessError.status }) };
  }
  return { user: freshUser! };
}
