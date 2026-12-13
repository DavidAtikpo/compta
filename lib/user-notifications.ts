import nodemailer from "nodemailer";
import { pool } from "./postgres";
import { ensureCabinetScheduleSchema } from "./cabinet-schedule-schema";
import { regionDisplayLabel } from "./country-regions";

export type CabinetSendNotificationMeta = {
  region: string;
  invoiceCount: number;
  recipients: string[];
  automated: boolean;
};

export async function createUserNotification(options: {
  userId: string;
  kind: string;
  title: string;
  body: string;
  meta?: Record<string, unknown>;
}): Promise<void> {
  await ensureCabinetScheduleSchema();
  await pool.query(
    `INSERT INTO user_notifications (id, "userId", kind, title, body, "metaJson")
     VALUES (gen_random_uuid(), $1, $2, $3, $4, $5::jsonb)`,
    [
      options.userId,
      options.kind,
      options.title,
      options.body,
      options.meta ? JSON.stringify(options.meta) : null,
    ],
  );
}

async function loadUserNotifyPrefs(userId: string): Promise<{
  email: string;
  name: string | null;
  notifyInApp: boolean;
  notifyEmail: boolean;
}> {
  const res = await pool.query(
    `SELECT email, name, COALESCE("cabinetNotifyOnSend", true) AS "notifyInApp",
            COALESCE("cabinetNotifyEmail", true) AS "notifyEmail"
     FROM "User" WHERE id = $1 LIMIT 1`,
    [userId],
  );
  const row = res.rows[0] as
    | { email: string; name: string | null; notifyInApp: boolean; notifyEmail: boolean }
    | undefined;
  return {
    email: row?.email ?? "",
    name: row?.name ?? null,
    notifyInApp: row?.notifyInApp ?? true,
    notifyEmail: row?.notifyEmail ?? true,
  };
}

async function sendCabinetNotifyEmail(
  to: string,
  userName: string | null,
  title: string,
  body: string,
): Promise<void> {
  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = Number(process.env.SMTP_PORT ?? 587);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS?.replace(/\s+/g, "");
  const fromEmail =
    process.env.FROM_EMAIL || process.env.SMTP_FROM_EMAIL || process.env.SMTP_FROM || smtpUser;
  if (!smtpHost || !smtpUser || !smtpPass || !to) return;

  const transporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpPort === 465,
    auth: { user: smtpUser, pass: smtpPass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });

  const greeting = userName?.trim() ? `Bonjour ${userName.trim()},` : "Bonjour,";
  await transporter.sendMail({
    from: `Compta IA <${fromEmail}>`,
    to: [to],
    subject: title,
    text: `${greeting}\n\n${body}\n\n— Compta IA`,
    html: `<p>${greeting}</p><p>${body.replace(/\n/g, "<br>")}</p><p style="color:#64748b;font-size:12px">Compta IA</p>`,
  });
}

/** Notifie le ou les utilisateurs après un envoi cabinet réussi. */
export async function notifyCabinetSendToUsers(options: {
  userIds: string[];
  region: string;
  invoiceCount: number;
  recipients: string[];
  automated: boolean;
}): Promise<void> {
  const regionLabel = regionDisplayLabel(options.region);
  const count = options.invoiceCount;
  const pl = count > 1 ? "s" : "";
  const autoLabel = options.automated ? " (envoi planifié)" : "";
  const title = `Facture${pl} envoyée${pl} au cabinet${autoLabel}`;
  const recipientSummary =
    options.recipients.length === 1
      ? options.recipients[0]
      : `${options.recipients.length} destinataires`;
  const body = `${count} facture${pl} (${regionLabel}) envoyée${pl} au cabinet : ${recipientSummary}.`;

  const uniqueIds = [...new Set(options.userIds.filter(Boolean))];
  for (const userId of uniqueIds) {
    const prefs = await loadUserNotifyPrefs(userId);
    if (prefs.notifyInApp) {
      await createUserNotification({
        userId,
        kind: "cabinet_send",
        title,
        body,
        meta: {
          region: options.region,
          invoiceCount: count,
          recipients: options.recipients,
          automated: options.automated,
        } satisfies CabinetSendNotificationMeta,
      });
    }
    if (prefs.notifyEmail && prefs.email) {
      try {
        await sendCabinetNotifyEmail(prefs.email, prefs.name, title, body);
      } catch (err) {
        console.warn("cabinet notify email failed:", (err as Error).message);
      }
    }
  }
}

export type UserNotificationRow = {
  id: string;
  kind: string;
  title: string;
  body: string;
  metaJson: unknown;
  readAt: string | null;
  createdAt: string;
};

export async function listUserNotifications(
  userId: string,
  limit = 30,
): Promise<UserNotificationRow[]> {
  await ensureCabinetScheduleSchema();
  const res = await pool.query(
    `SELECT id, kind, title, body, "metaJson", "readAt", "createdAt"
     FROM user_notifications
     WHERE "userId" = $1
     ORDER BY "createdAt" DESC
     LIMIT $2`,
    [userId, limit],
  );
  return res.rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    kind: String(row.kind),
    title: String(row.title),
    body: String(row.body),
    metaJson: row.metaJson ?? null,
    readAt: row.readAt ? new Date(row.readAt as string).toISOString() : null,
    createdAt: new Date(row.createdAt as string).toISOString(),
  }));
}

export async function countUnreadNotifications(userId: string): Promise<number> {
  await ensureCabinetScheduleSchema();
  const res = await pool.query(
    `SELECT COUNT(*)::int AS c FROM user_notifications WHERE "userId" = $1 AND "readAt" IS NULL`,
    [userId],
  );
  return Number(res.rows[0]?.c ?? 0);
}

export async function markNotificationsRead(userId: string, ids?: string[]): Promise<number> {
  await ensureCabinetScheduleSchema();
  if (ids && ids.length > 0) {
    const res = await pool.query(
      `UPDATE user_notifications SET "readAt" = NOW()
       WHERE "userId" = $1 AND id = ANY($2::uuid[]) AND "readAt" IS NULL`,
      [userId, ids],
    );
    return res.rowCount ?? 0;
  }
  const res = await pool.query(
    `UPDATE user_notifications SET "readAt" = NOW()
     WHERE "userId" = $1 AND "readAt" IS NULL`,
    [userId],
  );
  return res.rowCount ?? 0;
}