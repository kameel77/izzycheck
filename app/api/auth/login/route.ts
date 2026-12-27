import { NextResponse } from "next/server";
import { comparePassword, createToken, hashPassword } from "../../../../lib/auth.ts";
import { prisma } from "../../../../lib/db.ts";
import { getClientIp, isRateLimited, resetRateLimit } from "../../../../lib/rate-limit.ts";

// bcrypt hash of a random string: unknown e-mails cost the same time as known ones.
const DUMMY_PASSWORD_HASH = "$2a$10$uoIdU0Pd092F/2BxhVG5juFSb8TqeICgMyNzVFmdLonANUEjTmv.i";

export async function POST(req: Request) {
  try {
    const { email, password } = await req.json();

    if (!email || !password) {
      return NextResponse.json({ error: "Email i hasło są wymagane." }, { status: 400 });
    }

    const normalizedEmail = String(email).toLowerCase().trim();

    const clientIp = getClientIp(req.headers);

    // Rate limit: max 5 login attempts per minute per IP + email combination
    const rateCheck = isRateLimited("auth_login", `${clientIp}:${normalizedEmail}`, 5, 60000);
    if (rateCheck.limited) {
      return NextResponse.json(
        { error: `Zbyt wiele prób logowania. Spróbuj ponownie za ${Math.ceil(rateCheck.resetMs / 1000)} sekund.` },
        { status: 429 }
      );
    }

    // Rate limit: max 20 failed attempts per 15 minutes per account, whatever the IP
    const accountCheck = isRateLimited("auth_login_account", normalizedEmail, 20, 15 * 60000);
    if (accountCheck.limited) {
      return NextResponse.json(
        { error: `Zbyt wiele prób logowania. Spróbuj ponownie za ${Math.ceil(accountCheck.resetMs / 1000)} sekund.` },
        { status: 429 }
      );
    }

    // Query user strictly from Database
    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { organization: true },
    });

    // Initial admin seeding from env if DB is empty and ENV credentials match
    if (!user && process.env.INITIAL_ADMIN_EMAIL && process.env.INITIAL_ADMIN_PASSWORD) {
      const initEmail = process.env.INITIAL_ADMIN_EMAIL.toLowerCase().trim();
      if (normalizedEmail === initEmail && password === process.env.INITIAL_ADMIN_PASSWORD) {
        const passwordHash = await hashPassword(process.env.INITIAL_ADMIN_PASSWORD);
        user = await prisma.user.create({
          data: {
            email: initEmail,
            name: "Administrator Izzy Lease",
            passwordHash,
            role: "ADMIN",
          },
          include: { organization: true },
        });
      }
    }

    // Password first: account state is only disclosed to someone who knows it.
    const isValid = await comparePassword(String(password), user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !isValid) {
      return NextResponse.json({ error: "Nieprawidłowy e-mail lub hasło." }, { status: 401 });
    }

    resetRateLimit("auth_login_account", normalizedEmail);

    if (!user.isActive) {
      return NextResponse.json(
        { error: "Twoje konto zostało zdeaktywowane. Skontaktuj się z administratorem systemu." },
        { status: 403 }
      );
    }

    if (user.role !== "ADMIN" && user.organization && !user.organization.isActive) {
      return NextResponse.json(
        { error: "Twoja organizacja została zablokowana. Skontaktuj się z administratorem systemu." },
        { status: 403 }
      );
    }

    const tokenPayload = {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      organizationId: user.organizationId || null,
    };

    const token = await createToken(tokenPayload);

    // Audit login event
    try {
      await prisma.auditEvent.create({
        data: {
          userId: user.id,
          userEmail: user.email,
          action: "USER_LOGIN",
          resource: "AUTH",
          metadataJson: JSON.stringify({ timestamp: new Date().toISOString() }),
        },
      });
    } catch (e) {
      console.error("Błąd zapisu logu audytowego logowania:", e);
    }

    const response = NextResponse.json({
      success: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });

    response.cookies.set("izzycheck_session", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24, // 24h
      path: "/",
    });

    return response;
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Błąd serwera podczas logowania." }, { status: 500 });
  }
}
