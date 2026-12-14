export const INVOICE_CATEGORY_OPTIONS = [
  "Fournitures bureau",
  "Déplacement / Transport",
  "Repas professionnel",
  "Informatique / Logiciel",
  "Téléphone / Internet",
  "Loyer / Bureau",
  "Formation",
  "Publicité / Marketing",
  "Assurance",
  "Honoraires / Sous-traitance",
  "Matériel / Équipement",
  "Autre",
] as const;

export const CURRENCY_OPTIONS = [
  { code: "EUR", label: "Euro (€)", symbol: "€" },
  { code: "GBP", label: "Livre sterling (£)", symbol: "£" },
  { code: "USD", label: "Dollar américain ($)", symbol: "$" },
  { code: "CNY", label: "Yuan chinois (¥)", symbol: "¥" },
  { code: "GHS", label: "Cédi ghanéen (₵)", symbol: "₵" },
  { code: "XAF", label: "Franc CFA CEMAC (XAF)", symbol: "FCFA" },
  { code: "XOF", label: "Franc CFA UEMOA (XOF)", symbol: "FCFA" },
] as const;

export function currencySymbol(code: string | null | undefined): string {
  const found = CURRENCY_OPTIONS.find((c) => c.code === (code ?? "EUR"));
  return found?.symbol ?? "€";
}

export type UploadedDraftUrl = { key: string; name: string; url: string };

export type DraftFilePhase = "uploading" | "uploaded" | "registering" | "saved" | "error";

export function invoiceDraftFileKey(file: File): string {
  return `${file.name}__${file.size}__${file.lastModified}`;
}

export function findUploadedDraftUrl(file: File, urls: UploadedDraftUrl[]): string | null {
  return urls.find((u) => u.key === invoiceDraftFileKey(file))?.url ?? null;
}

export function remapDraftFileKey<T>(
  state: Record<string, T>,
  oldKey: string,
  newKey: string,
): Record<string, T> {
  if (oldKey === newKey || !(oldKey in state)) return state;
  const next = { ...state };
  next[newKey] = state[oldKey]!;
  delete next[oldKey];
  return next;
}

export function isDraftImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(file.name);
}

export function isDraftSupportedFile(file: File): boolean {
  return file.type === "application/pdf" || isDraftImageFile(file);
}

export const PENDING_EXTRACTION_STORAGE_KEY = "compta-pending-extraction";

export type PendingExtractionPayload = {
  items: Array<{ id: string; label: string }>;
};