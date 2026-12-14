"use client";

import { useEffect, useState } from "react";
import {
  defaultInvoicePhotoBaseName,
  extensionFromFile,
  fileWithDisplayName,
  sanitizeInvoiceFileName,
} from "@/lib/invoice-file-name";

export type InvoicePieceConfirmModalProps = {
  open: boolean;
  file: File | null;
  /** Aperçu image/PDF (object URL) — révoqué par le parent à la fermeture. */
  previewUrl?: string | null;
  moreCount?: number;
  onCancel: () => void;
  onConfirm: (renamed: File) => void | Promise<void>;
};

function resolveDisplayName(file: File, displayName: string): string {
  const ext = extensionFromFile(file);
  const base = displayName.trim() || defaultInvoicePhotoBaseName(file);
  return /\.[a-z0-9]+$/i.test(base) ? base : `${base}${ext}`;
}

/** Popup après photo / fichier : modifier le nom ou valider tel quel. */
export function InvoiceDraftFileNameModal({
  open,
  file,
  previewUrl = null,
  moreCount = 0,
  onCancel,
  onConfirm,
}: InvoicePieceConfirmModalProps) {
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    if (!open || !file) return;
    setDisplayName(defaultInvoicePhotoBaseName(file));
    setBusy(false);
    setErr("");
    setPreviewOpen(false);
  }, [open, file]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (previewOpen) setPreviewOpen(false);
        else if (!busy) onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel, busy, previewOpen]);

  const handleConfirm = async () => {
    if (!file) return;
    const safe = sanitizeInvoiceFileName(displayName);
    if (!safe) {
      setErr("Indiquez un nom pour la pièce.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const renamed = fileWithDisplayName(file, resolveDisplayName(file, safe));
      await onConfirm(renamed);
    } catch (e) {
      setErr((e as Error).message || "Impossible d’ajouter la pièce.");
    } finally {
      setBusy(false);
    }
  };

  if (!open || !file) return null;

  const ext = extensionFromFile(file);
  const isPdf = file.type === "application/pdf" || ext === ".pdf";
  const isImg = file.type.startsWith("image/");

  return (
    <>
      <div
        className="fixed inset-0 z-[75] flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="piece-confirm-title"
      >
        <div className="flex max-h-[min(92dvh,720px)] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
          <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-5">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">Étape 1</p>
              <h2 id="piece-confirm-title" className="mt-0.5 text-lg font-semibold tracking-tight text-slate-900">
                Nom de la pièce
              </h2>
            </div>
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 disabled:opacity-50"
            >
              Ignorer
            </button>
          </div>
          {moreCount > 0 && (
            <p className="px-5 pb-2 text-xs text-slate-500">
              {moreCount} autre{moreCount > 1 ? "s" : ""} pièce{moreCount > 1 ? "s" : ""} ensuite
            </p>
          )}

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-2">
            <button
              type="button"
              onClick={() => previewUrl && setPreviewOpen(true)}
              disabled={!previewUrl}
              className="flex h-44 w-full items-center justify-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 disabled:cursor-default"
            >
              {previewUrl && isImg ? (
                <img src={previewUrl} alt="" className="h-full w-full object-contain" />
              ) : (
                <span className="flex flex-col items-center gap-1 text-slate-500">
                  <span className="text-2xl font-semibold tracking-tight text-slate-700">{isPdf ? "PDF" : "IMG"}</span>
                  <span className="text-xs">Appuyer pour l’aperçu</span>
                </span>
              )}
            </button>

            <div>
              <label htmlFor="draft-file-display-name" className="mb-1.5 block text-xs font-medium text-slate-600">
                Libellé affiché
              </label>
              <input
                id="draft-file-display-name"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                disabled={busy}
                autoComplete="off"
                autoFocus
                placeholder="Ex. Fournisseur — janvier 2026"
                className="w-full rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-base font-medium text-slate-900 shadow-sm outline-none ring-indigo-200 placeholder:font-normal placeholder:text-slate-400 focus:border-indigo-400 focus:ring-4"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !busy) void handleConfirm();
                }}
              />
              <p className="mt-2 text-xs text-slate-500">
                Laissez tel quel ou modifiez. L’extension {ext} est ajoutée si besoin.
              </p>
            </div>
            {err && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-center text-xs text-rose-800">{err}</p>
            )}
          </div>

          <div className="border-t border-slate-100 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={busy}
              className="w-full rounded-2xl bg-slate-900 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? "Ajout…" : "Continuer"}
            </button>
          </div>
        </div>
      </div>

      {previewOpen && previewUrl && (
        <div className="fixed inset-0 z-[80] flex flex-col bg-slate-900/90">
          <div className="flex shrink-0 items-center justify-between border-b border-slate-700 px-4 py-2">
            <p className="truncate text-xs font-medium text-white">{displayName || file.name}</p>
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              className="rounded-lg px-2 py-1 text-xs text-slate-200 hover:bg-white/10"
            >
              Fermer
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
            {isPdf ? (
              <iframe src={previewUrl} title="Aperçu PDF" className="h-full w-full max-w-3xl rounded-lg bg-white" />
            ) : (
              <img
                src={previewUrl}
                alt=""
                className="max-h-full max-w-full object-contain"
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}