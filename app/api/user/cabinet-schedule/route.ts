import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth-request";
import { resolveInvoiceWorkspace } from "@/lib/workspace";
import { pool } from "@/lib/postgres";
import { ensureCabinetScheduleSchema } from "@/lib/cabinet-schedule-schema";
import { cabinetScheduleToApi, normalizeCabinetFrequency } from "@/lib/cabinet-schedule";
import type { CabinetAutoSendFrequency } from "@/lib/cabinet-schedule-schema";
import { isCabinetFeatureEnabled, CABINET_FEATURE_DISABLED_MESSAGE } from "@/lib/cabinet-feature";

export const runtime = "nodejs";

async function loadSchedule(userId: string) {
  await ensureCabinetScheduleSchema();
  const res = await pool.query(
    `SELECT COALESCE("cabinetAutoSendEnabled", false) AS "cabinetAutoSendEnabled",
            COALESCE("cabinetAutoSendFrequency", 'off') AS "cabinetAutoSendFrequency",
            COALESCE("cabinetAutoSendHourParis", 8) AS "cabinetAutoSendHourParis",
            COALESCE("cabinetAutoSendWeekday", 1) AS "cabinetAutoSendWeekday",
            COALESCE("cabinetAutoSendMonthDay", 1) AS "cabinetAutoSendMonthDay",
            COALESCE("cabinetAutoSendOnlyConfirmed", true) AS "cabinetAutoSendOnlyConfirmed",
            "cabinetAutoSendLastRunSlot",
            COALESCE("cabinetNotifyOnSend", true) AS "cabinetNotifyOnSend",
            COALESCE("cabinetNotifyEmail", true) AS "cabinetNotifyEmail"
     FROM "User" WHERE id = $1 LIMIT 1`,
    [userId],
  );
  return res.rows[0] as Record<string, unknown> | undefined;
}

export async function GET(request: Request) {
  if (!isCabinetFeatureEnabled()) {
    return NextResponse.json({ error: CABINET_FEATURE_DISABLED_MESSAGE }, { status: 410 });
  }
  const userId = getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }
  const { workspaceOwnerId } = await resolveInvoiceWorkspace(userId);
  const row = await loadSchedule(workspaceOwnerId);
  if (!row) {
    return NextResponse.json({ error: "Compte introuvable." }, { status: 404 });
  }
  return NextResponse.json({
    ...cabinetScheduleToApi(row as never),
    canEdit: workspaceOwnerId === userId,
  });
}

function clampHour(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 8;
  return Math.min(23, Math.max(0, Math.round(v)));
}

function clampWeekday(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 1;
  return Math.min(7, Math.max(1, Math.round(v)));
}

function clampMonthDay(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 1;
  return Math.min(28, Math.max(1, Math.round(v)));
}

export async function PATCH(request: Request) {
  if (!isCabinetFeatureEnabled()) {
    return NextResponse.json({ error: CABINET_FEATURE_DISABLED_MESSAGE }, { status: 410 });
  }
  const userId = getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }
  const { workspaceOwnerId } = await resolveInvoiceWorkspace(userId);
  if (workspaceOwnerId !== userId) {
    return NextResponse.json(
      { error: "Seul le propriétaire du compte peut modifier la planification d’envoi." },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const frequency = normalizeCabinetFrequency(
    body.frequency as string | undefined,
  ) as CabinetAutoSendFrequency;
  const enabled = Boolean(body.enabled) && frequency !== "off";
  const hourParis = clampHour(body.hourParis);
  const weekday = clampWeekday(body.weekday);
  const monthDay = clampMonthDay(body.monthDay);
  const onlyConfirmed =
    body.onlyConfirmed === undefined ? true : Boolean(body.onlyConfirmed);
  const notifyInApp =
    body.notifyInApp === undefined ? true : Boolean(body.notifyInApp);
  const notifyEmail =
    body.notifyEmail === undefined ? true : Boolean(body.notifyEmail);

  await ensureCabinetScheduleSchema();
  await pool.query(
    `UPDATE "User" SET
       "cabinetAutoSendEnabled" = $2,
       "cabinetAutoSendFrequency" = $3,
       "cabinetAutoSendHourParis" = $4,
       "cabinetAutoSendWeekday" = $5,
       "cabinetAutoSendMonthDay" = $6,
       "cabinetAutoSendOnlyConfirmed" = $7,
       "cabinetNotifyOnSend" = $8,
       "cabinetNotifyEmail" = $9,
       "updatedAt" = NOW()
     WHERE id = $1`,
    [
      workspaceOwnerId,
      enabled,
      enabled ? frequency : "off",
      hourParis,
      weekday,
      monthDay,
      onlyConfirmed,
      notifyInApp,
      notifyEmail,
    ],
  );

  const row = await loadSchedule(workspaceOwnerId);
  return NextResponse.json({
    ...cabinetScheduleToApi(row as never),
    canEdit: true,
  });
}