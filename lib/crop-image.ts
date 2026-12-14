import type { Area } from "react-easy-crop";
import { sanitizeInvoiceFileName } from "@/lib/invoice-file-name";

/** Dimensions affichées (orientation EXIF appliquée), pour caler le cadre de recadrage. */
export function loadImageDimensions(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => {
      resolve({
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    });
    image.addEventListener("error", (err) => reject(err));
    image.src = src;
  });
}

/**
 * Découpe la zone `pixelCrop` dans l’image et renvoie un fichier (JPEG ou PNG).
 * Utilise createImageBitmap + orientation EXIF pour coller à ce que voit le recadreur.
 */
export async function getCroppedImageFile(
  imageSrc: string,
  pixelCrop: Area,
  originalName: string,
  mimeType: string,
  quality = 0.9,
): Promise<File> {
  const blob = await fetch(imageSrc).then((r) => r.blob());
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    const canvas = document.createElement("canvas");
    const w = Math.max(1, Math.round(pixelCrop.width));
    const h = Math.max(1, Math.round(pixelCrop.height));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D indisponible");

    ctx.drawImage(
      bitmap,
      pixelCrop.x,
      pixelCrop.y,
      pixelCrop.width,
      pixelCrop.height,
      0,
      0,
      w,
      h,
    );

    const outMime = mimeType.includes("png") ? "image/png" : "image/jpeg";
    const outBlob: Blob | null = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), outMime, outMime === "image/jpeg" ? quality : undefined),
    );
    if (!outBlob) throw new Error("Export image vide");

    const ext = outMime === "image/png" ? "png" : "jpg";
    let name = sanitizeInvoiceFileName(originalName) || "photo";
    if (!/\.[a-z0-9]+$/i.test(name)) name = `${name}.${ext}`;
    return new File([outBlob], name, { type: outMime });
  } finally {
    bitmap.close();
  }
}