"use client";

import type { Worker } from "tesseract.js";

/**
 * OCR navigateur (Tesseract) — optionnel, en secours avant l’extraction serveur.
 * Worker réutilisé + image réduite pour limiter les attentes (surtout mobile).
 */

const OCR_MAX_EDGE = 1600;
const OCR_MAX_BYTES = 12 * 1024 * 1024;

let workerPromise: Promise<Worker> | null = null;

async function getOcrWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      return createWorker("fra", 1, { logger: () => {} });
    })();
  }
  return workerPromise;
}

async function fileToOcrBlob(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, OCR_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas indisponible");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Export OCR vide"))),
        "image/jpeg",
        0.88,
      );
    });
  } finally {
    bitmap.close();
  }
}

export async function ocrImageFileInBrowser(file: File): Promise<string | null> {
  if (typeof window === "undefined") return null;
  if (!file.type.startsWith("image/") && !/\.(jpe?g|png|webp|gif)$/i.test(file.name)) {
    return null;
  }
  if (file.size > OCR_MAX_BYTES) return null;

  try {
    const blob = await fileToOcrBlob(file);
    const worker = await getOcrWorker();
    const {
      data: { text },
    } = await worker.recognize(blob);
    const out = String(text || "").trim();
    return out.length >= 8 ? out : null;
  } catch (e) {
    console.warn("Client OCR:", (e as Error).message);
    return null;
  }
}