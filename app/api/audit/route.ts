import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth-admin";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    const auth = await requireAdmin();
    if (auth.error) return auth.error;

    const auditEvents = await prisma.auditEvent.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        user: { select: { name: true, email: true, role: true } },
      },
    });

    return NextResponse.json({ success: true, auditEvents });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Błąd pobierania logów audytowych." }, { status: 500 });
  }
}
