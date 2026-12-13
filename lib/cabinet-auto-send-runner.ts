import { pool } from "./postgres";
import { isCabinetFeatureEnabled } from "./cabinet-feature";
import { ensureCabinetScheduleSchema, type CabinetScheduleRow } from "./cabinet-schedule-schema";
import {
  cabinetScheduleSlotKey,
  isCabinetAutoSendDue,
  normalizeCabinetFrequency,
} from "./cabinet-schedule";
import {
  listEligibleInvoicesByRegion,
  regionsWithCabinetConfigured,
} from "./cabinet-auto-send-eligible";
import { sendInvoicesToCabinet } from "./cabinet-send";
import { regionDisplayLabel } from "./country-regions";

export type CabinetAutoSendRunSummary = {
  usersProcessed: number;
  regionsSent: number;
  invoicesSent: number;
  errors: string[];
};

async function loadDueUsers(): Promise<
  Array<{ id: string; name: string | null; email: string } & CabinetScheduleRow>
> {
  await ensureCabinetScheduleSchema();
  const res = await pool.query(
    `SELECT id, name, email,
            COALESCE("cabinetAutoSendEnabled", false) AS "cabinetAutoSendEnabled",
            COALESCE("cabinetAutoSendFrequency", 'off') AS "cabinetAutoSendFrequency",
            COALESCE("cabinetAutoSendHourParis", 8) AS "cabinetAutoSendHourParis",
            COALESCE("cabinetAutoSendWeekday", 1) AS "cabinetAutoSendWeekday",
            COALESCE("cabinetAutoSendMonthDay", 1) AS "cabinetAutoSendMonthDay",
            COALESCE("cabinetAutoSendOnlyConfirmed", true) AS "cabinetAutoSendOnlyConfirmed",
            "cabinetAutoSendLastRunSlot",
            COALESCE("cabinetNotifyOnSend", true) AS "cabinetNotifyOnSend",
            COALESCE("cabinetNotifyEmail", true) AS "cabinetNotifyEmail"
     FROM "User"
     WHERE COALESCE("cabinetAutoSendEnabled", false) = true
       AND COALESCE("cabinetAutoSendFrequency", 'off') NOT IN ('off', '')`,
  );
  return res.rows as Array<{ id: string; name: string | null; email: string } & CabinetScheduleRow>;
}

async function markUserSlotRun(userId: string, slot: string): Promise<void> {
  await pool.query(
    `UPDATE "User" SET "cabinetAutoSendLastRunSlot" = $2, "updatedAt" = NOW() WHERE id = $1`,
    [userId, slot],
  );
}

function defaultSubject(regionKey: string, count: number): string {
  const label = regionDisplayLabel(regionKey);
  if (count === 1) return `Facture — ${label}`;
  return `Pièces comptables — ${label} (${count} factures)`;
}

export async function runCabinetAutoSendBatch(now = new Date()): Promise<CabinetAutoSendRunSummary> {
  const summary: CabinetAutoSendRunSummary = {
    usersProcessed: 0,
    regionsSent: 0,
    invoicesSent: 0,
    errors: [],
  };

  if (!isCabinetFeatureEnabled()) {
    summary.errors.push("Fonction cabinet désactivée.");
    return summary;
  }

  const users = await loadDueUsers();
  for (const user of users) {
    if (!isCabinetAutoSendDue(user, now)) continue;

    const slot = cabinetScheduleSlotKey(user, now);
    if (!slot) continue;

    const freq = normalizeCabinetFrequency(user.cabinetAutoSendFrequency);
    if (freq === "off") continue;

    summary.usersProcessed += 1;
    const senderName = user.name?.trim() || user.email || "Client Compta IA";

    try {
      const byRegion = await listEligibleInvoicesByRegion(
        user.id,
        user.cabinetAutoSendOnlyConfirmed,
      );
      const regionKeys = [...byRegion.keys()];
      const configured = await regionsWithCabinetConfigured(user.id, regionKeys);

      let sentSomething = false;
      for (const regionKey of configured) {
        const invoiceIds = byRegion.get(regionKey) ?? [];
        if (invoiceIds.length === 0) continue;

        const result = await sendInvoicesToCabinet({
          workspaceOwnerId: user.id,
          actorUserId: user.id,
          restrictAgentToOwnSubmissions: false,
          region: regionKey,
          invoiceIds,
          senderName,
          subject: defaultSubject(regionKey, invoiceIds.length),
          message:
            "Transmission automatique planifiée — pièces justificatives comptables.",
          automated: true,
          notifyUserIds: [user.id],
        });

        if (result.success) {
          sentSomething = true;
          summary.regionsSent += 1;
          summary.invoicesSent += invoiceIds.length;
        } else if (result.error) {
          summary.errors.push(`${user.email} / ${regionKey}: ${result.error}`);
        }
      }

      await markUserSlotRun(user.id, slot);

      if (!sentSomething && configured.length === 0 && regionKeys.length > 0) {
        summary.errors.push(
          `${user.email}: factures prêtes mais aucun cabinet configuré pour les régions concernées.`,
        );
      }
    } catch (err) {
      summary.errors.push(`${user.email}: ${(err as Error).message}`);
    }
  }

  return summary;
}