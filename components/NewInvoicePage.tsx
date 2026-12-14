"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { InvoiceDraftFileNameModal } from "@/components/InvoiceDraftFileNameModal";
import { InvoicePhotoCropModal } from "@/components/InvoicePhotoCropModal";
import { UploadRingSpinner } from "@/components/UploadRingSpinner";
import {
  IMAP_REGION_OPTIONS_SORTED,
  imapCountryFilterMatch,
  regionDisplayLabel,
} from "@/lib/country-regions";
import { imageFileToPdf, isInvoicePhotoFile } from "@/lib/image-to-pdf";
import { ocrImageFileInBrowser } from "@/lib/client-ocr";
import { fileWithDisplayName, sanitizeInvoiceFileName } from "@/lib/invoice-file-name";
import { isOcrTextLooselyUsable, isOcrTextQualityGood } from "@/lib/ocr-quality";
import {
  CURRENCY_OPTIONS,
  INVOICE_CATEGORY_OPTIONS,
  PENDING_EXTRACTION_STORAGE_KEY,
  currencySymbol,
  findUploadedDraftUrl,
  invoiceDraftFileKey,
  isDraftImageFile,
  isDraftSupportedFile,
  remapDraftFileKey,
  type DraftFilePhase,
  type PendingExtractionPayload,
  type UploadedDraftUrl,
} from "@/lib/invoice-draft";
import { isCabinetFeatureEnabledClient } from "@/lib/cabinet-feature";
import {
  datetimeLocalToIso,
  defaultCabinetScheduleDatetimeLocal,
} from "@/lib/cabinet-schedule-datetime";

type StructureRow = { id: string; name: string; region: string; type: string; siret: string | null };

