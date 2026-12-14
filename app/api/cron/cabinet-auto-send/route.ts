import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { runCabinetAutoSendBatch } from "@/lib/cabinet-auto-send-runner";
import { runInvoiceCabinetScheduledSends } from "@/lib/invoice-cabinet-scheduled-runner";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Planification envoi automatique vers les cabinets (Vercel Cron ou appel manuel).
 * Auth : Authorization: Bearer CRON_SECRET  ou  x-cron-secret
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Non autorisé." }, { status: 401 });
  }

  const [globalBatch, perInvoice] = await Promise.all([
    runCabinetAutoSendBatch(),
    runInvoiceCabinetScheduledSends(),
  ]);
  return NextResponse.json({
    ok: true,
    globalBatch,
    perInvoice,
    usersProcessed: globalBatch.usersProcessed + perInvoice.ownersProcessed,
    regionsSent: globalBatch.regionsSent + perInvoice.regionsSent,
    invoicesSent: globalBatch.invoicesSent + perInvoice.invoicesSent,
    errors: [...globalBatch.errors, ...perInvoice.errors],
  });
}