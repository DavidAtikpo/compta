import { pool } from "./postgres";

let ensured = false;

/** Préférences d’envoi automatique cabinet + table notifications (idempotent). */
export async function ensureCabinetScheduleSchema(): Promise<void> {
  if (ensured) return;
  await pool.query(`
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendEnabled" BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendFrequency" VARCHAR(16) NOT NULL DEFAULT 'off';
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendHourParis" SMALLINT NOT NULL DEFAULT 8;
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendWeekday" SMALLINT NOT NULL DEFAULT 1;
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendMonthDay" SMALLINT NOT NULL DEFAULT 1;
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendOnlyConfirmed" BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendLastRunSlot" VARCHAR(64);
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetNotifyOnSend" BOOLEAN NOT NULL DEFAULT true;
    ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetNotifyEmail" BOOLEAN NOT NULL DEFAULT true;

    CREATE TABLE IF NOT EXISTS user_notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      "userId" TEXT NOT NULL,
      kind VARCHAR(64) NOT NULL,
      title VARCHAR(255) NOT NULL,
      body TEXT NOT NULL,
      "metaJson" JSONB,
      "readAt" TIMESTAMPTZ,
      "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS user_notifications_user_created_idx
      ON user_notifications ("userId", "createdAt" DESC);
    CREATE INDEX IF NOT EXISTS user_notifications_user_unread_idx
      ON user_notifications ("userId") WHERE "readAt" IS NULL;
  `);
  ensured = true;
}

export type CabinetAutoSendFrequency = "off" | "daily" | "weekly" | "monthly";

export type CabinetScheduleRow = {
  cabinetAutoSendEnabled: boolean;
  cabinetAutoSendFrequency: string;
  cabinetAutoSendHourParis: number;
  cabinetAutoSendWeekday: number;
  cabinetAutoSendMonthDay: number;
  cabinetAutoSendOnlyConfirmed: boolean;
  cabinetAutoSendLastRunSlot: string | null;
  cabinetNotifyOnSend: boolean;
  cabinetNotifyEmail: boolean;
};