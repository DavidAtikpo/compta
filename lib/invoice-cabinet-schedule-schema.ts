import { pool } from "./postgres";

let ensured = false;

export async function ensureInvoiceCabinetScheduleSchema(): Promise<void> {
  if (ensured) return;
  await pool.query(`
    ALTER TABLE invoices ADD COLUMN IF NOT EXISTS "cabinetScheduledSendAt" TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS invoices_cabinet_scheduled_send_idx
      ON invoices ("userId", "cabinetScheduledSendAt")
      WHERE "cabinetScheduledSendAt" IS NOT NULL AND "deletedAt" IS NULL;
  `);
  ensured = true;
}

export function parseCabinetScheduledSendAt(raw: unknown): Date | null | "invalid" {
  if (raw === null || raw === undefined || raw === "") return null;
  const d = new Date(String(raw));
  if (Number.isNaN(d.getTime())) return "invalid";
  return d;
}

export async function clearCabinetScheduleForInvoices(
  invoiceIds: string[],
  workspaceOwnerId: string,
): Promise<void> {
  if (invoiceIds.length === 0) return;
  await ensureInvoiceCabinetScheduleSchema();
  await pool.query(
    `UPDATE invoices SET "cabinetScheduledSendAt" = NULL, "updatedAt" = NOW()
     WHERE "userId" = $2 AND id = ANY($1::text[])`,
    [invoiceIds, workspaceOwnerId],
  );
}