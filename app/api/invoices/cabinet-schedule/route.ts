import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { pool } from "@/lib/postgres";
import { getAuthenticatedUserId } from "@/lib/auth-request";
import { resolveInvoiceWorkspace } from "@/lib/workspace";
import { isCabinetFeatureEnabled } from "@/lib/cabinet-feature";
import {
  ensureInvoiceCabinetScheduleSchema,
  parseCabinetScheduledSendAt,
} from "@/lib/invoice-cabinet-schedule-schema";

export async function PATCH(request: NextRequest) {
  const userId = getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }
  if (!isCabinetFeatureEnabled()) {
    return NextResponse.json({ error: "Fonction cabinet désactivée." }, { status: 403 });
  }

  try {
    await ensureInvoiceCabinetScheduleSchema();
    const { workspaceOwnerId, actorUserId, restrictAgentToOwnSubmissions } =
      await resolveInvoiceWorkspace(userId);

    const body = await request.json();
    const idsRaw = body.invoiceIds ?? body.ids;
    const invoiceIds = Array.isArray(idsRaw)
      ? idsRaw.map((id: unknown) => String(id).trim()).filter(Boolean)
      : [];

    if (invoiceIds.length === 0) {
      return NextResponse.json({ error: "invoiceIds requis." }, { status: 400 });
    }

    if (!("scheduledSendAt" in body) && !("cabinetScheduledSendAt" in body)) {
      return NextResponse.json({ error: "scheduledSendAt requis (ISO ou null)." }, { status: 400 });
    }

    const rawSchedule = body.scheduledSendAt ?? body.cabinetScheduledSendAt;
    const parsed = parseCabinetScheduledSendAt(rawSchedule);
    if (parsed === "invalid") {
      return NextResponse.json({ error: "Date d’envoi invalide." }, { status: 400 });
    }

    const agentClause = restrictAgentToOwnSubmissions ? ` AND "submittedByUserId" = $3` : "";
    const params = restrictAgentToOwnSubmissions
      ? [invoiceIds, workspaceOwnerId, actorUserId, parsed]
      : [invoiceIds, workspaceOwnerId, parsed];
    const dateIdx = restrictAgentToOwnSubmissions ? 4 : 3;

    const result = await pool.query(
      `UPDATE invoices
       SET "cabinetScheduledSendAt" = $${dateIdx}, "updatedAt" = NOW()
       WHERE id = ANY($1::text[]) AND "userId" = $2 AND ("deletedAt" IS NULL)${agentClause}
       RETURNING id`,
      params,
    );

    return NextResponse.json({
      updated: result.rowCount ?? 0,
      scheduledSendAt: parsed ? parsed.toISOString() : null,
    });
  } catch (error) {
    console.error("cabinet-schedule PATCH:", error);
    return NextResponse.json({ error: "Erreur serveur." }, { status: 500 });
  }
}