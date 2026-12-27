import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth-user";
import { prisma } from "@/lib/db";
import { getBalances, isPrepaid } from "@/lib/billing/credits";

export async function GET() {
  try {
    const auth = await requireUser();
    if ("error" in auth) return auth.error;
    const freshUser = auth.user;

    const organizationId = freshUser.organizationId;
    if (!organizationId) {
      return NextResponse.json({ billingMode: "UNLIMITED", balances: null });
    }

    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { billingMode: true },
    });
    if (!isPrepaid(organization)) {
      return NextResponse.json({ billingMode: "UNLIMITED", balances: null });
    }

    const balances = await getBalances(prisma, organizationId);
    return NextResponse.json({
      billingMode: "PREPAID",
      balances: { VALUATION: balances.VALUATION, CLAIM_DETAILS: balances.CLAIM_DETAILS },
    });
  } catch (error) {
    console.error("[CREDITS_BALANCE_GET_ERROR]", error);
    return NextResponse.json({ error: "Nie udało się pobrać salda kredytów." }, { status: 500 });
  }
}
