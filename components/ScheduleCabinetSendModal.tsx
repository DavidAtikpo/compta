"use client";

import { useEffect, useState } from "react";
import {
  datetimeLocalToIso,
  defaultCabinetScheduleDatetimeLocal,
} from "@/lib/cabinet-schedule-datetime";

export function ScheduleCabinetSendModal({
  open,
  invoiceIds,
  token,
  invoiceCount,
  onClose,
  onSaved,
}: {
  open: boolean;
  invoiceIds: string[];
  token: string | null;
  invoiceCount: number;
  onClose: () => void;
  onSaved: (summary: string) => void;
}) {
  const [enabled, setEnabled] = useState(false);
  const [datetimeLocal, setDatetimeLocal] = useState(defaultCabinetScheduleDatetimeLocal());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setEnabled(true);
    setDatetimeLocal(defaultCabinetScheduleDatetimeLocal());
    setError(null);
    setSaving(false);
  }, [open, invoiceIds.join(",")]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const submit = async (clearOnly: boolean) => {
    if (!token) {
      setError("Connexion requise.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let scheduledSendAt: string | null = null;
      if (!clearOnly) {
        if (enabled) {
          const iso = datetimeLocalToIso(datetimeLocal);
          if (!iso) {
            setError("Choisissez une date et une heure valides.");
            setSaving(false);
            return;
          }
          scheduledSendAt = iso;
        } else {
          scheduledSendAt = null;
        }
      }

      const res = await fetch("/api/invoices/cabinet-schedule", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ invoiceIds, scheduledSendAt }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Erreur ${res.status}`);
        return;
      }
      const n = data.updated ?? invoiceIds.length;
      if (!enabled || clearOnly || !scheduledSendAt) {
        onSaved(n === 1 ? "Planification annulée." : `Planification annulée (${n} factures).`);
      } else {
        const when = new Date(scheduledSendAt).toLocaleString("fr-FR", {
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        });
        onSaved(
          n === 1
            ? `Envoi cabinet planifié le ${when}.`
            : `${n} factures — envoi cabinet planifié le ${when}.`,
        );
      }
      onClose();
    } catch (e) {
      setError((e as Error).message || "Erreur réseau");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end justify-center bg-slate-900/50 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-cabinet-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
          <h2 id="schedule-cabinet-title" className="text-base font-semibold text-slate-900">
            Planifier l’envoi au cabinet
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {invoiceCount === 1
              ? "1 facture"
              : `${invoiceCount} factures`}{" "}
            — envoi automatique à la date choisie, après fin d’extraction.
          </p>
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-800">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={saving}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              <span className="font-medium">Planifier un envoi automatique</span>
              <span className="mt-0.5 block text-xs text-slate-500">
                Décochez pour ne pas planifier (envoi manuel possible plus tard).
              </span>
            </span>
          </label>
          {enabled && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700" htmlFor="cabinet-schedule-at">
                Date et heure
              </label>
              <input
                id="cabinet-schedule-at"
                type="datetime-local"
                value={datetimeLocal}
                onChange={(e) => setDatetimeLocal(e.target.value)}
                disabled={saving}
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
              <p className="mt-1 text-[11px] text-slate-500">Heure de votre appareil.</p>
            </div>
          )}
          {error && <p className="text-xs text-rose-700">{error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            {invoiceIds.length > 0 && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void submit(true)}
                className="rounded-xl border border-rose-200 px-4 py-2.5 text-sm font-medium text-rose-800 hover:bg-rose-50 disabled:opacity-50"
              >
                Effacer la planification
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Fermer
            </button>
            <button
              type="button"
              disabled={saving || (enabled && !datetimeLocal)}
              onClick={() => void submit(false)}
              className="rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
            >
              {saving ? "Enregistrement…" : "Enregistrer"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}