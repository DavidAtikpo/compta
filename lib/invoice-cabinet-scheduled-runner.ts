import { pool } from "./postgres";
import { isCabinetFeatureEnabled } from "./cabinet-feature";
import {
  clearCabinetScheduleForInvoices,
  ensureInvoiceCabinetScheduleSchema,
} from "./invoice-cabinet-schedule-schema";
import { normalizeRegionKey } from "./country-regions";
import { isSentToCabinetRegion, type CabinetSendRegions } from "./invoice-workflow-ui";
import { loadInvoiceCabinetSendsMap } from "./invoice-cabinet-sends";
import { regionsWithCabinetConfigured } from "./cabinet-auto-send-eligible";
import { sendInvoicesToCabinet } from "./cabinet-send";
import { regionDisplayLabel } from "./country-regions";
import { createUserNotification } from "./user-notifications";

type DueRow = {
  id: string;
  userId: string;
  region: string | null;
  ocrText: string | null;
  montantTTC: number | null;
  amount: number | null;
  fournisseur: string | null;
  numeroFacture: string | null;
  invoiceDate: string | null;
  userConfirmedAt: Date | string | null;
  status: string;
};

export type InvoiceCabinetScheduledRunSummary = {
  ownersProcessed: number;
  regionsSent: number;
  invoicesSent: number;
  errors: string[];
};

function defaultSubject(regionKey: string, count: number): string {
  const label = regionDisplayLabel(regionKey);
  if (count === 1) return `Facture — ${label}`;
  return `Pièces comptables — ${label} (${count} factures)`;
}

const ownerRuns = new Map<string, Promise<InvoiceCabinetScheduledRunSummary>>();

async function notifyScheduleBlocked(ownerId: string, body: string): Promise<void> {
  const recent = await pool.query(
    `SELECT 1 FROM user_notifications
     WHERE "userId" = $1 AND kind = 'cabinet_schedule_blocked'
       AND "createdAt" > NOW() - INTERVAL '6 hours'
     LIMIT 1`,
    [ownerId],
  );
  if (recent.rows.length > 0) return;
  await createUserNotification({
    userId: ownerId,
    kind: "cabinet_schedule_blocked",
    title: "Envoi cabinet planifié non effectué",
    body,
    meta: { automated: true },
  });
}

/** Envoie les factures dont la date planifiée est atteinte. */
export async function runInvoiceCabinetScheduledSends(
  now = new Date(),
  onlyOwnerId?: string,
): Promise<InvoiceCabinetScheduledRunSummary> {
  if (onlyOwnerId) {
    const existing = ownerRuns.get(onlyOwnerId);
    if (existing) return existing;
    const run = runInvoiceCabinetScheduledSendsInner(now, onlyOwnerId).finally(() => {
      ownerRuns.delete(onlyOwnerId);
    });
    ownerRuns.set(onlyOwnerId, run);
    return run;
  }
  return runInvoiceCabinetScheduledSendsInner(now);
}

async function runInvoiceCabinetScheduledSendsInner(
  now: Date,
  onlyOwnerId?: string,
): Promise<InvoiceCabinetScheduledRunSummary> {
  const summary: InvoiceCabinetScheduledRunSummary = {
    ownersProcessed: 0,
    regionsSent: 0,
    invoicesSent: 0,
    errors: [],
  };

  if (!isCabinetFeatureEnabled()) {
    summary.errors.push("Fonction cabinet désactivée.");
    return summary;
  }

  await ensureInvoiceCabinetScheduleSchema();

  const res = await pool.query(
    `SELECT id, "userId", region, "ocrText", "montantTTC", amount, fournisseur,
            "numeroFacture", "invoiceDate", "userConfirmedAt", status
     FROM invoices
     WHERE "deletedAt" IS NULL AND "fileUrl" IS NOT NULL
       AND "cabinetScheduledSendAt" IS NOT NULL
       AND "cabinetScheduledSendAt" <= $1
       AND status != 'archived'
       AND ($2::text IS NULL OR "userId" = $2)`,
    [now, onlyOwnerId ?? null],
  );
  const rows = res.rows as DueRow[];
  if (rows.length === 0) return summary;

  const rowsByOwner = new Map<string, DueRow[]>();
  for (const inv of rows) {
    if (!inv.userId) continue;
    const list = rowsByOwner.get(inv.userId) ?? [];
    list.push(inv);
    rowsByOwner.set(inv.userId, list);
  }

  for (const [ownerId, ownerRows] of rowsByOwner) {
    const sendsMap = await loadInvoiceCabinetSendsMap(
      ownerId,
      ownerRows.map((r) => r.id),
    );
    const byRegion = new Map<string, string[]>();

    for (const inv of ownerRows) {
      const regionKey = normalizeRegionKey(inv.region || "france");
      const cabinetSentAtByRegion = sendsMap.get(inv.id) as CabinetSendRegions | undefined;
      if (isSentToCabinetRegion({ cabinetSentAtByRegion }, regionKey)) {
        await clearCabinetScheduleForInvoices([inv.id], ownerId);
        continue;
      }
      const list = byRegion.get(regionKey) ?? [];
      list.push(inv.id);
      byRegion.set(regionKey, list);
    }

    if (byRegion.size === 0) continue;
    summary.ownersProcessed += 1;

    const userRes = await pool.query(
      `SELECT name, email FROM "User" WHERE id = $1 LIMIT 1`,
      [ownerId],
    );
    const user = userRes.rows[0] as { name?: string | null; email?: string } | undefined;
    const senderName = user?.name?.trim() || user?.email || "Client Compta IA";

    const regionKeys = [...byRegion.keys()];
    const configured = await regionsWithCabinetConfigured(ownerId, regionKeys);
    const missing = regionKeys.filter((key) => !configured.includes(key));
    if (missing.length > 0) {
      await notifyScheduleBlocked(
        ownerId,
        `Aucun email de cabinet pour ${missing.map((key) => regionDisplayLabel(key)).join(", ")}. Ajoutez-le dans Paramètres → Cabinets par pays. L’envoi reprendra ensuite.`,
      );
    }

    for (const regionKey of configured) {
      const invoiceIds = byRegion.get(regionKey) ?? [];
      if (invoiceIds.length === 0) continue;

      const result = await sendInvoicesToCabinet({
        workspaceOwnerId: ownerId,
        actorUserId: ownerId,
        restrictAgentToOwnSubmissions: false,
        region: regionKey,
        invoiceIds,
        senderName,
        subject: defaultSubject(regionKey, invoiceIds.length),
        message: "Transmission planifiée depuis Compta IA — pièces justificatives comptables.",
        automated: true,
        notifyUserIds: [ownerId],
      });

      if (result.success) {
        summary.regionsSent += 1;
        summary.invoicesSent += invoiceIds.length;
        await clearCabinetScheduleForInvoices(invoiceIds, ownerId);
      } else if (result.error) {
        summary.errors.push(`${ownerId}/${regionKey}: ${result.error}`);
        await notifyScheduleBlocked(
          ownerId,
          `L’envoi planifié vers ${regionDisplayLabel(regionKey)} a échoué : ${result.error}`,
        );
      }
    }
  }

  return summary;
}