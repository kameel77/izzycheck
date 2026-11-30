import { NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth";
import { decodePasswordResetUserId, verifyPasswordResetToken } from "@/lib/auth-reset";
import { prisma } from "@/lib/db";
import { isRateLimited } from "@/lib/rate-limit";

const INVALID_TOKEN_MESSAGE = "Link do resetu hasła jest nieprawidłowy lub wygasł.";

export async function POST(req: Request) {
  try {
    const forwarded = req.headers.get("x-forwarded-for");
    const realIp = req.headers.get("x-real-ip");
    const clientIp = forwarded ? forwarded.split(",")[0].trim() : realIp || "127.0.0.1";

    const rateCheck = isRateLimited("auth_reset_password", clientIp, 10, 60_000);
    if (rateCheck.limited) {
      return NextResponse.json(
        { error: `Zbyt wiele prób. Spróbuj ponownie za ${Math.ceil(rateCheck.resetMs / 1000)} sekund.` },
        { status: 429 },
      );
    }

    let body: { token?: unknown; password?: unknown };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Nieprawidłowe dane żądania." }, { status: 400 });
    }

    const token = typeof body.token === "string" ? body.token.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";

    if (!password || password.length < 8) {
      return NextResponse.json(
        { error: "Nowe hasło musi zawierać co najmniej 8 znaków." },
        { status: 400 },
      );
    }

    if (!token) {
      return NextResponse.json({ error: INVALID_TOKEN_MESSAGE }, { status: 400 });
    }

    const userId = decodePasswordResetUserId(token);
    if (!userId) {
      return NextResponse.json({ error: INVALID_TOKEN_MESSAGE }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        passwordHash: true,
        isActive: true,
        role: true,
        organization: {
          select: { isActive: true },
        },
      },
    });

    if (
      !user ||
      !user.isActive ||
      (user.role !== "ADMIN" && user.organization && !user.organization.isActive)
    ) {
      return NextResponse.json({ error: INVALID_TOKEN_MESSAGE }, { status: 400 });
    }

    const valid = await verifyPasswordResetToken(token, {
      id: user.id,
      passwordHash: user.passwordHash,
    });

    if (!valid) {
      return NextResponse.json({ error: INVALID_TOKEN_MESSAGE }, { status: 400 });
    }

    const newPasswordHash = await hashPassword(password);

    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: newPasswordHash },
    });

    try {
      await prisma.auditEvent.create({
        data: {
          userId: user.id,
          userEmail: user.email,
          action: "RESET_PASSWORD",
          resource: `User:${user.id}`,
          metadataJson: JSON.stringify({ timestamp: new Date().toISOString() }),
        },
      });
    } catch (e) {
      console.error("Błąd zapisu logu audytowego resetu hasła:", e);
    }

    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error("[AUTH_RESET_PASSWORD_ERROR]", err);
    return NextResponse.json(
      { error: "Wystąpił błąd podczas ustawiania nowego hasła." },
      { status: 500 },
    );
  }
}
