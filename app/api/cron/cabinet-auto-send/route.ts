import { NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cron-auth";
import { runCabinetAutoSendBatch } from "@/lib/cabinet-auto-send-runner";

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

  const summary = await runCabinetAutoSendBatch();
  return NextResponse.json({ ok: true, ...summary });
}