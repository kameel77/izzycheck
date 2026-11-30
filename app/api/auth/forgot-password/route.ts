import { NextResponse } from "next/server";
import { createPasswordResetToken } from "@/lib/auth-reset";
import { prisma } from "@/lib/db";
import { getAppUrl, sendPasswordResetLinkEmail } from "@/lib/mail/mailer";
import { isRateLimited } from "@/lib/rate-limit";

const GENERIC_SUCCESS_MESSAGE =
  "Jeśli konto o podanym adresie istnieje, wysłaliśmy link do resetu hasła.";

export async function POST(req: Request) {
  try {
    let body: { email?: unknown };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Nieprawidłowe dane żądania." }, { status: 400 });
    }

    const normalizedEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return NextResponse.json({ error: "Podaj prawidłowy adres e-mail." }, { status: 400 });
    }

    const forwarded = req.headers.get("x-forwarded-for");
    const realIp = req.headers.get("x-real-ip");
    const clientIp = forwarded ? forwarded.split(",")[0].trim() : realIp || "127.0.0.1";

    const ipRateCheck = isRateLimited("auth_forgot_ip", clientIp, 10, 60_000);
    const emailRateCheck = isRateLimited("auth_forgot_email", normalizedEmail, 3, 60_000);
    if (ipRateCheck.limited || emailRateCheck.limited) {
      return NextResponse.json({ success: true, message: GENERIC_SUCCESS_MESSAGE });
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: {
        id: true,
        email: true,
        name: true,
        passwordHash: true,
        isActive: true,
        role: true,
        organization: {
          select: { isActive: true },
        },
      },
    });

    if (
      user &&
      user.isActive &&
      (user.role === "ADMIN" || !user.organization || user.organization.isActive)
    ) {
      const token = await createPasswordResetToken({
        id: user.id,
        email: user.email,
        passwordHash: user.passwordHash,
      });
      const resetUrl = `${getAppUrl()}/reset-password?token=${encodeURIComponent(token)}`;
      await sendPasswordResetLinkEmail({
        to: user.email,
        name: user.name,
        resetUrl,
      });
    }

    return NextResponse.json({ success: true, message: GENERIC_SUCCESS_MESSAGE });
  } catch (err: unknown) {
    console.error("[AUTH_FORGOT_PASSWORD_ERROR]", err);
    return NextResponse.json(
      { error: "Wystąpił błąd podczas przetwarzania żądania." },
      { status: 500 },
    );
  }
}
