import { ensureCabinetScheduleSchema } from "./cabinet-schedule-schema";
import { ensureInvoiceCabinetScheduleSchema } from "./invoice-cabinet-schedule-schema";
import { ensureInvoiceWorkflowColumns } from "./invoice-workflow-schema";

let ensurePromise: Promise<void> | null = null;

/** Migrations SQL idempotentes (colonnes / tables hors `prisma migrate`). */
export async function ensureAppDatabaseSchema(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await ensureInvoiceWorkflowColumns();
      await ensureCabinetScheduleSchema();
      await ensureInvoiceCabinetScheduleSchema();
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  await ensurePromise;
}