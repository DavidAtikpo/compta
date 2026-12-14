import { NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth-request";
import { resolveInvoiceWorkspace } from "@/lib/workspace";
import { runInvoiceCabinetScheduledSends } from "@/lib/invoice-cabinet-scheduled-runner";
import {
  countUnreadNotifications,
  listUserNotifications,
  markNotificationsRead,
} from "@/lib/user-notifications";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const userId = getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }
  const url = new URL(request.url);
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") || 25)));
  try {
    const { workspaceOwnerId } = await resolveInvoiceWorkspace(userId);
    await runInvoiceCabinetScheduledSends(new Date(), workspaceOwnerId);
  } catch (err) {
    console.warn("scheduled cabinet send:", (err as Error).message);
  }
  const [items, unreadCount] = await Promise.all([
    listUserNotifications(userId, limit),
    countUnreadNotifications(userId),
  ]);
  return NextResponse.json({ items, unreadCount });
}

export async function PATCH(request: Request) {
  const userId = getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Connexion requise." }, { status: 401 });
  }
  const body = (await request.json().catch(() => ({}))) as { ids?: string[]; markAll?: boolean };
  const ids =
    body.markAll || !Array.isArray(body.ids) || body.ids.length === 0 ? undefined : body.ids;
  const updated = await markNotificationsRead(userId, ids);
  const unreadCount = await countUnreadNotifications(userId);
  return NextResponse.json({ updated, unreadCount });
}