function isLikelyImagePreviewUrl(url: string): boolean {
  const u = url.toLowerCase();
  if (/\.pdf(\?|#|$|\/)/i.test(u)) return false;
  if (u.includes("/raw/upload/")) return false;
  if (u.includes("/image/upload/") || u.includes("/image/authenticated/") || u.includes("/image/private/"))
    return true;
  if (u.includes("cloudinary.com") && u.includes("/image/")) return true;
  if (/\.(jpe?g|png|gif|webp|bmp|heic|heif)(\?|#|$|\/)/i.test(u)) return true;
  return false;
}

function isLikelyPdfPreview(title: string, url: string): boolean {
  const t = title.toLowerCase();
  const u = url.toLowerCase();
  return t.endsWith(".pdf") || /\.pdf(\?|#|$|\/)/i.test(u);
}

const inputClass =
  "w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 shadow-sm focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-200 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70";

const labelClass = "mb-1.5 block text-xs font-medium text-slate-700";

function draftPhaseBadge(phase?: DraftFilePhase, error?: string): { label: string; tone: string } {
  switch (phase) {
    case "uploading":
      return { label: "Envoi en cours…", tone: "bg-amber-100 text-amber-900" };
    case "uploaded":
      return { label: "Prêt à enregistrer", tone: "bg-emerald-100 text-emerald-800" };
    case "registering":
      return { label: "Enregistrement…", tone: "bg-blue-100 text-blue-900" };
    case "saved":
      return { label: "Enregistré", tone: "bg-slate-200 text-slate-800" };
    case "error":
      return { label: error ? `Erreur : ${error}` : "Erreur", tone: "bg-rose-100 text-rose-800" };
    default:
      return { label: "En attente", tone: "bg-slate-100 text-slate-600" };
  }
}

function SectionCard({
  step,
  title,
  description,
  children,
}: {
  step?: number;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3 sm:px-5">
        <div className="flex items-start gap-3">
          {step != null && (
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white">
              {step}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-slate-500">{description}</p>}
          </div>
        </div>
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function NewInvoicePage() {
  const router = useRouter();
  const cabinetFeatureOn = isCabinetFeatureEnabledClient();
  const [token, setToken] = useState<string | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [region, setRegion] = useState("france");
  const [invoiceType, setInvoiceType] = useState<"achat" | "vente">("achat");
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [selectedStructureId, setSelectedStructureId] = useState("");
  const [structures, setStructures] = useState<StructureRow[]>([]);
  const [showCreateStructureInline, setShowCreateStructureInline] = useState(false);
  const [newStructureInline, setNewStructureInline] = useState({
    name: "",
    type: "EURL / SASU",
    siret: "",
  });
  const [savingStructureInline, setSavingStructureInline] = useState(false);
  const [structureInlineMsg, setStructureInlineMsg] = useState("");
  const [accountantMessage, setAccountantMessage] = useState("");
  const [ocrStatus, setOcrStatus] = useState("");
  const [uploadedUrls, setUploadedUrls] = useState<UploadedDraftUrl[]>([]);
  const [clientOcrByFileKey, setClientOcrByFileKey] = useState<Record<string, string>>({});
  const [fileProgress, setFileProgress] = useState<Record<string, { phase: DraftFilePhase; error?: string }>>({});
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState("");
  const [draftUploading, setDraftUploading] = useState(false);
  const [draftUploadMessage, setDraftUploadMessage] = useState("");
  const [currentUploadingFileName, setCurrentUploadingFileName] = useState<string | null>(null);
  const [createCountryFilter, setCreateCountryFilter] = useState("");
  const [showCreateCountryPicker, setShowCreateCountryPicker] = useState(false);
  const [showOptionalInvoiceFields, setShowOptionalInvoiceFields] = useState(false);
  const [cabinetScheduleEnabled, setCabinetScheduleEnabled] = useState(false);
  const [cabinetScheduleLocal, setCabinetScheduleLocal] = useState(defaultCabinetScheduleDatetimeLocal);
  const [namedHold, setNamedHold] = useState<File[]>([]);
  const [cabinetPlanOpen, setCabinetPlanOpen] = useState(false);
  const [photoCrop, setPhotoCrop] = useState<{ src: string; file: File } | null>(null);
  const [pieceConfirm, setPieceConfirm] = useState<{ file: File; previewUrl: string | null } | null>(
    null,
  );
  const [importQueue, setImportQueue] = useState<File[]>([]);
  const [renameReadyBatch, setRenameReadyBatch] = useState<File[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("Aperçu");
  const [previewImageMode, setPreviewImageMode] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.localStorage.getItem("compta-token");
    setToken(t);
    const v = window.localStorage.getItem("compta-default-invoice-region");
    if (v?.trim()) setRegion(v.trim().toLowerCase());
  }, []);

  const loadStructures = useCallback(async () => {
    try {
      const t = token ?? window.localStorage.getItem("compta-token");
      const res = await fetch("/api/structures", {
        headers: t ? { Authorization: `Bearer ${t}` } : {},
      });
      if (!res.ok) return;
      const data = (await res.json()) as StructureRow[];
      setStructures(Array.isArray(data) ? data : []);
    } catch {
      /* silent */
    }
  }, [token]);

  useEffect(() => {
    void loadStructures();
  }, [loadStructures]);

  useEffect(() => {
    if (!selectedStructureId) return;
    const existsInRegion = structures.some((s) => s.id === selectedStructureId && s.region === region);
    if (!existsInRegion) setSelectedStructureId("");
  }, [region, structures, selectedStructureId]);

  const structuresForRegion = useMemo(
    () => structures.filter((s) => s.region === region),
    [structures, region],
  );

  const draftAllOnCloudinary =
    files.length > 0 && files.every((f) => uploadedUrls.some((u) => u.key === invoiceDraftFileKey(f)));
  const draftSavedCount = files.filter((f) => fileProgress[invoiceDraftFileKey(f)]?.phase === "saved").length;

  const uploadToCloudinary = async (file: File): Promise<{ url: string } | { error: string }> => {
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.error || `Erreur ${res.status}` };
      if (!data.url) return { error: "URL manquante dans la réponse Cloudinary" };
      return { url: data.url };
    } catch (e) {
      return { error: (e as Error).message || "Erreur réseau" };
    }
  };

  const handleFiles = async (newFiles: File[]) => {
    if (newFiles.length === 0) return;
    const validFiles = newFiles.filter(isDraftSupportedFile);
    const rejected = newFiles.filter((f) => !isDraftSupportedFile(f));
    if (validFiles.length === 0) {
      setUploadResult(`Fichiers non supportés : ${rejected.map((f) => f.name).join(", ")}. Acceptés : images et PDF.`);
      return;
    }
    setDraftUploading(true);
    setDraftUploadMessage("Préparation…");
    setCurrentUploadingFileName(null);
    try {
      const prepared: File[] = [];
      const ocrSources = new Map<string, File>();
      const convertErrors: string[] = [];
      for (const file of validFiles) {
        if (!isInvoicePhotoFile(file)) {
          prepared.push(file);
          continue;
        }
        setCurrentUploadingFileName(file.name);
        setDraftUploadMessage("Conversion en PDF…");
        setOcrStatus(`Conversion en PDF : ${file.name}`);
        try {
          const pdf = await imageFileToPdf(file);
          const pdfNamed = fileWithDisplayName(
            pdf,
            file.name.replace(/\.[^.]+$/i, ".pdf"),
          );
          prepared.push(pdfNamed);
          ocrSources.set(invoiceDraftFileKey(pdf), file);
        } catch (e) {
          convertErrors.push(`${file.name} : ${(e as Error).message || "conversion PDF impossible"}`);
        }
      }
      if (prepared.length === 0) {
        setUploadResult(`Conversion PDF impossible : ${convertErrors.join(" | ")}`);
        setOcrStatus("");
        return;
      }

      setFiles((prev) => [...prev, ...prepared]);
      setUploadResult("");
      setOcrStatus("Traitement en cours…");
      setFileProgress((prev) => {
        const next = { ...prev };
        for (const file of prepared) next[invoiceDraftFileKey(file)] = { phase: "uploading" };
        return next;
      });
      setDraftUploadMessage("Enregistrement sécurisé sur Cloudinary…");
      const urls: UploadedDraftUrl[] = [];
      const uploadErrors: string[] = [...convertErrors];
      for (let ui = 0; ui < prepared.length; ui++) {
        const file = prepared[ui]!;
        const key = invoiceDraftFileKey(file);
        setCurrentUploadingFileName(file.name);
        setOcrStatus(`Upload Cloudinary ${ui + 1}/${prepared.length} : ${file.name}`);
        const result = await uploadToCloudinary(file);
        if ("url" in result) {
          urls.push({ key, name: file.name, url: result.url });
          setFileProgress((prev) => ({ ...prev, [key]: { phase: "uploaded" } }));
          const ocrSource = ocrSources.get(key);
          if (ocrSource) {
            void (async () => {
              try {
                const text = await ocrImageFileInBrowser(ocrSource);
                if (text && (isOcrTextQualityGood(text) || isOcrTextLooselyUsable(text))) {
                  setClientOcrByFileKey((prev) => ({ ...prev, [key]: text }));
                }
              } catch {
                /* optional */
              }
            })();
          }
        } else {
          uploadErrors.push(`${file.name} : ${result.error}`);
          setFileProgress((prev) => ({
            ...prev,
            [key]: { phase: "error", error: result.error },
          }));
        }
      }
      setCurrentUploadingFileName(null);
      setUploadedUrls((prev) => [...prev, ...urls]);
      if (uploadErrors.length > 0) {
        setUploadResult(`⚠️ ${uploadErrors.join(" | ")}`);
        setOcrStatus(`${urls.length}/${prepared.length} fichier(s) sur Cloudinary.`);
      } else {
        setOcrStatus(
          `✓ ${urls.length} pièce(s) sur Cloudinary. Vous pouvez enregistrer — extraction sur la liste ensuite.`,
        );
      }
    } finally {
      setDraftUploading(false);
      setCurrentUploadingFileName(null);
      setDraftUploadMessage("");
    }
  };

  const enqueueImportFiles = (raw: File[]) => {
    if (raw.length === 0) return;
    const validFiles = raw.filter(isDraftSupportedFile);
    const rejected = raw.filter((f) => !isDraftSupportedFile(f));
    if (validFiles.length === 0) {
      setUploadResult(
        `Fichiers non supportés : ${rejected.map((f) => f.name).join(", ")}. Acceptés : images et PDF.`,
      );
      return;
    }
    if (rejected.length > 0) {
      setUploadResult(`Certains fichiers ignorés : ${rejected.map((f) => f.name).join(", ")}.`);
    } else {
      setUploadResult("");
    }
    setImportQueue((q) => [...q, ...validFiles]);
  };

  useEffect(() => {
    if (photoCrop || pieceConfirm || cabinetPlanOpen) return;
    if (importQueue.length > 0) {
      const next = importQueue[0]!;
      setImportQueue((q) => q.slice(1));
      if (isDraftImageFile(next)) {
        setPhotoCrop({ src: URL.createObjectURL(next), file: next });
      } else {
        setPieceConfirm({ file: next, previewUrl: URL.createObjectURL(next) });
      }
      return;
    }
    if (cabinetFeatureOn && namedHold.length > 0) {
      setCabinetScheduleEnabled(true);
      setCabinetPlanOpen(true);
      return;
    }
    if (renameReadyBatch.length > 0 && !draftUploading) {
      const batch = renameReadyBatch;
      setRenameReadyBatch([]);
      void handleFiles(batch);
    }
  }, [importQueue, photoCrop, pieceConfirm, cabinetPlanOpen, namedHold.length, cabinetFeatureOn, renameReadyBatch, draftUploading]);

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      enqueueImportFiles(Array.from(e.target.files));
    }
    e.target.value = "";
  };

  const handleCameraInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    enqueueImportFiles([file]);
  };

  const cancelPhotoCrop = () => {
    if (photoCrop?.src) URL.revokeObjectURL(photoCrop.src);
    setPhotoCrop(null);
  };

  const confirmPhotoCrop = async (cropped: File) => {
    if (photoCrop?.src) URL.revokeObjectURL(photoCrop.src);
    setPhotoCrop(null);
    setPieceConfirm({ file: cropped, previewUrl: URL.createObjectURL(cropped) });
  };

  const cancelPieceConfirm = () => {
    if (pieceConfirm?.previewUrl) URL.revokeObjectURL(pieceConfirm.previewUrl);
    setPieceConfirm(null);
  };

  const confirmPieceConfirm = async (renamed: File) => {
    if (pieceConfirm?.previewUrl) URL.revokeObjectURL(pieceConfirm.previewUrl);
    setPieceConfirm(null);
    if (cabinetFeatureOn) {
      setNamedHold((h) => [...h, renamed]);
    } else {
      setRenameReadyBatch((b) => [...b, renamed]);
    }
  };

  const confirmCabinetPlan = () => {
    if (cabinetScheduleEnabled && !datetimeLocalToIso(cabinetScheduleLocal)) {
      setUploadResult("Date d’envoi cabinet invalide.");
      return;
    }
    const batch = namedHold;
    setNamedHold([]);
    setCabinetPlanOpen(false);
    setRenameReadyBatch(batch);
  };

  const handleRenameDraftFile = (index: number, rawName: string) => {
    const file = files[index];
    if (!file) return;
    const trimmed = sanitizeInvoiceFileName(rawName);
    if (!trimmed) return;
    const renamed = fileWithDisplayName(file, trimmed);
    if (renamed.name === file.name) return;
    const oldKey = invoiceDraftFileKey(file);
    const newKey = invoiceDraftFileKey(renamed);
    const progress = fileProgress[oldKey];
    if (progress?.phase === "saved" || progress?.phase === "registering") return;
    setFiles((prev) => prev.map((f, i) => (i === index ? renamed : f)));
    setUploadedUrls((prev) =>
      prev.map((u) => (u.key === oldKey ? { ...u, key: newKey, name: renamed.name } : u)),
    );
    setFileProgress((prev) => remapDraftFileKey(prev, oldKey, newKey));
    setClientOcrByFileKey((prev) => remapDraftFileKey(prev, oldKey, newKey));
  };

  const handleDeleteFile = (index: number) => {
    const removed = files[index];
    if (!removed) return;
    const key = invoiceDraftFileKey(removed);
    setFiles((prev) => prev.filter((_, i) => i !== index));
    setUploadedUrls((prev) => prev.filter((u) => u.key !== key));
    setFileProgress((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setClientOcrByFileKey((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleCreateStructureInline = async () => {
    if (!newStructureInline.name.trim()) return;
    setSavingStructureInline(true);
    setStructureInlineMsg("");
    try {
      const t = token ?? window.localStorage.getItem("compta-token");
      const res = await fetch("/api/structures", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({
          name: newStructureInline.name.trim(),
          region,
          type: newStructureInline.type.trim() || "EURL / SASU",
          siret: newStructureInline.siret.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStructureInlineMsg(typeof data.error === "string" ? data.error : "Erreur création structure.");
        return;
      }
      const createdId = typeof data.id === "string" ? data.id : "";
      await loadStructures();
      if (createdId) setSelectedStructureId(createdId);
      setNewStructureInline({ name: "", type: "EURL / SASU", siret: "" });
      setShowCreateStructureInline(false);
      setStructureInlineMsg("Structure créée.");
      setTimeout(() => setStructureInlineMsg(""), 3000);
    } catch {
      setStructureInlineMsg("Erreur réseau.");
    } finally {
      setSavingStructureInline(false);
    }
  };

  const openDraftPreview = (url: string, title: string, isImage: boolean) => {
    setPreviewTitle(title);
    setPreviewUrl(url);
    setPreviewImageMode(isImage);
    setPreviewOpen(true);
  };

  const closePreview = () => {
    setPreviewOpen(false);
    setPreviewUrl(null);
    setPreviewImageMode(false);
  };

  const downloadDraftFromCloudinary = async (url: string, filename: string) => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = filename || "piece";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleSaveInvoices = async () => {
    if (files.length === 0) {
      setUploadResult("Aucun fichier à enregistrer.");
      return;
    }
    if (cabinetFeatureOn && cabinetScheduleEnabled && !datetimeLocalToIso(cabinetScheduleLocal)) {
      setUploadResult("Date d’envoi cabinet invalide.");
      return;
    }
    const entries = files.map((file) => ({
      file,
      fileUrl: findUploadedDraftUrl(file, uploadedUrls),
    }));
    const missing = entries.filter((e) => !e.fileUrl);
    if (missing.length > 0) {
      setUploadResult("Attendez la fin de l’upload Cloudinary ou retirez les fichiers en erreur.");
      return;
    }

    setUploading(true);
    setUploadResult("");
    const saved: Array<{ id: string; label: string }> = [];
    let fail = 0;
    const saveErrors: string[] = [];
    const authT = window.localStorage.getItem("compta-token");

    try {
      for (let i = 0; i < entries.length; i++) {
        const { file, fileUrl } = entries[i]!;
        const key = invoiceDraftFileKey(file);
        setOcrStatus(`Enregistrement ${i + 1}/${entries.length} : ${file.name}`);
        setFileProgress((prev) => ({ ...prev, [key]: { phase: "registering" } }));

        const clientOcr = clientOcrByFileKey[key];
        const ocrTextForSave =
          clientOcr && (isOcrTextQualityGood(clientOcr) || isOcrTextLooselyUsable(clientOcr))
            ? clientOcr
            : null;

        let cabinetScheduledSendAt: string | null = null;
        if (cabinetFeatureOn && cabinetScheduleEnabled) {
          cabinetScheduledSendAt = datetimeLocalToIso(cabinetScheduleLocal);
        }

        const res = await fetch("/api/invoices", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(authT ? { Authorization: `Bearer ${authT}` } : {}),
          },
          body: JSON.stringify({
            filename: file.name,
            originalName: file.name,
            size: file.size,
            mimeType: file.type || (isDraftImageFile(file) ? "image/jpeg" : file.type),
            ocrText: ocrTextForSave,
            region,
            amount: amount.trim() ? Number(amount.replace(",", ".")) : null,
            category: category || null,
            invoiceType,
            structureId: selectedStructureId || null,
            fileUrl,
            currency: currency || "EUR",
            ...(cabinetScheduledSendAt ? { cabinetScheduledSendAt } : {}),
          }),
        });

        if (!res.ok) {
          fail++;
          const errJson = await res.json().catch(() => ({}));
          saveErrors.push(`${file.name} : ${errJson?.error || `erreur ${res.status}`}`);
          setFileProgress((prev) => ({
            ...prev,
            [key]: { phase: "error", error: errJson?.error || "Enregistrement échoué" },
          }));
          continue;
        }

        const inv = await res.json();
        if (inv?.id) {
          saved.push({ id: String(inv.id), label: file.name });
          setFileProgress((prev) => ({ ...prev, [key]: { phase: "saved" } }));
        }
      }

      if (fail > 0) {
        setUploadResult(
          `${saved.length} facture(s) enregistrée(s), ${fail} en erreur${saveErrors.length ? ` — ${saveErrors.slice(0, 2).join(" | ")}` : ""}.`,
        );
        return;
      }

      if (saved.length > 0) {
        const payload: PendingExtractionPayload = { items: saved };
        sessionStorage.setItem(PENDING_EXTRACTION_STORAGE_KEY, JSON.stringify(payload));
      }
      router.push("/invoices");
    } catch {
      setUploadResult("Erreur lors de l'enregistrement.");
    } finally {
      setUploading(false);
    }
  };

  const canSave =
    files.length > 0 && draftAllOnCloudinary && !draftUploading && !uploading;

  const saveLabel = uploading
    ? `Enregistrement… (${draftSavedCount}/${files.length})`
    : files.length > 1
      ? `Enregistrer ${files.length} factures`
      : "Enregistrer la facture";

  return (
    <div className="relative mx-auto w-full max-w-3xl px-4 pb-44 pt-5 sm:px-6 sm:pb-36 sm:pt-8 lg:pb-28">
      <InvoicePhotoCropModal
        open={!!photoCrop}
        imageSrc={photoCrop?.src ?? null}
        sourceFile={photoCrop?.file ?? null}
        moreCount={importQueue.length}
        onCancel={cancelPhotoCrop}
        onConfirm={confirmPhotoCrop}
      />
      <InvoiceDraftFileNameModal
        open={!!pieceConfirm}
        file={pieceConfirm?.file ?? null}
        previewUrl={pieceConfirm?.previewUrl}
        moreCount={importQueue.length + namedHold.length}
        onCancel={cancelPieceConfirm}
        onConfirm={confirmPieceConfirm}
      />

      {cabinetPlanOpen && (
        <div
          className="fixed inset-0 z-[76] flex items-end justify-center bg-slate-950/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cabinet-plan-popup-title"
        >
          <div className="flex max-h-[min(92dvh,720px)] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
            <div className="px-5 pb-3 pt-5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-700">Étape 2</p>
              <h2 id="cabinet-plan-popup-title" className="mt-0.5 text-lg font-semibold tracking-tight text-slate-900">
                Envoi au cabinet
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                {namedHold.length > 1 ? `${namedHold.length} pièces` : namedHold[0]?.name ?? "1 pièce"} ·{" "}
                {regionDisplayLabel(region)}
              </p>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 pb-2">
              <div className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setCabinetScheduleEnabled(true)}
                  className={`rounded-xl px-3 py-3 text-left text-sm font-semibold transition ${
                    cabinetScheduleEnabled
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  Planifier
                  <span className="mt-0.5 block text-[11px] font-normal text-slate-500">Date et heure</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCabinetScheduleEnabled(false)}
                  className={`rounded-xl px-3 py-3 text-left text-sm font-semibold transition ${
                    !cabinetScheduleEnabled
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600"
                  }`}
                >
                  Plus tard
                  <span className="mt-0.5 block text-[11px] font-normal text-slate-500">Sans date</span>
                </button>
              </div>

              {cabinetScheduleEnabled ? (
                <div className="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4">
                  <label className="mb-2 block text-xs font-medium text-indigo-950" htmlFor="popup-cabinet-at">
                    Envoyer le
                  </label>
                  <input
                    id="popup-cabinet-at"
                    type="datetime-local"
                    value={cabinetScheduleLocal}
                    onChange={(e) => setCabinetScheduleLocal(e.target.value)}
                    className="w-full rounded-xl border border-indigo-200 bg-white px-3 py-3 text-sm text-slate-900 outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100"
                  />
                  <p className="mt-2 text-xs text-indigo-900/70">
                    Après l’extraction, vers le cabinet {regionDisplayLabel(region)}.
                  </p>
                </div>
              ) : (
                <p className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                  Ensuite, le bouton Enregistrer reste en bas de la page. L’envoi au cabinet se fera plus tard depuis la liste.
                </p>
              )}
            </div>

            <div className="border-t border-slate-100 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={confirmCabinetPlan}
                className="w-full rounded-2xl bg-slate-900 py-3.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800"
              >
                Continuer
              </button>
            </div>
          </div>
        </div>
      )}

      {previewOpen && previewUrl && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-slate-900/80">
          <div className="flex h-full w-full flex-col overflow-hidden bg-white">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2">
              <p className="truncate text-xs font-medium text-slate-800">{previewTitle}</p>
              <button
                type="button"
                onClick={closePreview}
                className="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Fermer
              </button>
            </div>
            {previewImageMode && !isLikelyPdfPreview(previewTitle, previewUrl) ? (
              <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-slate-100 p-3">
                <img
                  src={previewUrl}
                  alt={previewTitle}
                  className="mx-auto block h-auto max-h-[calc(100dvh-5.5rem)] w-auto max-w-full object-contain"
                />
              </div>
            ) : (
              <iframe src={previewUrl} title="Aperçu document" className="min-h-0 flex-1 w-full border-0" />
            )}
          </div>
        </div>
      )}

      {draftUploading && (
        <div
          className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-slate-900/25 px-6 backdrop-blur-[2px]"
          role="status"
          aria-live="polite"
        >
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex flex-col items-center text-center">
              <UploadRingSpinner className="h-12 w-12" aria-label="Traitement en cours" />
              <p className="mt-4 text-sm font-semibold text-slate-900">
                {draftUploadMessage || "Traitement en cours…"}
              </p>
              {currentUploadingFileName && (
                <p className="mt-2 break-all text-xs text-slate-600">{currentUploadingFileName}</p>
              )}
              <p className="mt-3 text-[11px] text-slate-500">Conversion PDF et envoi sécurisé des pièces.</p>
            </div>
          </div>
        </div>
      )}

      <header className="mb-6">
        <nav className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <Link href="/invoices" className="font-medium text-indigo-700 hover:text-indigo-900">
            Factures
          </Link>
          <span aria-hidden className="text-slate-300">
            /
          </span>
          <span className="font-medium text-slate-800">Nouvelle facture</span>
        </nav>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
          Nouvelle facture
        </h1>
        <p className="mt-1 max-w-lg text-sm leading-relaxed text-slate-500">
          Photo ou fichier, nom, puis envoi au cabinet. Le montant se complète après extraction.
        </p>
      </header>

      <div className="space-y-4 sm:space-y-5">
        <SectionCard
          step={1}
          title="Ajouter des pièces"
          description="Images converties en PDF. Sur mobile, la photo ouvre la caméra."
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              disabled={draftUploading || uploading}
              className="group flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-gradient-to-b from-white to-slate-50 px-4 py-4 text-center transition hover:border-slate-400 hover:shadow-sm disabled:opacity-50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-900 text-white shadow-sm">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                  />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </span>
              <span>
                <span className="block text-sm font-semibold text-slate-900">Photo</span>
                <span className="block text-[11px] text-slate-500">Recadrage & nom</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={draftUploading || uploading}
              className="group flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-4 text-center shadow-sm transition hover:border-slate-300 hover:shadow disabled:opacity-50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-700">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
              </span>
              <span>
                <span className="block text-sm font-semibold text-slate-900">Fichiers</span>
                <span className="block text-[11px] text-slate-500">JPG, PNG ou PDF</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => folderInputRef.current?.click()}
              disabled={draftUploading || uploading}
              className="group flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-4 py-4 text-center transition hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-700 text-white">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                  />
                </svg>
              </span>
              <span>
                <span className="block text-sm font-semibold text-emerald-950">Dossier</span>
                <span className="block text-[11px] text-emerald-800/80">Import en masse</span>
              </span>
            </button>
          </div>

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleCameraInput}
            className="hidden"
            aria-label="Prendre une photo"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,application/pdf,.pdf"
            multiple
            onChange={handleFileInput}
            className="hidden"
          />
          <input
            ref={folderInputRef}
            type="file"
            accept="image/*,application/pdf,.pdf"
            multiple
            onChange={handleFileInput}
            className="hidden"
            {...({ webkitdirectory: "", directory: "" } as InputHTMLAttributes<HTMLInputElement>)}
          />
        </SectionCard>

        {files.length > 0 && (
          <SectionCard
            step={2}
            title={`Pièces (${files.length})`}
            description={
              draftAllOnCloudinary
                ? "Toutes les pièces sont prêtes — vous pouvez enregistrer."
                : "Attendez la fin de l’envoi ou retirez les fichiers en erreur."
            }
          >
            <ul className="max-h-[min(22rem,50vh)] space-y-3 overflow-y-auto pr-0.5">
              {files.map((file, i) => {
                const key = invoiceDraftFileKey(file);
                const cloud = uploadedUrls.find((u) => u.key === key);
                const progress = fileProgress[key];
                const isImg = file.type.startsWith("image/");
                const badge = draftPhaseBadge(progress?.phase, progress?.error);
                const showSpinner =
                  draftUploading && currentUploadingFileName === file.name && progress?.phase === "uploading";

                return (
                  <li
                    key={key}
                    className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3 sm:flex-row sm:items-start"
                  >
                    <div className="flex shrink-0 items-center justify-center">
                      {cloud && isImg ? (
                        <button
                          type="button"
                          onClick={() => openDraftPreview(cloud.url, file.name, true)}
                          className="h-16 w-16 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-400"
                        >
                          <img src={cloud.url} alt="" className="h-full w-full object-cover" />
                        </button>
                      ) : showSpinner ? (
                        <span className="flex h-16 w-16 items-center justify-center rounded-lg border border-slate-200 bg-white">
                          <UploadRingSpinner className="h-9 w-9" aria-label="Envoi" />
                        </span>
                      ) : (
                        <span className="flex h-16 w-16 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-xs font-bold text-slate-500">
                          {file.type.includes("pdf") ? "PDF" : "IMG"}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Nom de la pièce
                        </label>
                        <input
                          type="text"
                          defaultValue={file.name}
                          key={key}
                          disabled={progress?.phase === "saved" || progress?.phase === "registering"}
                          onBlur={(e) => handleRenameDraftFile(i, e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm font-medium text-slate-900 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200"
                          aria-label="Nom de la pièce"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex max-w-full truncate rounded-full px-2 py-0.5 text-[10px] font-semibold ${badge.tone}`}
                        >
                          {badge.label}
                        </span>
                        {cloud && (
                          <button
                            type="button"
                            onClick={() => openDraftPreview(cloud.url, file.name, isImg)}
                            className="text-xs font-medium text-indigo-700 hover:underline"
                          >
                            Aperçu
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(i)}
                          className="text-xs font-medium text-rose-700 hover:underline"
                        >
                          Retirer
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </SectionCard>
        )}

        <SectionCard
          step={files.length > 0 ? 3 : 2}
          title="Contexte"
          description="Pays obligatoire pour le cabinet. Le reste est optionnel ou complété après extraction."
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-3 sm:px-4">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Pays</p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900">{regionDisplayLabel(region)}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Défaut dans{" "}
                  <Link href="/settings" className="font-medium text-indigo-700 hover:text-indigo-900">
                    Paramètres
                  </Link>
                  .
                </p>
              </div>
              <button
                type="button"
                aria-expanded={showCreateCountryPicker}
                onClick={() => setShowCreateCountryPicker((v) => !v)}
                className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50"
              >
                {showCreateCountryPicker ? "Fermer" : "Changer le pays"}
              </button>
            </div>

            {showCreateCountryPicker && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <input
                  type="search"
                  value={createCountryFilter}
                  onChange={(e) => setCreateCountryFilter(e.target.value)}
                  placeholder="Rechercher un pays…"
                  className={inputClass}
                  autoFocus
                />
                <ul className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                  {IMAP_REGION_OPTIONS_SORTED.filter((o) =>
                    imapCountryFilterMatch(createCountryFilter, o.label, o.value),
                  ).map((o) => (
                    <li key={o.value}>
                      <button
                        type="button"
                        onClick={() => {
                          setRegion(o.value);
                          setCreateCountryFilter("");
                          setShowCreateCountryPicker(false);
                        }}
                        className={`flex w-full px-3 py-2.5 text-left text-sm transition ${
                          region === o.value
                            ? "bg-slate-900 font-semibold text-white"
                            : "text-slate-800 hover:bg-slate-50"
                        }`}
                      >
                        {o.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <span className={labelClass}>Type de facture</span>
              <div
                className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1"
                role="group"
                aria-label="Type de facture"
              >
                <button
                  type="button"
                  onClick={() => setInvoiceType("achat")}
                  className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
                    invoiceType === "achat"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Achat
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceType("vente")}
                  className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
                    invoiceType === "vente"
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Vente
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200">
              <button
                type="button"
                aria-expanded={showOptionalInvoiceFields}
                onClick={() => setShowOptionalInvoiceFields((v) => !v)}
                className="flex w-full items-center justify-between gap-2 bg-white px-4 py-3 text-left hover:bg-slate-50"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-900">Options avant enregistrement</span>
                  {!showOptionalInvoiceFields && (
                    <span className="mt-0.5 block text-[11px] font-normal leading-snug text-slate-500">
                      Catégorie, structure, devise, montant…
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-slate-400" aria-hidden>
                  {showOptionalInvoiceFields ? "▲" : "▼"}
                </span>
              </button>
              {showOptionalInvoiceFields && (
                <div className="space-y-4 border-t border-slate-100 bg-slate-50/50 p-4">
                  <div>
                    <label className={labelClass} htmlFor="inv-category">
                      Catégorie
                    </label>
                    <select
                      id="inv-category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">— Non renseignée —</option>
                      {INVOICE_CATEGORY_OPTIONS.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className={labelClass} htmlFor="inv-structure">
                      Structure juridique
                    </label>
                    <div className="flex gap-2">
                      <select
                        id="inv-structure"
                        value={selectedStructureId}
                        onChange={(e) => setSelectedStructureId(e.target.value)}
                        className={inputClass}
                      >
                        <option value="">Aucune</option>
                        {structuresForRegion.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} — {s.type}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => setShowCreateStructureInline((v) => !v)}
                        className="shrink-0 rounded-xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50"
                      >
                        {showCreateStructureInline ? "Fermer" : "Nouvelle"}
                      </button>
                    </div>
                    {structuresForRegion.length > 0 && (
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        {structuresForRegion.length} structure(s) pour {regionDisplayLabel(region)}.
                      </p>
                    )}
                    {showCreateStructureInline && (
                      <div className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                        <input
                          type="text"
                          value={newStructureInline.name}
                          onChange={(e) => setNewStructureInline((p) => ({ ...p, name: e.target.value }))}
                          placeholder="Nom de la structure"
                          className={inputClass}
                        />
                        <select
                          value={newStructureInline.type}
                          onChange={(e) => setNewStructureInline((p) => ({ ...p, type: e.target.value }))}
                          className={inputClass}
                        >
                          <option value="EURL / SASU">EURL / SASU</option>
                          <option value="SARL">SARL</option>
                          <option value="SAS">SAS</option>
                          <option value="Auto-entrepreneur / Micro">Auto-entrepreneur / Micro</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => void handleCreateStructureInline()}
                          disabled={savingStructureInline || !newStructureInline.name.trim()}
                          className="w-full rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {savingStructureInline ? "Création…" : "Créer la structure"}
                        </button>
                        {structureInlineMsg && (
                          <p className="text-center text-xs text-emerald-700">{structureInlineMsg}</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label className={labelClass} htmlFor="inv-currency">
                        Devise
                      </label>
                      <select
                        id="inv-currency"
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className={inputClass}
                      >
                        {CURRENCY_OPTIONS.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="inv-amount">
                        Montant TTC ({currencySymbol(currency)})
                      </label>
                      <input
                        id="inv-amount"
                        type="number"
                        step="0.01"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className={inputClass}
                        placeholder="Laisser vide si inconnu"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </SectionCard>

        {(ocrStatus || uploadResult) && (
          <div className="space-y-2">
            {ocrStatus && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
                {ocrStatus}
              </div>
            )}
            {uploadResult && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                {uploadResult}
              </div>
            )}
          </div>
        )}

      </div>

      {files.length > 0 && !cabinetPlanOpen && !pieceConfirm && !photoCrop && (
        <div className="fixed inset-x-0 bottom-[calc(4.35rem+env(safe-area-inset-bottom,0px))] z-[45] border-t border-slate-200/80 bg-white/95 p-3 shadow-[0_-8px_30px_rgba(15,23,42,0.08)] backdrop-blur-md lg:bottom-0 lg:p-4 lg:pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto w-full max-w-3xl">
            <button
              type="button"
              onClick={() => void handleSaveInvoices()}
              disabled={!canSave}
              className="w-full rounded-2xl bg-slate-900 py-3.5 text-sm font-semibold text-white shadow-sm disabled:opacity-45"
            >
              {saveLabel}
            </button>
            {!draftAllOnCloudinary && (
              <p className="mt-2 text-center text-xs text-amber-800">
                En attente de la fin de l’envoi de toutes les pièces.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}