import { PDFDocument } from "pdf-lib";

const A4_W = 595.28;
const A4_H = 841.89;
/** Lisible à l’écran / impression, sans PDF trop lourd (upload mobile). */
const MAX_EDGE = 1920;

/** Images convertibles en PDF via le navigateur (canvas / createImageBitmap). */
export function isInvoicePhotoFile(file: File): boolean {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return false;
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name);
}

function pdfFileName(originalName: string): string {
  const base = originalName.replace(/\.[^./\\]+$/, "").replace(/[^\w.-]+/g, "_") || "facture";
  return `${base}.pdf`;
}

/** Place un JPEG sur une page A4 (portrait ou paysage selon le cliché). */
export async function jpegBytesToPdf(
  jpeg: Uint8Array,
  pixelWidth: number,
  pixelHeight: number,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const image = await pdf.embedJpg(jpeg);
  const portrait = pixelHeight >= pixelWidth;
  const pageW = portrait ? A4_W : A4_H;
  const pageH = portrait ? A4_H : A4_W;
  const fit = Math.min(pageW / pixelWidth, pageH / pixelHeight);
  const drawW = pixelWidth * fit;
  const drawH = pixelHeight * fit;
  const page = pdf.addPage([pageW, pageH]);
  page.drawImage(image, {
    x: (pageW - drawW) / 2,
    y: (pageH - drawH) / 2,
    width: drawW,
    height: drawH,
  });
  return pdf.save();
}

async function fileToJpegBlob(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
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
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Export JPEG vide"))),
        "image/jpeg",
        0.92,
      );
    });
    return { blob, width, height };
  } finally {
    bitmap.close();
  }
}

/** Photo ou scan (JPG, PNG, AVIF, WebP…) → PDF une page, prêt à enregistrer. */
export async function imageFileToPdf(file: File): Promise<File> {
  const { blob, width, height } = await fileToJpegBlob(file);
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const pdfBytes = await jpegBytesToPdf(jpeg, width, height);
  const pdfCopy = new Uint8Array(pdfBytes.byteLength);
  pdfCopy.set(pdfBytes);
  const pdfBlob = new Blob([pdfCopy], { type: "application/pdf" });
  return new File([pdfBlob], pdfFileName(file.name), {
    type: "application/pdf",
    lastModified: Date.now(),
  });
}
