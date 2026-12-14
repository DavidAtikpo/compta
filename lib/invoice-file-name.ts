/** Nettoie un nom de fichier pour stockage / affichage. */
export function sanitizeInvoiceFileName(input: string): string {
  return input
    .trim()
    .replace(/[/\\?%*:|"<>]/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 160);
}

export function extensionFromFile(file: File): string {
  const fromName = file.name.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase();
  if (fromName) return fromName;
  if (file.type === "image/png") return ".png";
  if (file.type === "image/webp") return ".webp";
  if (file.type === "image/avif") return ".avif";
  if (file.type === "application/pdf") return ".pdf";
  return ".jpg";
}

function looksLikeOpaqueUploadName(stripped: string): boolean {
  if (!stripped || stripped.length < 6) return true;
  if (/^(IMG_|PXL_|MVIMG|DSC|WP_|image\d*$)/i.test(stripped)) return true;
  if (stripped.length > 48 && /[a-f0-9]{16,}/i.test(stripped)) return true;
  if (/^[\d_a-f-]{32,}$/i.test(stripped)) return true;
  return false;
}

/** Nom par défaut plus lisible que IMG_xxxx ou noms Cloudinary / upload opaque. */
export function defaultInvoicePhotoBaseName(file: File): string {
  const stripped = file.name.replace(/\.[^.]+$/, "").trim();
  if (stripped && !looksLikeOpaqueUploadName(stripped)) {
    return stripped;
  }
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Facture ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Retourne un nouveau File avec le nom demandé (extension conservée si absente). */
export function fileWithDisplayName(file: File, rawName: string): File {
  const safe = sanitizeInvoiceFileName(rawName);
  if (!safe) return file;
  const ext = extensionFromFile(file);
  let name = safe;
  if (!/\.[a-z0-9]+$/i.test(name)) name += ext;
  if (name === file.name) return file;
  return new File([file], name, {
    type: file.type || "image/jpeg",
    lastModified: file.lastModified,
  });
}