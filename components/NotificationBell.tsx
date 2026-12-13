"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

type NotificationItem = {
  id: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("compta-token");
}

function formatWhen(iso: string): string {
  try {
    return new Intl.DateTimeFormat("fr-FR", {
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setItems([]);
      setUnreadCount(0);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/notifications?limit=20", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setItems(Array.isArray(data.items) ? data.items : []);
        setUnreadCount(Number(data.unreadCount ?? 0));
      }
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchNotifications();
    const id = window.setInterval(() => void fetchNotifications(), 60_000);
    const onFocus = () => void fetchNotifications();
    window.addEventListener("focus", onFocus);
    window.addEventListener("compta-profile-updated", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("compta-profile-updated", onFocus);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const markAllRead = async () => {
    const token = getToken();
    if (!token) return;
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ markAll: true }),
    });
    await fetchNotifications();
  };

  const toggleOpen = () => {
    setOpen((v) => !v);
    if (!open) void fetchNotifications();
  };

  const badge = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        onClick={toggleOpen}
        className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-600 shadow-sm transition hover:bg-slate-50"
        title="Notifications"
        aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} non lues` : ""}`}
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M18 8a6 6 0 10-12 0c0 7-3 7-3 7h18s-3 0-3-7" />
          <path d="M13.73 21a2 2 0 01-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 min-w-[1.1rem] rounded-full bg-indigo-600 px-1 text-center text-[10px] font-bold leading-4 text-white">
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-[min(100vw-1.5rem,22rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <p className="text-sm font-semibold text-slate-900">Notifications</p>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="text-xs font-medium text-indigo-700 hover:underline"
              >
                Tout marquer lu
              </button>
            )}
          </div>
          <ul className="max-h-80 overflow-y-auto">
            {loading && items.length === 0 && (
              <li className="px-3 py-4 text-center text-xs text-slate-500">Chargement…</li>
            )}
            {!loading && items.length === 0 && (
              <li className="px-3 py-4 text-center text-xs text-slate-500">Aucune notification.</li>
            )}
            {items.map((n) => (
              <li
                key={n.id}
                className={`border-b border-slate-50 px-3 py-2.5 last:border-0 ${
                  n.readAt ? "bg-white" : "bg-indigo-50/40"
                }`}
              >
                <p className="text-xs font-semibold text-slate-900">{n.title}</p>
                <p className="mt-0.5 text-xs text-slate-600">{n.body}</p>
                <p className="mt-1 text-[10px] text-slate-400">{formatWhen(n.createdAt)}</p>
              </li>
            ))}
          </ul>
          <div className="border-t border-slate-100 px-3 py-2">
            <Link
              href="/settings?tab=cabinets"
              onClick={() => setOpen(false)}
              className="text-xs font-medium text-indigo-700 hover:underline"
            >
              Planification envoi cabinet →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}