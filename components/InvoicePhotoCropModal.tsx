"use client";

import { useCallback, useEffect, useState } from "react";
import Cropper from "react-easy-crop";
import type { Area } from "react-easy-crop";
import { getCroppedImageFile, loadImageDimensions } from "@/lib/crop-image";
import { defaultInvoicePhotoBaseName } from "@/lib/invoice-file-name";
import "react-easy-crop/react-easy-crop.css";

type InvoicePhotoCropModalProps = {
  open: boolean;
  imageSrc: string | null;
  sourceFile: File | null;
  /** Nombre de pièces encore en attente après celle-ci (file d’import). */
  moreCount?: number;
  onCancel: () => void;
  onConfirm: (croppedFile: File) => void | Promise<void>;
};

const FULL_IMAGE_CROP: Area = { x: 0, y: 0, width: 100, height: 100 };

function mediaFitZoom(mediaSize: {
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
}): number {
  return mediaSize.width > mediaSize.height
    ? mediaSize.width / mediaSize.naturalWidth
    : mediaSize.height / mediaSize.naturalHeight;
}

export function InvoicePhotoCropModal({
  open,
  imageSrc,
  sourceFile,
  moreCount = 0,
  onCancel,
  onConfirm,
}: InvoicePhotoCropModalProps) {
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [aspect, setAspect] = useState(3 / 4);
  const [minZoom, setMinZoom] = useState(0.15);
  const [cropperReady, setCropperReady] = useState(false);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<Area | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!open || !imageSrc) {
      setCropperReady(false);
      return;
    }
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCroppedAreaPixels(null);
    setErr("");
    setBusy(false);
    setCropperReady(false);

    let cancelled = false;
    void loadImageDimensions(imageSrc).then(({ width, height }) => {
      if (cancelled || width < 1 || height < 1) return;
      setAspect(width / height);
      setCropperReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [open, imageSrc, sourceFile]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  const onCropAreaChange = useCallback((_a: Area, pixels: Area) => {
    setCroppedAreaPixels(pixels);
  }, []);

  const onMediaLoaded = useCallback((mediaSize: { width: number; height: number; naturalWidth: number; naturalHeight: number }) => {
    const fitZoom = mediaFitZoom(mediaSize);
    const safeMin = Math.max(0.15, Math.min(1, fitZoom * 0.98));
    setMinZoom(safeMin);
    setZoom(safeMin);
    setCrop({ x: 0, y: 0 });
  }, []);

  const tempOutputName = useCallback(() => {
    if (!sourceFile) return "photo.jpg";
    const ext = sourceFile.name.match(/\.[a-z0-9]+$/i)?.[0] ?? ".jpg";
    const base = defaultInvoicePhotoBaseName(sourceFile);
    return `${base}${ext}`;
  }, [sourceFile]);

  const handleConfirm = async () => {
    if (!imageSrc || !sourceFile || !croppedAreaPixels) {
      setErr("Ajustez légèrement le cadrage puis réessayez.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const out = await getCroppedImageFile(
        imageSrc,
        croppedAreaPixels,
        tempOutputName(),
        sourceFile.type || "image/jpeg",
      );
      await onConfirm(out);
    } catch (e) {
      setErr((e as Error).message || "Recadrage impossible.");
    } finally {
      setBusy(false);
    }
  };

  const handleUseFullPhoto = async () => {
    if (!sourceFile) return;
    setBusy(true);
    setErr("");
    try {
      await onConfirm(sourceFile);
    } catch (e) {
      setErr((e as Error).message || "Impossible d’utiliser la photo.");
    } finally {
      setBusy(false);
    }
  };

  if (!open || !imageSrc) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex h-dvh max-h-dvh flex-col bg-slate-950/95 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="crop-modal-title"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-700 px-3 py-2.5 sm:px-4">
        <div>
          <h2 id="crop-modal-title" className="text-sm font-semibold text-white sm:text-base">
            Recadrer la photo
          </h2>
          {moreCount > 0 && (
            <p className="mt-0.5 text-[11px] text-slate-400">
              {moreCount} autre{moreCount > 1 ? "s" : ""} pièce{moreCount > 1 ? "s" : ""} à traiter ensuite
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-lg px-2 py-1 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
        >
          Annuler
        </button>
      </div>

      <p className="shrink-0 px-4 py-2 text-center text-xs text-slate-400">
        Zoomez pour rogner, ou gardez la photo entière.
      </p>

      <div className="relative min-h-[min(68dvh,620px)] w-full flex-1 sm:min-h-0 sm:flex-1 sm:max-h-[min(58vh,560px)]">
        {!cropperReady ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-400">
            Chargement de l’image…
          </div>
        ) : (
          <Cropper
            key={imageSrc}
            image={imageSrc}
            crop={crop}
            zoom={zoom}
            rotation={0}
            aspect={aspect}
            minZoom={minZoom}
            maxZoom={5}
            zoomSpeed={0.45}
            onCropChange={setCrop}
            onZoomChange={setZoom}
            onCropComplete={onCropAreaChange}
            onCropAreaChange={onCropAreaChange}
            onMediaLoaded={onMediaLoaded}
            initialCroppedAreaPercentages={FULL_IMAGE_CROP}
            cropShape="rect"
            showGrid
            restrictPosition={false}
            objectFit="contain"
            style={{
              containerStyle: {
                width: "100%",
                height: "100%",
                position: "relative",
              },
            }}
          />
        )}
      </div>

      <div className="shrink-0 space-y-2 border-t border-slate-700 bg-slate-900 px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:px-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-slate-500">
            Zoom
          </span>
          <input
            type="range"
            min={minZoom}
            max={5}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            className="min-w-0 flex-1 accent-white"
          />
          <span className="w-8 shrink-0 text-right text-[10px] text-slate-500">
            {zoom.toFixed(1)}×
          </span>
        </div>
        {err && <p className="text-center text-[11px] text-amber-300">{err}</p>}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={() => void handleUseFullPhoto()}
            disabled={busy || !sourceFile}
            className="rounded-2xl border border-slate-600 py-3 text-sm font-semibold text-white transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Photo entière
          </button>
          <button
            type="button"
            onClick={() => void handleConfirm()}
            disabled={busy || !croppedAreaPixels}
            className="rounded-2xl bg-white py-3 text-sm font-bold text-slate-900 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "…" : "Continuer"}
          </button>
        </div>
      </div>
    </div>
  );
}