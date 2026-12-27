import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth-user";
import { prisma } from "@/lib/db";
import { isModuleLockStale } from "@/lib/reports/module-executor";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireUser();
    if ("error" in auth) return auth.error;
    const freshUser = auth.user;

    const { id } = await params;

    const report = await prisma.report.findUnique({
      where: { id },
      select: {
        id: true,
        publicReference: true,
        vin: true,
        firstRegistrationDate: true,
        mileage: true,
        valuationDate: true,
        status: true,
        idempotencyKey: true,
        requestHash: true,
        pdfGeneratedAt: true,
        pdfGeneratorVersion: true,
        createdAt: true,
        updatedAt: true,
        createdById: true,
        organizationId: true,
        createdBy: { select: { id: true, name: true, email: true } },
        moduleResults: { select: { moduleId: true, status: true, responseMetadata: true, errorMessage: true, updatedAt: true, retryCount: true, isNonRetryable: true } },
        vehicleSnapshot: true,
        damageClaims: true,
      },
    });

    if (!report) {
      return NextResponse.json({ error: "Nie odnaleziono raportu w bazie danych." }, { status: 404 });
    }

    // Strict Scoped RBAC Access Policy for Reports:
    // ADMIN role: can view any report
    // Report Owner: can view their own report
    // MANAGER role: can view any report within their organization
    // USER with canViewOrgReports: can view any report within their organization
    const isOwner = report.createdById === freshUser.id;
    const isAdmin = freshUser.role === "ADMIN";
    const isOrgManager =
      freshUser.role === "MANAGER" &&
      Boolean(freshUser.organizationId && report.organizationId && freshUser.organizationId === report.organizationId);
    const isOrgUserWithPerm =
      Boolean(freshUser.canViewOrgReports && freshUser.organizationId && report.organizationId && freshUser.organizationId === report.organizationId);

    if (!isOwner && !isAdmin && !isOrgManager && !isOrgUserWithPerm) {
      return NextResponse.json(
        { error: "Dostęp zabroniony. Nie posiadasz uprawnień do przeglądania tego raportu." },
        { status: 403 }
      );
    }

    // Server clock decides whether a RUNNING module lock is stale (client may re-dispatch it)
    const reportWithStaleFlags = {
      ...report,
      moduleResults: report.moduleResults.map((m) => ({ ...m, isStaleLock: isModuleLockStale(m) })),
    };

    return NextResponse.json({
      success: true,
      viewerRole: freshUser.role,
      report: reportWithStaleFlags,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || "Błąd pobierania raportu z bazy." }, { status: 500 });
  }
}
