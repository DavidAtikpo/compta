"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { SendToCabinetModal, type SendToCabinetInvoice } from "@/components/SendToCabinetModal";
import { ScheduleCabinetSendModal } from "@/components/ScheduleCabinetSendModal";
import { formatCabinetScheduledSendFr } from "@/lib/cabinet-schedule-datetime";
import { UploadRingSpinner } from "@/components/UploadRingSpinner";
import { isCabinetFeatureEnabledClient } from "@/lib/cabinet-feature";
import {
  IMAP_REGION_OPTIONS_SORTED,
  imapCountryFilterMatch,
  normalizeRegionKey,
  regionDisplayLabel,
  regionsMatch,
  sortRegionOptions,
} from "@/lib/country-regions";
import { MAX_PDF_INVOICES } from "../../../lib/pdf-export";
import {
  appendExtractionOkMarker,
  isInvoiceExtractionDone,
} from "@/lib/invoice-extraction-marker";
import {
  invoiceWorkflowBadge,
  invoiceWorkflowBadgeClass,
  isAwaitingUserConfirmation,
  isSentToCabinet,
  isSentToCabinetRegion,
  isUserConfirmed,
  cabinetSentAtForRegion,
  matchesInvoiceWorkflowFilter,
} from "@/lib/invoice-workflow-ui";
import {
  PENDING_EXTRACTION_STORAGE_KEY,
  type PendingExtractionPayload,
} from "@/lib/invoice-draft";

/** Réglages IMAP Gmail recommandés (identiques pour tous les comptes Gmail). */
const IMAP_DEFAULT_HOST = "imap.gmail.com";
const IMAP_DEFAULT_PORT = "993";

/** URLs image : aperçu en balise img (évite l’iframe qui affiche la photo trop zoomée sur mobile). */
function isLikelyImagePreviewUrl(url: string): boolean {
  const u = url.toLowerCase();
  if (/\.pdf(\?|#|$|\/)/i.test(u)) return false;
  if (u.includes("/raw/upload/")) return false;
  if (u.includes("/image/upload/") || u.includes("/image/authenticated/") || u.includes("/image/private/"))
    return true;
  if (u.includes("cloudinary.com") && u.includes("/image/")) return true;
  if (/\.(jpe?g|png|gif|webp|bmp|heic|heif)(\?|#|$|\/)/i.test(u)) return true;
  if (u.includes("resource_type=image")) return true;
  return false;
}

function isLikelyPdfPreview(title: string, url: string): boolean {
  const t = title.toLowerCase();
  const u = url.toLowerCase();
  return t.endsWith(".pdf") || /\.pdf(\?|#|$|\/)/i.test(u);
}

const CURRENCY_OPTIONS = [
  { code: "EUR", label: "Euro (€)",                  symbol: "€"    },
  { code: "GBP", label: "Livre sterling (£)",         symbol: "£"    },
  { code: "USD", label: "Dollar américain ($)",       symbol: "$"    },
  { code: "CNY", label: "Yuan chinois (¥)",           symbol: "¥"    },
  { code: "GHS", label: "Cédi ghanéen (₵)",          symbol: "₵"    },
  { code: "XAF", label: "Franc CFA CEMAC (XAF)",     symbol: "FCFA" },
  { code: "XOF", label: "Franc CFA UEMOA (XOF)",     symbol: "FCFA" },
] as const;

type ExtractionItemStatus = "queued" | "extracting" | "done" | "error";

function ExtractionStatusIndicator({ status }: { status?: ExtractionItemStatus }) {
  if (!status) return null;
  if (status === "extracting") {
    return (
      <UploadRingSpinner
        className="h-4 w-4"
        trackClassName="border-blue-100"
        spinClassName="border-t-blue-600 border-r-blue-500/80"
        aria-label="Extraction en cours"
      />
    );
  }
  if (status === "queued") {
    return (
      <div
        className="relative h-4 w-4 shrink-0"
        role="status"
        aria-label="En attente d'extraction"
      >
        <div className="absolute inset-0 rounded-full border-2 border-slate-200" />
        <div className="absolute inset-[3px] rounded-full bg-blue-100 motion-safe:animate-pulse" />
      </div>
    );
  }
  if (status === "done") {
    return (
      <span
        className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-green-100 text-[9px] font-bold text-green-700"
        aria-label="Extraction terminée"
      >
        ✓
      </span>
    );
  }
  return (
    <span
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-red-100 text-[9px] font-bold text-red-700"
      aria-label="Erreur d'extraction"
    >
      ✗
    </span>
  );
}

function currencySymbol(code: string | null | undefined): string {
  const found = CURRENCY_OPTIONS.find((c) => c.code === (code ?? "EUR"));
  return found?.symbol ?? "€";
}

function invoiceEffectiveDate(inv: Invoice): Date | null {
  const raw = inv.invoiceDate ?? inv.createdAt;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

function invoiceMonthKey(inv: Invoice): string {
  const d = invoiceEffectiveDate(inv);
  if (!d) return "0000-00";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatInvoiceMonthLabel(monthKey: string): string {
  if (monthKey === "0000-00") return "Date inconnue";
  const [y, m] = monthKey.split("-");
  const d = new Date(Number(y), Number(m) - 1, 1);
  const label = d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function SelectManyCheckbox({
  ids,
  selectedIds,
  onToggle,
  ariaLabel,
}: {
  ids: string[];
  selectedIds: string[];
  onToggle: () => void;
  ariaLabel: string;
}) {
  const allSelected = ids.length > 0 && ids.every((id) => selectedIds.includes(id));
  const someSelected = ids.some((id) => selectedIds.includes(id));
  return (
    <input
      type="checkbox"
      checked={allSelected}
      ref={(el) => {
        if (el) el.indeterminate = someSelected && !allSelected;
      }}
      onChange={onToggle}
      aria-label={ariaLabel}
      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
    />
  );
}

const categoryOptions = [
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
];

interface Invoice {
  id: string;
  originalName: string;
  region: string;
  structureId: string | null;
  invoiceType?: "achat" | "vente" | null;
  status: string;
  amount: number | null;
  category: string | null;
  ocrText: string | null;
  createdAt: string;
  sentAt: string | null;
  cabinetSentAtByRegion?: Record<string, string>;
  accountant_email: string | null;
  accountant_label?: string | null;
  fileUrl: string | null;
  shareToken: string | null;
  fournisseur: string | null;
  numeroFacture: string | null;
  montantHT: number | null;
  montantTVA: number | null;
  montantTTC: number | null;
  tauxTVA: number | null;
  invoiceDate: string | null;
  isPaid: boolean | null;
  paidDate: string | null;
  currency: string | null;
  accountantReviewStatus?: string | null;
  accountantReviewNote?: string | null;
  userConfirmedAt?: string | null;
  accountantReceivedAt?: string | null;
  accountantReceivedByEmail?: string | null;
  submittedByEmail?: string | null;
  submittedByName?: string | null;
  cabinetScheduledSendAt?: string | null;
}

/** Montant réglé suggéré par l’extraction (indication seulement, ne force pas « Règlé = Oui »). */
function extractPaidAmount(ocrText: string | null): number | null {
  if (!ocrText) return null;
  const aiMarkers = [...ocrText.matchAll(/\[AI_PAID_AMOUNT\]\s*=\s*([0-9]+(?:[.,][0-9]{1,2})?)/gi)];
  if (aiMarkers.length > 0) {
    const last = aiMarkers[aiMarkers.length - 1]?.[1];
    if (last) {
      const amount = Number(last.replace(",", "."));
      if (!Number.isNaN(amount)) return amount;
    }
  }
  const normalized = ocrText.replace(/\s+/g, " ");
  const patterns = [
    /montant\s+pay[ée]\s*[:\-]?\s*([0-9]+(?:[.,][0-9]{1,2})?)/i,
    /total\s+pay[ée]\s*[:\-]?\s*([0-9]+(?:[.,][0-9]{1,2})?)/i,
    /paid\s+amount\s*[:\-]?\s*([0-9]+(?:[.,][0-9]{1,2})?)/i,
    /amount\s+paid\s*[:\-]?\s*([0-9]+(?:[.,][0-9]{1,2})?)/i,
    /total\s+paid\s*[:\-]?\s*([0-9]+(?:[.,][0-9]{1,2})?)/i,
    /paid\s*[:\-]?\s*([0-9]+(?:[.,][0-9]{1,2})?)/i,
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match?.[1]) {
      const amount = Number(match[1].replace(",", "."));
      if (!Number.isNaN(amount)) return amount;
    }
  }
  return null;
}

function extractAiPaidFlag(ocrText: string | null): boolean | null {
  if (!ocrText) return null;
  const markers = [...ocrText.matchAll(/\[AI_PAID_FLAG\]\s*=\s*(true|false)/gi)];
  if (markers.length === 0) return null;
  const last = markers[markers.length - 1]?.[1]?.toLowerCase();
  if (last === "true") return true;
  if (last === "false") return false;
  return null;
}

function invoiceIsPaidForUi(inv: { isPaid: boolean | null }): boolean {
  return inv.isPaid === true;
}

function buildInvoiceContextForAi(inv: Invoice): string {
  const cur = inv.currency ?? "EUR";
  const sym = currencySymbol(cur);
  const lines = [
    `Pièce : ${inv.originalName}`,
    inv.fournisseur ? `Fournisseur : ${inv.fournisseur}` : null,
    inv.numeroFacture ? `N° facture : ${inv.numeroFacture}` : null,
    inv.invoiceDate ? `Date facture : ${inv.invoiceDate}` : null,
    inv.category ? `Catégorie : ${inv.category}` : null,
    `Devise : ${cur}`,
    inv.montantHT != null ? `Montant HT : ${inv.montantHT} ${sym}` : null,
    inv.montantTVA != null ? `TVA : ${inv.montantTVA} ${sym}` : null,
    inv.montantTTC != null ? `Montant TTC : ${inv.montantTTC} ${sym}` : null,
    inv.tauxTVA != null ? `Taux TVA : ${inv.tauxTVA}%` : null,
    inv.amount != null ? `Montant enregistré : ${inv.amount} ${sym}` : null,
  ].filter(Boolean) as string[];
  return lines.join("\n");
}

function renderInlineMarkdown(s: string): ReactNode {
  const parts = s.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, j) => {
    const bold = part.match(/^\*\*([^*]+)\*\*$/);
    if (bold) return <strong key={j} className="font-semibold text-slate-900">{bold[1]}</strong>;
    let t = part.replace(/\*([^*]+)\*/g, "$1");
    t = t.replace(/\*\*/g, "");
    t = t.replace(/(^|\n)\s*#{1,6}\s*/g, "$1");
    return <span key={j}>{t}</span>;
  });
}

function renderMarkdownTable(tableLines: string[], key: number) {
  const rows = tableLines
    .filter((l) => l.trim().startsWith("|"))
    .map((l) => l.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim()));

  if (rows.length < 2) return null;
  const header = rows[0];
  const body = rows.filter((_, i) => i > 0 && !rows[i].every((c) => /^[-:]+$/.test(c)));

  return (
    <div key={key} className="my-2 w-full overflow-x-auto rounded-lg border border-slate-200 sm:my-3">
      <table className="min-w-full text-[10px] sm:text-xs">
        <thead className="bg-slate-100">
          <tr>
            {header.map((h, ci) => (
              <th key={ci} className="whitespace-nowrap px-2 py-1.5 text-left font-semibold text-slate-700 sm:px-3 sm:py-2">
                {renderInlineMarkdown(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {body.map((row, ri) => (
            <tr key={ri} className={ri % 2 === 0 ? "bg-white" : "bg-slate-50/50"}>
              {row.map((cell, ci) => (
                <td key={ci} className="px-2 py-1.5 text-slate-700 sm:px-3 sm:py-2">
                  {renderInlineMarkdown(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function formatFiscalAiAnswer(text: string) {
  const rawLines = text.split("\n");
  const blocks: Array<{ type: "table"; lines: string[] } | { type: "line"; content: string }> = [];

  let i = 0;
  while (i < rawLines.length) {
    const trimmed = rawLines[i].trimEnd();
    if (trimmed.trim().startsWith("|")) {
      const tableLines: string[] = [];
      while (i < rawLines.length && rawLines[i].trim().startsWith("|")) {
        tableLines.push(rawLines[i]);
        i++;
      }
      blocks.push({ type: "table", lines: tableLines });
    } else {
      blocks.push({ type: "line", content: trimmed });
      i++;
    }
  }

  return blocks.map((block, idx) => {
    if (block.type === "table") return renderMarkdownTable(block.lines, idx);

    const trimmed = block.content;
    if (trimmed === "") return <div key={idx} className="h-1.5 sm:h-2" />;
    if (trimmed.startsWith("---")) return <hr key={idx} className="my-2 border-slate-200 sm:my-3" />;

    const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      const body = heading[2].replace(/^#+\s*/, "").trim();
      if (level <= 2) {
        return <h3 key={idx} className="mt-3 mb-1.5 text-sm font-bold text-slate-900 sm:mt-4 sm:mb-2 sm:text-base">{renderInlineMarkdown(body)}</h3>;
      }
      return <h4 key={idx} className="mt-2 mb-1 text-xs font-bold text-slate-800 sm:mt-3 sm:text-sm">{renderInlineMarkdown(body)}</h4>;
    }

    if (trimmed.startsWith("**") && trimmed.endsWith("**") && trimmed.length > 4) {
      return <p key={idx} className="mt-1.5 text-xs font-semibold text-slate-900 sm:mt-2 sm:text-sm">{renderInlineMarkdown(trimmed.slice(2, -2))}</p>;
    }

    if (trimmed.startsWith("- ") || trimmed.startsWith("• ")) {
      return <li key={idx} className="ml-3 list-disc text-xs leading-5 text-slate-700 sm:ml-4 sm:text-sm sm:leading-6">{renderInlineMarkdown(trimmed.slice(2))}</li>;
    }

    if (trimmed.match(/^\d+\./)) {
      return <li key={idx} className="ml-3 list-decimal text-xs leading-5 text-slate-700 sm:ml-4 sm:text-sm sm:leading-6">{renderInlineMarkdown(trimmed.replace(/^\d+\.\s*/, ""))}</li>;
    }

    return <p key={idx} className="text-xs leading-5 text-slate-700 sm:text-sm sm:leading-6">{renderInlineMarkdown(trimmed)}</p>;
  });
}

type Tab = "invoices" | "email" | `cabinet-${string}`;

function isCabinetTab(tab: Tab): tab is `cabinet-${string}` {
  return tab.startsWith("cabinet-");
}

function cabinetTabRegion(tab: Tab): string | null {
  if (!isCabinetTab(tab)) return null;
  return tab.slice("cabinet-".length);
}

/** Largeur minimale du menu actions (aligné avec min-w-[11rem]) */
const ACTION_MENU_WIDTH_PX = 176;
const ACTION_MENU_GAP_PX = 4;
const ACTION_MENU_VIEWPORT_PAD_PX = 8;
/** Hauteur estimée avant mesure DOM (8 entrées + séparateurs). */
const ACTION_MENU_ESTIMATED_HEIGHT_PX = 300;

function computeActionMenuPlacement(
  btnRect: DOMRect,
  menuHeight: number,
): { top: number; left: number } {
  let left = btnRect.right - ACTION_MENU_WIDTH_PX;
  left = Math.max(
    ACTION_MENU_VIEWPORT_PAD_PX,
    Math.min(left, window.innerWidth - ACTION_MENU_WIDTH_PX - ACTION_MENU_VIEWPORT_PAD_PX),
  );

  const maxVisibleHeight = window.innerHeight - ACTION_MENU_VIEWPORT_PAD_PX * 2;
  const effectiveHeight = Math.min(menuHeight, maxVisibleHeight);
  const spaceBelow =
    window.innerHeight - btnRect.bottom - ACTION_MENU_GAP_PX - ACTION_MENU_VIEWPORT_PAD_PX;
  const spaceAbove = btnRect.top - ACTION_MENU_GAP_PX - ACTION_MENU_VIEWPORT_PAD_PX;

  let top: number;
  if (effectiveHeight <= spaceBelow) {
    top = btnRect.bottom + ACTION_MENU_GAP_PX;
  } else if (effectiveHeight <= spaceAbove) {
    top = btnRect.top - ACTION_MENU_GAP_PX - effectiveHeight;
  } else if (spaceBelow >= spaceAbove) {
    top = btnRect.bottom + ACTION_MENU_GAP_PX;
  } else {
    top = btnRect.top - ACTION_MENU_GAP_PX - effectiveHeight;
  }

  top = Math.max(
    ACTION_MENU_VIEWPORT_PAD_PX,
    Math.min(top, window.innerHeight - effectiveHeight - ACTION_MENU_VIEWPORT_PAD_PX),
  );

  return { top, left };
}


type InvoiceExtractProvider = "rules" | "claude" | "openai";


export default function InvoicesPage() {
  const router = useRouter();
  const pathname = usePathname();
  const [invoiceKind, setInvoiceKind] = useState<"achat" | "vente">("achat");
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState("");
  const [userDisplayName, setUserDisplayName] = useState("");
  const cabinetFeatureOn = isCabinetFeatureEnabledClient();
  const [sendCabinetOpen, setSendCabinetOpen] = useState(false);
  const [scheduleCabinetOpen, setScheduleCabinetOpen] = useState(false);
  const [scheduleCabinetIds, setScheduleCabinetIds] = useState<string[]>([]);
  const [sendCabinetInvoices, setSendCabinetInvoices] = useState<SendToCabinetInvoice[]>([]);
  /** Envoie réservé au cabinet de l’onglet pays ouvert (pas les autres pays). */
  const [sendCabinetRestrictRegion, setSendCabinetRestrictRegion] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("invoices");
  const [cabinetRegions, setCabinetRegions] = useState<string[]>([]);
  /** Liste complète (sans filtre pays) pour les compteurs des onglets cabinet. */
  const [invoicesAllRegions, setInvoicesAllRegions] = useState<Invoice[]>([]);

  const [message, setMessage] = useState("");
  const [extractionQueue, setExtractionQueue] = useState<{
    total: number;
    current: number;
    currentLabel: string;
    ok: number;
    fail: number;
  } | null>(null);

  // Invoice list states
  const [invoices, setInvoices] = useState<Invoice[]>([]);

  const showAddedByColumn = useMemo(() => {
    if (!userEmail) return false;
    const u = userEmail.trim().toLowerCase();
    return invoices.some(
      (i) => i.submittedByEmail && String(i.submittedByEmail).trim().toLowerCase() !== u,
    );
  }, [invoices, userEmail]);
  const [filterRegion, setFilterRegion] = useState("");
  const [nameQuery, setNameQuery] = useState("");
  const [filterInvoiceType, setFilterInvoiceType] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterCategory, setFilterCategory] = useState("");
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [filterCurrency, setFilterCurrency] = useState("");
  const [loadingList, setLoadingList] = useState(true);
  // Action states
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [extractionItemStatus, setExtractionItemStatus] = useState<Record<string, ExtractionItemStatus>>({});
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [confirmAllBusy, setConfirmAllBusy] = useState(false);
  // Extraction facture : sans IA (OCR+règles) ou avec IA (vision)
  const [extractProvider, setExtractProvider] = useState<InvoiceExtractProvider>("rules");
  // IA: uniquement pour l'analyse / recherche
  const [aiProvider, setAiProvider] = useState<"openai" | "claude" | "perplexity">("claude");
  const [savingPaymentId, setSavingPaymentId] = useState<string | null>(null);
  const [savingMontantKey, setSavingMontantKey] = useState<string | null>(null);
  const [savingCurrencyId, setSavingCurrencyId] = useState<string | null>(null);
  const [renameInvoice, setRenameInvoice] = useState<Invoice | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [extractResults, setExtractResults] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [fiscalAiAnalyzingId, setFiscalAiAnalyzingId] = useState<string | null>(null);
  const [fiscalAiModal, setFiscalAiModal] = useState<{ title: string; body: string } | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareLinks, setShareLinks] = useState<Record<string, string>>({});
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [journalFromInvoiceId, setJournalFromInvoiceId] = useState<string | null>(null);
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);
  const [actionMenuPlacement, setActionMenuPlacement] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("Aperçu document");
  /** Aperçu brouillon Cloudinary : image (balise img), PDF (iframe). */
  const [previewImageMode, setPreviewImageMode] = useState(false);
  // Email import states
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState("993");
  const [imapUser, setImapUser] = useState("");
  const [imapPass, setImapPass] = useState("");
  const [imapRegion, setImapRegion] = useState("france");
  const [imapImporting, setImapImporting] = useState(false);
  const [imapResult, setImapResult] = useState<{ emailsFound?: number; imported?: number; errors?: string[]; error?: string } | null>(null);
  const [imapEditingServer, setImapEditingServer] = useState(false);
  const [imapShowPassword, setImapShowPassword] = useState(false);
  const [imapCountryFilter, setImapCountryFilter] = useState("");
  const [showImapCountryPicker, setShowImapCountryPicker] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [sendSuccessToast, setSendSuccessToast] = useState<string | null>(null);
  const sendSuccessToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectAllHeaderRef = useRef<HTMLInputElement>(null);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  const pendingExtractStarted = useRef(false);

  const loadCabinetRegions = useCallback(async (t: string) => {
    if (!cabinetFeatureOn) {
      setCabinetRegions([]);
      return;
    }
    try {
      const res = await fetch("/api/accountants", { headers: { Authorization: `Bearer ${t}` } });
      if (!res.ok) return;
      const rows = (await res.json()) as { region: string }[];
      const unique = Array.from(new Set(rows.map((r) => normalizeRegionKey(r.region)).filter(Boolean)));
      const sorted = sortRegionOptions(
        unique.map((value) => ({ value, label: regionDisplayLabel(value) })),
      ).map((o) => o.value);
      setCabinetRegions(sorted);
    } catch {
      setCabinetRegions([]);
    }
  }, [cabinetFeatureOn]);

  useEffect(() => {
    const savedToken = window.localStorage.getItem("compta-token");
    if (savedToken) {
      setToken(savedToken);
      fetchMe(savedToken);
      void loadCabinetRegions(savedToken);
    }
    loadInvoices();
    // Pre-fill IMAP from env/settings if available
    const savedImapUser = window.localStorage.getItem("imap-user");
    if (savedImapUser) setImapUser(savedImapUser);
  }, [loadCabinetRegions]);

  const showSendSuccessToast = (text: string) => {
    if (sendSuccessToastTimerRef.current) {
      clearTimeout(sendSuccessToastTimerRef.current);
      sendSuccessToastTimerRef.current = null;
    }
    setSendSuccessToast(text);
    sendSuccessToastTimerRef.current = setTimeout(() => {
      setSendSuccessToast(null);
      sendSuccessToastTimerRef.current = null;
    }, 6000);
  };

  useEffect(() => {
    return () => {
      if (sendSuccessToastTimerRef.current) clearTimeout(sendSuccessToastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!openActionMenuId) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-invoice-action-menu]")) setOpenActionMenuId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenActionMenuId(null);
    };
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [openActionMenuId]);

  useLayoutEffect(() => {
    if (!openActionMenuId) {
      setActionMenuPlacement(null);
      return;
    }
    const reposition = () => {
      const btn = document.querySelector(
        `[data-invoice-menu-button="${openActionMenuId}"]`,
      ) as HTMLButtonElement | null;
      if (!btn) {
        setActionMenuPlacement(null);
        return;
      }
      const menuHeight =
        actionMenuRef.current?.offsetHeight ?? ACTION_MENU_ESTIMATED_HEIGHT_PX;
      setActionMenuPlacement(computeActionMenuPlacement(btn.getBoundingClientRect(), menuHeight));
    };
    reposition();
    requestAnimationFrame(reposition);
  }, [openActionMenuId, invoices]);

  useEffect(() => {
    if (!openActionMenuId) return;
    const reposition = () => {
      const btn = document.querySelector(
        `[data-invoice-menu-button="${openActionMenuId}"]`,
      ) as HTMLButtonElement | null;
      if (!btn) return;
      const menuHeight =
        actionMenuRef.current?.offsetHeight ?? ACTION_MENU_ESTIMATED_HEIGHT_PX;
      setActionMenuPlacement(computeActionMenuPlacement(btn.getBoundingClientRect(), menuHeight));
    };
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [openActionMenuId]);

  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => invoices.some((i) => i.id === id)));
  }, [invoices]);

  const fetchMe = async (t: string) => {
    try {
      const res = await fetch("/api/auth/me", { headers: { Authorization: `Bearer ${t}` } });
      const data = await res.json();
      if (data.email) setUserEmail(data.email);
      if (typeof data.name === "string" && data.name.trim()) setUserDisplayName(data.name.trim());
    } catch { /* silent */ }
  };

  const openSendCabinetModal = (items: Invoice[], restrictToCabinetRegion?: string | null) => {
    const tabRegion =
      restrictToCabinetRegion ??
      (isCabinetTab(activeTab) ? normalizeRegionKey(cabinetTabRegion(activeTab) ?? "") : null);
    const withFile = items.filter((inv) => inv.fileUrl);
    if (withFile.length === 0) return;
    setSendCabinetRestrictRegion(tabRegion && tabRegion.length > 0 ? tabRegion : null);
    setSendCabinetInvoices(
      withFile.map((inv) => ({
        id: inv.id,
        region: inv.region,
        originalName: inv.originalName,
        fournisseur: inv.fournisseur,
        fileUrl: inv.fileUrl,
        userConfirmedAt: inv.userConfirmedAt,
        sentAt: inv.sentAt,
        status: inv.status,
      })),
    );
    setSendCabinetOpen(true);
  };

  const openScheduleCabinetModal = (items: Invoice[]) => {
    const ids = items.map((i) => i.id);
    if (ids.length === 0) return;
    setScheduleCabinetIds(ids);
    setScheduleCabinetOpen(true);
  };

  const switchToInvoicesTab = () => {
    setActiveTab("invoices");
    setFilterRegion("");
    applyFilters({ reg: "" });
  };

  const switchToCabinetTab = (regionKey: string) => {
    const normalized = normalizeRegionKey(regionKey);
    const tab = `cabinet-${normalized}` as Tab;
    setActiveTab(tab);
    setSelectedIds([]);
    setFilterRegion("");
    applyFilters({ reg: "" });
  };

  const loadInvoices = async (
    reg?: string,
    status?: string,
    categ?: string,
    dateFrom?: string,
    dateTo?: string,
    invoiceTypeFilter?: string,
    currencyFilter?: string,
    options?: { silent?: boolean },
  ) => {
    if (!options?.silent) setLoadingList(true);
    try {
      let url = "/api/invoices?limit=200";
      if (reg) url += `&region=${encodeURIComponent(reg)}`;
      if (status === "archived") url += `&status=archived`;
      if (currencyFilter) url += `&currency=${encodeURIComponent(currencyFilter)}`;
      const t = typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null;
      const res = await fetch(url, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
      if (res.ok) {
        let data: Invoice[] = await res.json();
        if (invoiceTypeFilter) data = data.filter((inv) => inv.invoiceType === invoiceTypeFilter);
        if (currencyFilter) {
          data = data.filter((inv) => (inv.currency ?? "EUR") === currencyFilter);
        }
        // Client-side filters for category and date
        if (categ) data = data.filter((inv) => inv.category === categ);
        if (dateFrom) {
          const from = new Date(dateFrom);
          data = data.filter((inv) => {
            const d = inv.invoiceDate ? new Date(inv.invoiceDate) : new Date(inv.createdAt);
            return d >= from;
          });
        }
        if (dateTo) {
          const to = new Date(dateTo);
          to.setHours(23, 59, 59, 999);
          data = data.filter((inv) => {
            const d = inv.invoiceDate ? new Date(inv.invoiceDate) : new Date(inv.createdAt);
            return d <= to;
          });
        }
        if (status && status !== "archived") {
          data = data.filter((inv) => matchesInvoiceWorkflowFilter(inv, status));
        }
        setInvoices(data);
        if (!reg) setInvoicesAllRegions(data);
        const links: Record<string, string> = {};
        data.forEach((inv) => {
          if (inv.shareToken) links[inv.id] = `${window.location.origin}/share/${inv.shareToken}`;
        });
        setShareLinks(links);
      }
    } catch (err) {
      console.error("Erreur chargement factures:", err);
    } finally {
      if (!options?.silent) setLoadingList(false);
    }
  };

  const reloadInvoices = (options?: { silent?: boolean }) =>
    loadInvoices(
      filterRegion || undefined,
      filterStatus || undefined,
      filterCategory || undefined,
      filterDateFrom || undefined,
      filterDateTo || undefined,
      filterInvoiceType || undefined,
      filterCurrency || undefined,
      { silent: options?.silent ?? true },
    );

  const patchInvoiceFromExtract = (id: string, data: Record<string, unknown>) => {
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id !== id) return inv;
        const next: Invoice = {
          ...inv,
          ocrText: appendExtractionOkMarker(inv.ocrText),
        };
        if (typeof data.fournisseur === "string" && data.fournisseur) {
          next.fournisseur = data.fournisseur;
        }
        if (typeof data.numeroFacture === "string" && data.numeroFacture) {
          next.numeroFacture = data.numeroFacture;
        }
        if (typeof data.montantHT === "number") next.montantHT = data.montantHT;
        if (typeof data.montantTVA === "number") next.montantTVA = data.montantTVA;
        if (typeof data.tauxTVA === "number") next.tauxTVA = data.tauxTVA;
        if (typeof data.montantTTC === "number") {
          next.montantTTC = data.montantTTC;
          next.amount = data.montantTTC;
        }
        if (typeof data.currency === "string" && data.currency) {
          next.currency = data.currency.toUpperCase();
        }
        if (typeof data.dateFacture === "string" && data.dateFacture) {
          const d = new Date(data.dateFacture);
          if (!Number.isNaN(d.getTime())) next.invoiceDate = d.toISOString();
        }
        if (typeof data.category === "string" && data.category) {
          next.category = data.category;
        }
        return next;
      }),
    );
  };

  const applyFilters = (
    overrides: Partial<{
      reg: string;
      status: string;
      invoiceType: string;
      categ: string;
      dateFrom: string;
      dateTo: string;
      currency: string;
    }> = {},
  ) => {
    const reg = overrides.reg ?? filterRegion;
    const status = overrides.status ?? filterStatus;
    const invoiceTypeValue = overrides.invoiceType ?? filterInvoiceType;
    const categ = overrides.categ ?? filterCategory;
    const dateFrom = overrides.dateFrom ?? filterDateFrom;
    const dateTo = overrides.dateTo ?? filterDateTo;
    const currency = overrides.currency ?? filterCurrency;
    loadInvoices(
      reg || undefined,
      status || undefined,
      categ || undefined,
      dateFrom || undefined,
      dateTo || undefined,
      invoiceTypeValue || undefined,
      currency || undefined,
    );
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const applyKindFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const kind = params.get("kind") === "vente" ? "vente" : "achat";
      setInvoiceKind(kind);
      applyFilters({ invoiceType: kind });
    };
    applyKindFromUrl();
    window.addEventListener("popstate", applyKindFromUrl);
    return () => window.removeEventListener("popstate", applyKindFromUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchInvoiceKind = (kind: "achat" | "vente") => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    params.set("kind", kind);
    setInvoiceKind(kind);
    setFilterInvoiceType(kind);
    applyFilters({ invoiceType: kind });
    router.replace(`${pathname}?${params.toString()}`);
  };

  const clearFilters = () => {
    setNameQuery("");
    setFilterRegion("");
    setFilterInvoiceType("");
    setFilterStatus("");
    setFilterCategory("");
    setFilterDateFrom("");
    setFilterDateTo("");
    setFilterCurrency("");
    loadInvoices();
  };

  const activeCabinetRegionKey = useMemo(() => {
    if (!isCabinetTab(activeTab)) return null;
    const raw = cabinetTabRegion(activeTab);
    return raw ? normalizeRegionKey(raw) : null;
  }, [activeTab]);

  const displayedInvoices = useMemo(() => {
    const q = nameQuery
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{M}/gu, "");
    const base = !isCabinetTab(activeTab)
      ? invoices
      : invoices.filter((inv) => inv.fileUrl && isInvoiceExtractionDone(inv));
    if (!q) return base;
    return base.filter((inv) => {
      const hay = [inv.originalName, inv.fournisseur, inv.numeroFacture]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .normalize("NFD")
        .replace(/\p{M}/gu, "");
      return hay.includes(q);
    });
  }, [invoices, activeTab, nameQuery]);

  /** Même liste extraite dans chaque onglet cabinet ; l’envoi cible le pays de l’onglet. */
  const cabinetExtractedTotal = useMemo(() => {
    const source = invoicesAllRegions.length > 0 ? invoicesAllRegions : invoices;
    return source.filter((inv) => inv.fileUrl && isInvoiceExtractionDone(inv)).length;
  }, [invoices, invoicesAllRegions]);

  const invoicesGroupedByMonth = useMemo(() => {
    const byMonth = new Map<string, Invoice[]>();
    for (const inv of displayedInvoices) {
      const key = invoiceMonthKey(inv);
      const list = byMonth.get(key) ?? [];
      list.push(inv);
      byMonth.set(key, list);
    }
    return [...byMonth.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([monthKey, items]) => ({
        monthKey,
        label: formatInvoiceMonthLabel(monthKey),
        items: [...items].sort((a, b) => {
          const ta = invoiceEffectiveDate(a)?.getTime() ?? 0;
          const tb = invoiceEffectiveDate(b)?.getTime() ?? 0;
          if (tb !== ta) return tb - ta;
          return String(b.numeroFacture ?? "").localeCompare(String(a.numeroFacture ?? ""), "fr");
        }),
      }));
  }, [displayedInvoices]);

  const invoiceTableColCount =
    (showAddedByColumn ? 13 : 12) + (isCabinetTab(activeTab) && cabinetFeatureOn ? 1 : 0);

  const toggleSelectMany = (ids: string[]) => {
    if (ids.length === 0) return;
    setSelectedIds((prev) => {
      const set = new Set(prev);
      const allSelected = ids.every((id) => set.has(id));
      if (allSelected) {
        for (const id of ids) set.delete(id);
      } else {
        for (const id of ids) set.add(id);
      }
      return [...set];
    });
  };

  useEffect(() => {
    const el = selectAllHeaderRef.current;
    if (!el) return;
    const all =
      displayedInvoices.length > 0 && displayedInvoices.every((i) => selectedIds.includes(i.id));
    el.indeterminate = selectedIds.length > 0 && !all;
  }, [selectedIds, displayedInvoices]);

  const currencyTotals = useMemo(() => {
    if (invoices.length === 0) return null;
    let totalHT = 0;
    let totalTTC = 0;
    let withHT = 0;
    let withTTC = 0;
    for (const inv of invoices) {
      const ttc = inv.montantTTC ?? inv.amount;
      const ht = inv.montantHT;
      if (ttc != null) {
        totalTTC += ttc;
        withTTC++;
      }
      if (ht != null) {
        totalHT += ht;
        withHT++;
      }
    }
    const code = filterCurrency || null;
    const symbol = currencySymbol(code ?? invoices[0]?.currency ?? "EUR");
    return {
      count: invoices.length,
      totalHT,
      totalTTC,
      withHT,
      withTTC,
      code,
      symbol,
    };
  }, [invoices, filterCurrency]);

  const currencyBreakdown = useMemo(() => {
    if (filterCurrency || invoices.length === 0) return [];
    const map = new Map<string, { count: number; totalHT: number; totalTTC: number }>();
    for (const inv of invoices) {
      const c = inv.currency ?? "EUR";
      const entry = map.get(c) ?? { count: 0, totalHT: 0, totalTTC: 0 };
      entry.count++;
      const ttc = inv.montantTTC ?? inv.amount;
      const ht = inv.montantHT;
      if (ttc != null) entry.totalTTC += ttc;
      if (ht != null) entry.totalHT += ht;
      map.set(c, entry);
    }
    return [...map.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, stats]) => ({ code, ...stats, symbol: currencySymbol(code) }));
  }, [invoices, filterCurrency]);

  const runExtractionQueue = async (
    items: Array<{ id: string; label: string }>,
  ): Promise<{ ok: number; fail: number }> => {
    if (items.length === 0) return { ok: 0, fail: 0 };

    const itemIds = items.map((it) => it.id);
    setExtractionItemStatus((prev) => ({
      ...prev,
      ...Object.fromEntries(itemIds.map((id) => [id, "queued" as const])),
    }));
    setExtractionQueue({ total: items.length, current: 0, currentLabel: "", ok: 0, fail: 0 });
    const authT = typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null;
    let ok = 0;
    let fail = 0;

    try {
      for (let i = 0; i < items.length; i++) {
        const { id, label } = items[i]!;
        setExtractionQueue({ total: items.length, current: i + 1, currentLabel: label, ok, fail });
        setExtractingId(id);
        setExtractionItemStatus((prev) => ({ ...prev, [id]: "extracting" }));
        try {
          const res = await fetch(`/api/invoices/${id}/extract`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(authT ? { Authorization: `Bearer ${authT}` } : {}),
            },
            body: JSON.stringify({ provider: extractProvider }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && json.success) {
            ok++;
            if (json.data && typeof json.data === "object") {
              patchInvoiceFromExtract(id, json.data as Record<string, unknown>);
            } else {
              setInvoices((prev) =>
                prev.map((inv) =>
                  inv.id === id ? { ...inv, ocrText: appendExtractionOkMarker(inv.ocrText) } : inv,
                ),
              );
            }
            setExtractionItemStatus((prev) => ({ ...prev, [id]: "done" }));
          } else {
            fail++;
            setExtractionItemStatus((prev) => ({ ...prev, [id]: "error" }));
          }
        } catch {
          fail++;
          setExtractionItemStatus((prev) => ({ ...prev, [id]: "error" }));
        }
        setExtractingId(null);
      }
      if (ok > 0) {
        showSendSuccessToast(`Extraction terminée : ${ok}/${items.length} facture(s)`);
      }
    } finally {
      setExtractionQueue(null);
      setExtractingId(null);
      window.setTimeout(() => {
        setExtractionItemStatus((prev) => {
          const next = { ...prev };
          for (const id of itemIds) delete next[id];
          return next;
        });
      }, 5000);
    }
    return { ok, fail };
  };

  useEffect(() => {
    if (pendingExtractStarted.current) return;
    const raw = sessionStorage.getItem(PENDING_EXTRACTION_STORAGE_KEY);
    if (!raw) return;
    pendingExtractStarted.current = true;
    sessionStorage.removeItem(PENDING_EXTRACTION_STORAGE_KEY);
    try {
      const parsed = JSON.parse(raw) as PendingExtractionPayload;
      if (parsed.items?.length) {
        void reloadInvoices({ silent: true }).then(() => runExtractionQueue(parsed.items));
      }
    } catch {
      /* ignore */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une fois au montage après création depuis /invoices/new
  }, []);

  const handleJournalFromInvoice = async (id: string) => {
    setJournalFromInvoiceId(id);
    try {
      const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
      const res = await fetch("/api/journal/from-invoice", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({ invoiceId: id }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        alert("Écriture comptable créée à partir de la facture.");
      } else if (res.status === 409) {
        alert("Une écriture existe déjà pour cette facture.");
      } else {
        alert(json.error || `Erreur ${res.status}`);
      }
    } catch {
      alert("Erreur réseau lors de la création de l'écriture.");
    } finally {
      setJournalFromInvoiceId(null);
    }
  };

  const handleExtract = async (id: string) => {
    setExtractingId(id);
    setExtractionItemStatus((prev) => ({ ...prev, [id]: "extracting" }));
    setExtractResults((prev) => ({ ...prev, [id]: { ok: true, msg: "" } }));
    let extractOk = false;
    try {
      const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
      const res = await fetch(`/api/invoices/${id}/extract`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({ provider: extractProvider }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        extractOk = true;
        const d = json.data ?? {};
        const parts: string[] = [];
        const sym = currencySymbol(d.currency ?? null);
        if (d.fournisseur)   parts.push(d.fournisseur);
        if (typeof d.montantTTC === "number")
          parts.push(`TTC: ${Number(d.montantTTC).toFixed(2)} ${sym}`);
        if (typeof d.montantHT === "number")
          parts.push(`HT: ${Number(d.montantHT).toFixed(2)} ${sym}`);
        if (d.numeroFacture) parts.push(`N°${d.numeroFacture}`);
        const msg = parts.length > 0 ? `✓ ${parts.join(" · ")}` : "✓ Extrait (aucune donnée trouvée)";
        const fullMsg = json.warning ? `${msg} — ${json.warning}` : msg;
        setExtractResults((prev) => ({ ...prev, [id]: { ok: true, msg: fullMsg } }));
        patchInvoiceFromExtract(id, d as Record<string, unknown>);
      } else {
        setExtractResults((prev) => ({ ...prev, [id]: { ok: false, msg: `✗ ${json.error || `Erreur ${res.status}`}` } }));
      }
    } catch {
      setExtractResults((prev) => ({ ...prev, [id]: { ok: false, msg: "✗ Erreur réseau" } }));
    } finally {
      setExtractingId(null);
      setExtractionItemStatus((prev) => ({ ...prev, [id]: extractOk ? "done" : "error" }));
      setTimeout(() => setExtractResults((prev) => { const n = { ...prev }; delete n[id]; return n; }), 6000);
      setTimeout(() => {
        setExtractionItemStatus((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }, 5000);
    }
  };

  const applyConfirmedInvoices = (updated: Invoice[]) => {
    if (!updated.length) return;
    const byId = new Map(updated.map((inv) => [inv.id, inv]));
    setInvoices((prev) => prev.map((inv) => byId.get(inv.id) ?? inv));
    const links: Record<string, string> = {};
    updated.forEach((inv) => {
      if (inv.shareToken) {
        links[inv.id] = `${window.location.origin}/share/${inv.shareToken}`;
      }
    });
    if (Object.keys(links).length > 0) {
      setShareLinks((prev) => ({ ...prev, ...links }));
    }
  };

  const handleConfirmInvoices = async (ids: string[]) => {
    if (ids.length === 0) return;
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) return;

    const single = ids.length === 1 ? ids[0]! : null;
    if (single) setConfirmingId(single);
    else setConfirmAllBusy(true);

    try {
      const res = await fetch("/api/invoices/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify({ ids }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSendSuccessToast(json.error || "Erreur lors de la confirmation.");
        return;
      }

      if (Array.isArray(json.invoices)) {
        applyConfirmedInvoices(json.invoices as Invoice[]);
      }

      showSendSuccessToast(`${json.confirmed} facture(s) confirmée(s).`);
    } catch {
      showSendSuccessToast("Erreur réseau lors de la confirmation.");
    } finally {
      setConfirmingId(null);
      setConfirmAllBusy(false);
    }
  };

  const parseManualAmountInput = (raw: string): number | null | "invalid" => {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const n = Number(trimmed.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) return "invalid";
    return n;
  };

  const handleSaveOriginalName = async (inv: Invoice, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === inv.originalName) return;
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) return;
    setRenameSaving(true);
    try {
      const res = await fetch("/api/invoices", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify({ id: inv.id, originalName: trimmed }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(typeof err.error === "string" ? err.error : "Erreur lors du renommage.");
        return false;
      }
      const updated = (await res.json()) as Partial<Invoice> & { id: string };
      setInvoices((prev) =>
        prev.map((it) =>
          it.id === inv.id ? { ...it, ...updated, originalName: trimmed } : it,
        ),
      );
      return true;
    } finally {
      setRenameSaving(false);
    }
  };

  const openRenameDialog = (inv: Invoice) => {
    setRenameInvoice(inv);
    setRenameValue(inv.originalName);
    setOpenActionMenuId(null);
  };

  const handleSaveCurrency = async (inv: Invoice, code: string) => {
    const next = code.toUpperCase();
    if ((inv.currency ?? "EUR") === next) return;
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) return;
    setSavingCurrencyId(inv.id);
    try {
      const res = await fetch("/api/invoices", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify({ id: inv.id, currency: next }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(typeof err.error === "string" ? err.error : "Erreur lors de l'enregistrement de la devise.");
        return;
      }
      const updated = (await res.json()) as Partial<Invoice> & { id: string };
      setInvoices((prev) =>
        prev.map((it) => (it.id === inv.id ? { ...it, ...updated, currency: next } : it)),
      );
    } finally {
      setSavingCurrencyId(null);
    }
  };

  const handleSaveMontant = async (
    inv: Invoice,
    field: "ht" | "ttc",
    raw: string,
  ) => {
    const parsed = parseManualAmountInput(raw);
    if (parsed === "invalid") {
      setMessage("Montant invalide.");
      return;
    }

    const current =
      field === "ttc"
        ? inv.montantTTC ?? inv.amount ?? null
        : inv.montantHT ?? null;
    if (parsed === current) return;

    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) return;

    const saveKey = `${inv.id}:${field}`;
    setSavingMontantKey(saveKey);
    try {
      const payload: Record<string, unknown> = { id: inv.id };
      if (field === "ttc") payload.montantTTC = parsed;
      else payload.montantHT = parsed;

      const res = await fetch("/api/invoices", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(typeof err.error === "string" ? err.error : "Erreur lors de l'enregistrement du montant.");
        return;
      }
      const updated = (await res.json()) as Partial<Invoice> & { id: string };
      setInvoices((prev) =>
        prev.map((it) => (it.id === inv.id ? { ...it, ...updated } : it)),
      );
    } finally {
      setSavingMontantKey(null);
    }
  };

  const handleSetPayment = async (inv: Invoice, isPaid: boolean, paidDate?: string) => {
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) return;
    setSavingPaymentId(inv.id);
    try {
      const payload: Record<string, unknown> = {
        id: inv.id,
        isPaid,
      };
      if (paidDate !== undefined) {
        payload.paidDate = paidDate || null;
      } else if (!isPaid) {
        payload.paidDate = null;
      }
      const res = await fetch("/api/invoices", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${t}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return;
      const updated = (await res.json()) as Partial<Invoice> & { id: string };
      setInvoices((prev) =>
        prev.map((it) => (it.id === inv.id ? { ...it, ...updated } : it))
      );
    } finally {
      setSavingPaymentId(null);
    }
  };

  const handleFiscalAiAnalyze = async (inv: Invoice) => {
    setFiscalAiAnalyzingId(inv.id);
    try {
      const contextExtra = buildInvoiceContextForAi(inv);
      const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
      const res = await fetch("/api/ai", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({
          region: inv.region || "france",
          businessType: "eurl",
          provider: aiProvider,
          invoiceId: inv.id,
          ocrText: inv.ocrText || undefined,
          context: contextExtra,
          prompt:
            "Analyse cette facture sous l'angle fiscal et comptable : déductibilité TVA et charges, qualification des dépenses, risques, cohérence des montants. Propose des actions concrètes et les points de vigilance pour l'entreprise dans la région indiquée.",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFiscalAiModal({
          title: `Analyse fiscale — ${inv.originalName}`,
          body: typeof data.error === "string" ? data.error : `Erreur ${res.status}`,
        });
        return;
      }
      setFiscalAiModal({
        title: `Analyse fiscale — ${inv.originalName}`,
        body: typeof data.answer === "string" ? data.answer : "Aucune réponse.",
      });
    } catch {
      setFiscalAiModal({
        title: `Analyse fiscale — ${inv.originalName}`,
        body: "Erreur réseau ou service indisponible.",
      });
    } finally {
      setFiscalAiAnalyzingId(null);
    }
  };

  const fetchInvoiceFileBlob = async (inv: Invoice): Promise<Blob | null> => {
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) return null;
    try {
      const fileRes = await fetch(`/api/invoices/${inv.id}/file`, { headers: { Authorization: `Bearer ${t}` } });
      const contentType = fileRes.headers.get("content-type") || "";
      if (fileRes.ok && contentType.includes("application/json")) {
        const data = await fileRes.json().catch(() => ({}));
        if (typeof data.url !== "string") return null;
        const remote = await fetch(data.url);
        if (!remote.ok) return null;
        return await remote.blob();
      }
      if (fileRes.ok) return await fileRes.blob();
      return null;
    } catch {
      return null;
    }
  };

  const handleBulkDelete = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (!window.confirm(`Supprimer ${ids.length} facture(s) ? Cette action est irréversible.`)) return;
    setBulkDeleting(true);
    setMessage("");
    try {
      const results = await Promise.all(
        ids.map(async (id) => {
          const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
          const res = await fetch(`/api/invoices/${id}`, {
            method: "DELETE",
            ...(t ? { headers: { Authorization: `Bearer ${t}` } } : {}),
          });
          return { id, ok: res.ok };
        })
      );
      const removed = results.filter((r) => r.ok).map((r) => r.id);
      setInvoices((prev) => prev.filter((i) => !removed.includes(i.id)));
      setSelectedIds([]);
      setMessage(`${removed.length} facture(s) supprimée(s).`);
    } catch {
      setMessage("Erreur lors de la suppression groupée.");
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleDelete = async (inv: Invoice) => {
    if (!window.confirm(`Supprimer la facture "${inv.fournisseur ?? inv.originalName}" ?\nCette action est irréversible.`)) return;
    setDeletingId(inv.id);
    try {
      const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
      const res = await fetch(`/api/invoices/${inv.id}`, {
        method: "DELETE",
        ...(t ? { headers: { Authorization: `Bearer ${t}` } } : {}),
      });
      if (res.ok) {
        setInvoices((prev) => prev.filter((i) => i.id !== inv.id));
        setSelectedIds((prev) => prev.filter((id) => id !== inv.id));
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Erreur lors de la suppression.");
      }
    } catch {
      alert("Erreur réseau lors de la suppression.");
    } finally {
      setDeletingId(null);
    }
  };


  const openInvoiceDocument = async (invId: string) => {
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) { setMessage("Connectez-vous pour télécharger le document."); return; }
    try {
      const res = await fetch(`/api/invoices/${invId}/file`, { headers: { Authorization: `Bearer ${t}` } });
      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.includes("application/json")) {
        const data = await res.json().catch(() => ({}));
        if (typeof data.url === "string") {
          const a = document.createElement("a");
          a.href = data.url; a.download = ""; a.rel = "noopener noreferrer";
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          return;
        }
        setMessage(typeof data.error === "string" ? data.error : "Téléchargement impossible.");
        return;
      }
      if (res.ok) {
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = blobUrl; a.download = "document.pdf";
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      }
      const err = await res.json().catch(() => ({}));
      setMessage(typeof err.error === "string" ? err.error : "Téléchargement impossible.");
    } catch {
      setMessage("Erreur réseau lors du téléchargement.");
    }
  };

  const closeDocumentPreview = () => {
    if (previewUrl?.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
    setPreviewOpen(false);
    setPreviewUrl(null);
    setPreviewImageMode(false);
  };

  const previewInvoiceDocument = async (invId: string, title: string) => {
    const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
    if (!t) { setMessage("Connectez-vous pour voir le document."); return; }
    try {
      const res = await fetch(`/api/invoices/${invId}/file?disposition=inline`, { headers: { Authorization: `Bearer ${t}` } });
      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.includes("application/json")) {
        const data = await res.json().catch(() => ({}));
        if (typeof data.url === "string") {
          setPreviewTitle(title);
          setPreviewUrl(data.url);
          setPreviewImageMode(isLikelyImagePreviewUrl(data.url));
          setPreviewOpen(true);
          return;
        }
        setMessage(typeof data.error === "string" ? data.error : "Aperçu impossible.");
        return;
      }
      if (res.ok) {
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const mime = blob.type || contentType;
        setPreviewTitle(title);
        setPreviewUrl(blobUrl);
        setPreviewImageMode(mime.startsWith("image/"));
        setPreviewOpen(true);
        return;
      }
      const err = await res.json().catch(() => ({}));
      setMessage(typeof err.error === "string" ? err.error : "Aperçu impossible.");
    } catch {
      setMessage("Erreur réseau lors de l'aperçu.");
    }
  };

  const handleShare = async (id: string) => {
    setSharingId(id);
    try {
      const t = token ?? (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null);
      const res = await fetch(`/api/invoices/${id}/share`, {
        method: "POST",
        ...(t ? { headers: { Authorization: `Bearer ${t}` } } : {}),
      });
      if (res.ok) {
        const data = await res.json();
        setShareLinks((prev) => ({ ...prev, [id]: data.url }));
        await navigator.clipboard.writeText(data.url).catch(() => {});
        alert(`Lien copié !\n${data.url}`);
      }
    } catch { /* silent */ }
    finally { setSharingId(null); }
  };

  const exportPDF = async () => {
    if (selectedIds.length === 0) {
      setMessage("Cochez au moins une facture dans le tableau, puis cliquez sur Export PDF.");
      return;
    }
    if (selectedIds.length > MAX_PDF_INVOICES) {
      setMessage(
        `Export PDF : maximum ${MAX_PDF_INVOICES} factures à la fois (${selectedIds.length} sélectionnées). Désélectionnez-en une partie ou exportez en plusieurs fois.`,
      );
      return;
    }
    setExportingPdf(true);
    setMessage("");
    try {
      const t = typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null;
      const res = await fetch("/api/export/pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({ ids: selectedIds }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage(typeof err.error === "string" ? err.error : `Export PDF impossible (${res.status}).`);
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition");
      const m = cd?.match(/filename="([^"]+)"/);
      const name = m?.[1] ?? `factures_selection_${new Date().toISOString().slice(0, 10)}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMessage(`PDF téléchargé (${selectedIds.length} facture(s)).`);
    } catch (e) {
      setMessage(`Export PDF : ${(e as Error).message || "erreur réseau"}`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleImapImport = async () => {
    setImapImporting(true);
    setImapResult(null);
    if (imapUser) window.localStorage.setItem("imap-user", imapUser);
    try {
      const t = typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null;
      const res = await fetch("/api/email-import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
        },
        body: JSON.stringify({
          host: imapHost,
          port: parseInt(imapPort),
          user: imapUser,
          password: imapPass,
          region: imapRegion,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setImapResult(data);
      if (res.ok && (data.imported ?? 0) > 0) {
        await reloadInvoices();
        setActiveTab("invoices");
      }
    } catch (e) {
      setImapResult({ error: (e as Error).message || "Erreur réseau" });
    } finally {
      setImapImporting(false);
    }
  };

  const hasActiveFilters =
    filterRegion ||
    filterInvoiceType ||
    filterStatus ||
    filterCategory ||
    filterDateFrom ||
    filterDateTo ||
    filterCurrency;

  const allVisibleSelected =
    displayedInvoices.length > 0 && displayedInvoices.every((i) => selectedIds.includes(i.id));

  const actionMenuInvoice = openActionMenuId
    ? displayedInvoices.find((i) => i.id === openActionMenuId)
    : undefined;

  const pendingExtractionInvoices = useMemo(
    () =>
      invoices.filter((inv) => {
        if (!inv.fileUrl) return false;
        return !isInvoiceExtractionDone(inv);
      }),
    [invoices],
  );

  const pendingConfirmationInvoices = useMemo(
    () => invoices.filter((inv) => isAwaitingUserConfirmation(inv)),
    [invoices],
  );

  const readyForCabinetInView = useMemo(
    () =>
      displayedInvoices.filter(
        (inv) =>
          inv.fileUrl &&
          isInvoiceExtractionDone(inv) &&
          (!activeCabinetRegionKey ||
            !isSentToCabinetRegion(inv, activeCabinetRegionKey)) &&
          inv.status !== "archived",
      ),
    [displayedInvoices, activeCabinetRegionKey],
  );

  const activeCabinetRegion = activeCabinetRegionKey;

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col px-4 py-3 sm:px-6 lg:px-8">
      {previewOpen && previewUrl && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-slate-900/80">
          <div className="flex h-full w-full flex-col overflow-hidden bg-white">
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-2">
              <p className="truncate text-xs font-medium text-slate-800">{previewTitle}</p>
              <button
                type="button"
                onClick={closeDocumentPreview}
                className="rounded px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100"
              >
                Fermer
              </button>
            </div>
            {previewImageMode && !isLikelyPdfPreview(previewTitle, previewUrl) ? (
              <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-slate-100 p-3">
                <img
                  src={previewUrl}
                  alt={previewTitle}
                  className="mx-auto block h-auto max-h-[calc(100dvh-5.5rem)] w-auto max-w-full object-contain [image-rendering:auto]"
                />
              </div>
            ) : (
              <iframe src={previewUrl} title="Aperçu document" className="min-h-0 flex-1 w-full border-0" />
            )}
          </div>
        </div>
      )}

      <div className="w-full max-w-none min-w-0 space-y-2 sm:space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="hidden min-w-0 sm:block">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Factures</h1>
            <p className="mt-1 text-sm text-slate-500">
              {cabinetFeatureOn
                ? "Extraction, confirmation, puis envoi au cabinet."
                : "Extraction et suivi des pièces."}
            </p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <Link href="/fichiers" className="font-medium text-indigo-700 hover:text-indigo-900">
                Pièces jointes
              </Link>
              <Link href="/comptabilite/operations" className="font-medium text-indigo-700 hover:text-indigo-900">
                Écritures
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:flex sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={() => applyFilters()}
              className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 sm:px-3 sm:py-2"
            >
              Actualiser
            </button>
            <button
              type="button"
              onClick={() => void exportPDF()}
              disabled={exportingPdf || selectedIds.length === 0}
              title={`Exporte uniquement les lignes cochées (max. ${MAX_PDF_INVOICES}).`}
              className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 sm:px-3 sm:py-2"
            >
              {exportingPdf ? "PDF…" : "PDF"}
            </button>
            <Link
              href="/invoices/new"
              className="rounded-xl bg-slate-900 px-3 py-2 text-center text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800 sm:px-3.5"
            >
              Nouvelle facture
            </Link>
          </div>
        </div>

        {message && (
          <div className={`border-b border-slate-200 pb-2 text-xs ${message.includes("Erreur") || message.includes("impossible") || message.includes("vide") ? "text-slate-800" : "text-slate-700"}`}>
            {message}
            <button type="button" onClick={() => setMessage("")} className="ml-2 text-slate-500 hover:text-slate-900">Fermer</button>
          </div>
        )}

        {extractionQueue && (
          <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3">
            <p className="text-xs font-semibold text-blue-900">
              Extraction en cours {extractionQueue.current}/{extractionQueue.total}
              {extractionQueue.ok + extractionQueue.fail > 0
                ? ` — ${extractionQueue.ok} OK${extractionQueue.fail ? `, ${extractionQueue.fail} erreur(s)` : ""}`
                : ""}
            </p>
            {extractionQueue.currentLabel && (
              <p className="mt-1 truncate text-[11px] text-blue-800">{extractionQueue.currentLabel}</p>
            )}
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-blue-100">
              <div
                className="h-full bg-blue-600 transition-all duration-300"
                style={{ width: `${Math.round((extractionQueue.current / extractionQueue.total) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {!extractionQueue && pendingExtractionInvoices.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5">
            <p className="text-[11px] text-amber-900">
              {pendingExtractionInvoices.length} facture(s) en attente d&apos;extraction
            </p>
            <button
              type="button"
              disabled={!!extractingId}
              onClick={() =>
                void runExtractionQueue(
                  pendingExtractionInvoices.map((inv) => ({
                    id: inv.id,
                    label: inv.originalName,
                  })),
                )
              }
              className="rounded bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
            >
              Extraire tout
            </button>
          </div>
        )}

        {!extractionQueue && pendingConfirmationInvoices.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-100 bg-indigo-50 px-4 py-3">
            <p className="min-w-0 text-sm font-medium text-indigo-950">
              {pendingConfirmationInvoices.length} facture(s) extraite(s) — vérifiez les montants puis confirmez
            </p>
            <button
              type="button"
              disabled={confirmAllBusy || !!confirmingId}
              onClick={() =>
                void handleConfirmInvoices(pendingConfirmationInvoices.map((inv) => inv.id))
              }
              className="shrink-0 rounded-xl bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50"
            >
              {confirmAllBusy ? "Confirmation…" : "Confirmer tout"}
            </button>
          </div>
        )}

        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <button
            type="button"
            onClick={() => switchToInvoicesTab()}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === "invoices"
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            Toutes
            {invoices.length > 0 && (
              <span className={`ml-1.5 tabular-nums ${activeTab === "invoices" ? "text-white/80" : "text-slate-500"}`}>
                {invoices.length}
              </span>
            )}
          </button>
          {cabinetFeatureOn &&
            cabinetRegions.map((regionKey) => (
              <button
                key={regionKey}
                type="button"
                onClick={() => switchToCabinetTab(regionKey)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                  activeTab === `cabinet-${regionKey}`
                    ? "bg-emerald-800 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {regionDisplayLabel(regionKey)}
                <span className="ml-1.5 tabular-nums opacity-70">{cabinetExtractedTotal}</span>
              </button>
            ))}
          {cabinetFeatureOn && cabinetRegions.length === 0 && (
            <Link
              href="/settings"
              className="shrink-0 rounded-full bg-indigo-50 px-3.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              Configurer un cabinet
            </Link>
          )}
          <button
            type="button"
            onClick={() => setActiveTab("email")}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              activeTab === "email"
                ? "bg-slate-900 text-white"
                : "bg-slate-100 text-slate-600 hover:bg-slate-200"
            }`}
          >
            Import email
          </button>
        </div>

        {/* ============================================================ */}
        {/* TAB: FACTURES */}
        {/* ============================================================ */}
        {(activeTab === "invoices" || isCabinetTab(activeTab)) && (
          <div className="w-full min-w-0 max-w-full">
            {isCabinetTab(activeTab) && activeCabinetRegion && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-100 bg-emerald-50/60 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-emerald-950">
                    Envoi vers le cabinet {regionDisplayLabel(activeCabinetRegion)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-emerald-900/80">
                    Toutes les factures <strong>déjà extraites</strong> sont listées ici (quel que soit leur pays
                    d’origine). Le bouton Envoyer transmet au cabinet{" "}
                    <strong>{regionDisplayLabel(activeCabinetRegion)}</strong> uniquement — jamais d’envoi automatique.
                    Les non extraites restent sur « Toutes les factures ».
                  </p>
                </div>
                {readyForCabinetInView.length > 0 && (
                  <button
                    type="button"
                    onClick={() => openSendCabinetModal(readyForCabinetInView)}
                    className="shrink-0 rounded-lg bg-emerald-800 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-900"
                  >
                    Envoyer {readyForCabinetInView.length} facture(s) au cabinet
                  </button>
                )}
              </div>
            )}

            <div className="relative">
              <input
                type="search"
                value={nameQuery}
                onChange={(e) => setNameQuery(e.target.value)}
                placeholder="Rechercher une facture…"
                aria-label="Rechercher par nom de facture"
                className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-3 pr-9 text-sm text-slate-900 shadow-sm outline-none placeholder:text-slate-400 focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
              />
              {nameQuery && (
                <button
                  type="button"
                  onClick={() => setNameQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 text-xs text-slate-400 hover:text-slate-700"
                  aria-label="Effacer la recherche"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 sm:hidden">
              <div className="inline-flex min-w-0 flex-1 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => switchInvoiceKind("achat")}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                    invoiceKind === "achat" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Achat
                </button>
                <button
                  type="button"
                  onClick={() => switchInvoiceKind("vente")}
                  className={`flex-1 rounded-lg py-2 text-xs font-semibold ${
                    invoiceKind === "vente" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                  }`}
                >
                  Vente
                </button>
              </div>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen((v) => !v)}
                className={`h-10 shrink-0 rounded-xl border px-3 text-xs font-semibold ${
                  mobileFiltersOpen
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-800"
                }`}
              >
                {mobileFiltersOpen ? "Fermer" : "Filtres"}
              </button>
            </div>
            <div className={`${mobileFiltersOpen ? "block" : "hidden"} rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:block`}>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                <div className="col-span-2 hidden w-full rounded-xl bg-slate-100 p-1 sm:col-span-1 sm:inline-flex sm:w-auto">
                  <button
                    type="button"
                    onClick={() => switchInvoiceKind("achat")}
                    className={`flex-1 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:flex-none sm:py-1.5 ${
                      invoiceKind === "achat" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                    }`}
                  >
                    Achat
                  </button>
                  <button
                    type="button"
                    onClick={() => switchInvoiceKind("vente")}
                    className={`flex-1 rounded-lg px-3.5 py-2 text-xs font-semibold transition sm:flex-none sm:py-1.5 ${
                      invoiceKind === "vente" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
                    }`}
                  >
                    Vente
                  </button>
                </div>

                {!isCabinetTab(activeTab) && (
                  <select
                    aria-label="Région"
                    value={filterRegion}
                    onChange={(e) => { setFilterRegion(e.target.value); applyFilters({ reg: e.target.value }); }}
                    className="col-span-2 h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200 sm:col-span-1 sm:h-9 sm:w-auto"
                  >
                    <option value="">Tous les pays</option>
                    {IMAP_REGION_OPTIONS_SORTED.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                )}

                <select
                  aria-label="Statut"
                  value={filterStatus}
                  onChange={(e) => { setFilterStatus(e.target.value); applyFilters({ status: e.target.value }); }}
                  className="col-span-2 h-10 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200 sm:col-span-1 sm:h-9 sm:w-auto"
                >
                  <option value="">Tous les statuts</option>
                  <option value="to_confirm">À confirmer</option>
                  <option value="confirmed">Confirmées</option>
                  {cabinetFeatureOn && (
                    <>
                      <option value="to_send">Prêtes à envoyer</option>
                      <option value="sent">Envoyées au cabinet</option>
                    </>
                  )}
                  <option value="not_extracted">À extraire</option>
                  <option value="archived">Archivées</option>
                </select>

                <input
                  type="date"
                  aria-label="Date de début"
                  value={filterDateFrom}
                  onChange={(e) => { setFilterDateFrom(e.target.value); applyFilters({ dateFrom: e.target.value }); }}
                  className="h-10 min-w-0 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-800 shadow-sm focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200 sm:h-9"
                />
                <input
                  type="date"
                  aria-label="Date de fin"
                  value={filterDateTo}
                  onChange={(e) => { setFilterDateTo(e.target.value); applyFilters({ dateTo: e.target.value }); }}
                  className="h-10 min-w-0 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-800 shadow-sm focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-200 sm:h-9"
                />

                <button
                  type="button"
                  aria-expanded={moreFiltersOpen}
                  onClick={() => setMoreFiltersOpen((v) => !v)}
                  className={`col-span-2 h-10 rounded-xl border px-3 text-xs font-semibold shadow-sm transition sm:col-span-1 sm:h-9 ${
                    moreFiltersOpen
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {moreFiltersOpen ? "Moins de filtres" : "Plus de filtres"}
                </button>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="col-span-2 h-9 rounded-xl px-2 text-left text-xs font-medium text-slate-500 hover:text-slate-900 sm:col-span-1 sm:text-center"
                  >
                    Réinitialiser
                  </button>
                )}
              </div>

              {moreFiltersOpen && (
                <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="block text-xs font-medium text-slate-600">
                    Type
                    <select
                      value={filterInvoiceType}
                      onChange={(e) => { setFilterInvoiceType(e.target.value); applyFilters({ invoiceType: e.target.value }); }}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-200"
                    >
                      <option value="">Tous</option>
                      <option value="achat">Achat</option>
                      <option value="vente">Vente</option>
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Catégorie
                    <select
                      value={filterCategory}
                      onChange={(e) => { setFilterCategory(e.target.value); applyFilters({ categ: e.target.value }); }}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-200"
                    >
                      <option value="">Toutes</option>
                      {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Devise
                    <select
                      value={filterCurrency}
                      onChange={(e) => { setFilterCurrency(e.target.value); applyFilters({ currency: e.target.value }); }}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-200"
                    >
                      <option value="">Toutes</option>
                      {CURRENCY_OPTIONS.map((c) => (
                        <option key={c.code} value={c.code}>{c.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Extraction
                    <select
                      value={extractProvider}
                      onChange={(e) => setExtractProvider(e.target.value as InvoiceExtractProvider)}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-200"
                    >
                      <option value="rules">Sans IA (OCR)</option>
                      <option value="claude">Avec IA (Claude vision)</option>
                      <option value="openai">Avec IA (GPT vision)</option>
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-slate-600">
                    Analyse IA
                    <select
                      value={aiProvider}
                      onChange={(e) => setAiProvider(e.target.value as "openai" | "claude" | "perplexity")}
                      className="mt-1 h-9 w-full rounded-xl border border-slate-200 bg-white px-2.5 text-xs text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-slate-200"
                    >
                      <option value="claude">Claude</option>
                      <option value="openai">ChatGPT</option>
                      <option value="perplexity">Perplexity</option>
                    </select>
                  </label>
                </div>
              )}
            </div>

            {/* Totaux par devise */}
            {!loadingList && filterCurrency && currencyTotals && (
              <div className="border-b border-slate-200 bg-indigo-50/60 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                  <p className="text-[11px] font-semibold text-indigo-900">
                    {invoiceKind === "vente" ? "Recettes" : "Dépenses"} — {filterCurrency}
                    <span className="ml-1 font-normal text-indigo-700">
                      ({currencyTotals.count} facture{currencyTotals.count > 1 ? "s" : ""})
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-4 text-[11px]">
                    <span className="text-slate-600">
                      Total HT{" "}
                      <strong className="font-mono text-slate-900">
                        {currencyTotals.withHT > 0
                          ? `${currencyTotals.totalHT.toFixed(2)} ${currencyTotals.symbol}`
                          : "—"}
                      </strong>
                    </span>
                    <span className="text-slate-600">
                      Total TTC{" "}
                      <strong className="font-mono text-slate-900">
                        {currencyTotals.withTTC > 0
                          ? `${currencyTotals.totalTTC.toFixed(2)} ${currencyTotals.symbol}`
                          : "—"}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {!loadingList && !filterCurrency && currencyBreakdown.length > 1 && (
              <div className={`${mobileFiltersOpen ? "flex" : "hidden"} -mx-4 items-center gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden`}>
                <p className="shrink-0 text-xs font-medium text-slate-500">
                  {invoiceKind === "vente" ? "Recettes" : "Dépenses"}
                </p>
                {currencyBreakdown.map((row) => (
                  <button
                    key={row.code}
                    type="button"
                    onClick={() => {
                      setFilterCurrency(row.code);
                      applyFilters({ currency: row.code });
                    }}
                    className="shrink-0 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-sm transition hover:border-indigo-300 hover:bg-indigo-50"
                  >
                    <span className="font-semibold text-slate-800">{row.code}</span>
                    <span className="ml-1.5 font-mono text-slate-700">
                      {row.totalTTC > 0 ? `${row.totalTTC.toFixed(2)} ${row.symbol}` : "—"}
                    </span>
                    <span className="ml-1 text-slate-400">{row.count}</span>
                  </button>
                ))}
              </div>
            )}

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-indigo-50/40 px-2 py-2 text-[11px]">
                <span className="font-medium text-slate-700">
                  {selectedIds.length} sélectionné(s)
                </span>
                {cabinetFeatureOn && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const picked = displayedInvoices.filter((i) => selectedIds.includes(i.id));
                        if (picked.length === 0) return;
                        openScheduleCabinetModal(picked);
                      }}
                      className="rounded border border-indigo-600 bg-indigo-50 px-2 py-1 font-medium text-indigo-900 hover:bg-indigo-100"
                    >
                      Planifier envoi cabinet
                    </button>
                    {isCabinetTab(activeTab) && (
                      <button
                        type="button"
                        onClick={() => {
                          const picked = displayedInvoices.filter((i) => selectedIds.includes(i.id));
                          if (picked.length === 0) return;
                          openSendCabinetModal(picked);
                        }}
                        className="rounded border border-emerald-700 bg-emerald-50 px-2 py-1 font-medium text-emerald-900 hover:bg-emerald-100"
                      >
                        Envoyer maintenant
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  disabled={bulkDeleting}
                  onClick={() => void handleBulkDelete()}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {bulkDeleting ? "Suppression…" : "Supprimer"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-slate-500 underline hover:text-slate-800"
                >
                  Tout désélectionner
                </button>
                <span className="text-slate-400">
                  Export PDF (en-tête) : cette sélection, max. {MAX_PDF_INVOICES} / fichier.
                </span>
              </div>
            )}

            {/* Table */}
            <div className="min-w-0 max-w-full">
              {loadingList ? (
                <div className="p-4 space-y-2">
                  {[0, 1, 2, 3].map((i) => <div key={i} className="h-8 rounded bg-slate-100 animate-pulse" />)}
                </div>
              ) : displayedInvoices.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <p className="text-xs font-medium text-slate-600">
                    {isCabinetTab(activeTab)
                      ? "Aucune facture extraite pour ce cabinet"
                      : "Aucune facture trouvée"}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {isCabinetTab(activeTab)
                      ? "Les factures non extraites restent sur l’onglet « Toutes les factures ». Extrayez-les puis revenez ici."
                      : `${hasActiveFilters ? "Modifiez les filtres ou " : ""}ajoutez une facture ou importez depuis votre email.`}
                  </p>
                  <div className="mt-3 flex justify-center gap-2">
                    <Link
                      href="/invoices/new"
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-slate-800"
                    >
                      Nouvelle facture
                    </Link>
                    <button
                      type="button"
                      onClick={() => setActiveTab("email")}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                      Import email
                    </button>
                  </div>
                </div>
              ) : (
                <>
                <ul className="space-y-2 lg:hidden">
                  {invoicesGroupedByMonth.map(({ monthKey, label, items }) => (
                    <li key={monthKey}>
                      <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {label}
                      </p>
                      <ul className="space-y-2">
                        {items.map((inv) => {
                          const montantTTC = inv.montantTTC ?? inv.amount;
                          const invSymbol = currencySymbol(inv.currency ?? "EUR");
                          const title = inv.fournisseur?.trim() || inv.originalName;
                          const scheduledLabel = formatCabinetScheduledSendFr(inv.cabinetScheduledSendAt);
                          const wf =
                            isCabinetTab(activeTab) && activeCabinetRegionKey
                              ? invoiceWorkflowBadge(inv, { cabinetRegion: activeCabinetRegionKey })
                              : invoiceWorkflowBadge(inv);
                          return (
                            <li
                              key={inv.id}
                              className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 shadow-sm ${
                                scheduledLabel
                                  ? "border-indigo-200 bg-indigo-50/40"
                                  : "border-slate-200 bg-white"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={selectedIds.includes(inv.id)}
                                onChange={(e) => {
                                  setSelectedIds((prev) =>
                                    e.target.checked
                                      ? [...prev, inv.id]
                                      : prev.filter((x) => x !== inv.id),
                                  );
                                }}
                                aria-label={`Sélectionner ${inv.originalName}`}
                                className="h-4 w-4 shrink-0 rounded border-slate-300"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium text-slate-900">{title}</p>
                                <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                  {inv.invoiceDate
                                    ? new Date(inv.invoiceDate).toLocaleDateString("fr-FR")
                                    : inv.createdAt
                                      ? new Date(inv.createdAt).toLocaleDateString("fr-FR")
                                      : "—"}
                                  {montantTTC != null ? ` · ${Number(montantTTC).toFixed(2)} ${invSymbol}` : ""}
                                </p>
                                <span className="mt-1 flex flex-wrap items-center gap-1">
                                  <span
                                    className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${invoiceWorkflowBadgeClass(wf.tone)}`}
                                  >
                                    {wf.label}
                                  </span>
                                  {scheduledLabel && (
                                    <span
                                      className="mt-1 inline-flex w-fit whitespace-nowrap rounded-full bg-indigo-700 px-2 py-0.5 text-[10px] font-semibold text-white"
                                      title="Envoi au cabinet planifié"
                                    >
                                      Planifié · {scheduledLabel}
                                    </span>
                                  )}
                                </span>
                              </div>
                              <button
                                type="button"
                                data-invoice-menu-button={inv.id}
                                data-invoice-action-menu={inv.id}
                                aria-expanded={openActionMenuId === inv.id}
                                aria-haspopup="menu"
                                aria-label="Autres actions"
                                onClick={() =>
                                  setOpenActionMenuId((prev) => (prev === inv.id ? null : inv.id))
                                }
                                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-lg leading-none text-slate-700"
                              >
                                ⋮
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </li>
                  ))}
                </ul>
                <div className="hidden min-w-0 max-w-full overflow-x-auto lg:block lg:overflow-x-hidden">
                <table className="w-max min-w-[56rem] table-auto text-[11px] lg:w-full lg:min-w-0 lg:max-w-full lg:table-fixed [&_th]:whitespace-nowrap">
                  <thead>
                    <tr className="border-b border-slate-100 bg-slate-50 text-left">
                      <th className="w-7 px-0.5 py-2 text-center">
                        <input
                          ref={selectAllHeaderRef}
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds(displayedInvoices.map((i) => i.id));
                            } else {
                              setSelectedIds([]);
                            }
                          }}
                          aria-label="Tout sélectionner"
                          className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                        />
                      </th>
                      <th className="w-[4.25rem] px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">N° Facture</th>
                      <th className="w-[4.25rem] px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500" title="Date d'ajout">Ajout</th>
                      <th className="w-[4.25rem] px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500" title="Date sur la facture (IA)">Date facture</th>
                      <th className="min-w-0 px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Client / Fournisseur</th>
                      {showAddedByColumn && (
                        <th className="w-[5.5rem] min-w-0 px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          Ajouté par
                        </th>
                      )}
                      <th className="min-w-0 px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500">Référence</th>
                      <th className="w-9 px-0.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-center">Devise</th>
                      <th className="w-[4.25rem] px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-right">Montant HT</th>
                      <th className="w-[3.75rem] px-0.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-center">Règlé</th>
                      <th className="w-[4.25rem] px-1 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-right">Montant TTC</th>
                      <th className="w-[3.75rem] px-0.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-center">Statut</th>
                      {isCabinetTab(activeTab) && cabinetFeatureOn && (
                        <th className="w-[4.5rem] px-0.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-center">
                          Envoi cabinet
                        </th>
                      )}
                      <th className="w-[5.25rem] px-0.5 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 text-right">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {invoicesGroupedByMonth.map(({ monthKey, label, items }) => {
                      const monthIds = items.map((i) => i.id);
                      return (
                      <Fragment key={monthKey}>
                        <tr className="border-y border-slate-800 bg-slate-700">
                          <td className="w-7 px-0.5 py-2.5 text-center align-middle">
                            <SelectManyCheckbox
                              ids={monthIds}
                              selectedIds={selectedIds}
                              onToggle={() => toggleSelectMany(monthIds)}
                              ariaLabel={`Sélectionner ${label}`}
                            />
                          </td>
                          <td colSpan={invoiceTableColCount - 1} className="px-2 py-2.5">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <span className="text-xs font-bold tracking-wide text-white">{label}</span>
                              <span className="text-[10px] font-medium text-slate-300">
                                {items.length} facture{items.length > 1 ? "s" : ""}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {items.map((inv) => {
                      const montantTTC = inv.montantTTC ?? inv.amount;
                      const montantHT  = inv.montantHT;
                      const invCurrency = inv.currency ?? "EUR";
                      const invSymbol   = currencySymbol(invCurrency);
                      const paidAmount = extractPaidAmount(inv.ocrText);
                      const aiPaidFlag = extractAiPaidFlag(inv.ocrText);
                      const isPaidManual = invoiceIsPaidForUi(inv);
                      const paidDateValue = inv.paidDate ? new Date(inv.paidDate).toISOString().slice(0, 10) : "";
                      const dateAjout  = inv.createdAt ? new Date(inv.createdAt).toLocaleDateString("fr-FR") : "—";
                      const dateFacture = inv.invoiceDate ? new Date(inv.invoiceDate).toLocaleDateString("fr-FR") : "—";
                      const scheduledLabel = formatCabinetScheduledSendFr(inv.cabinetScheduledSendAt);
                      const regionLabel = regionDisplayLabel(inv.region);
                      return (
                        <tr key={inv.id} className="hover:bg-slate-50 transition-colors">
                          <td className="w-7 px-0.5 py-1.5 text-center align-middle">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(inv.id)}
                              onChange={(e) => {
                                e.stopPropagation();
                                setSelectedIds((prev) =>
                                  e.target.checked
                                    ? [...prev, inv.id]
                                    : prev.filter((x) => x !== inv.id)
                                );
                              }}
                              aria-label={`Sélectionner ${inv.originalName}`}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                            />
                          </td>
                          <td className="min-w-0 px-1 py-1.5">
                            <div className="flex min-w-0 flex-col gap-0">
                              <span className="truncate font-mono text-[11px] font-semibold text-slate-800">
                                {inv.numeroFacture ?? <span className="text-slate-300 font-normal italic">—</span>}
                              </span>
                              <span className="truncate text-[10px] text-slate-400">{regionLabel}</span>
                            </div>
                          </td>
                          <td className="px-1 py-1.5 text-[11px] text-slate-600">{dateAjout}</td>
                          <td className="px-1 py-1.5 text-[11px] text-slate-600">{dateFacture}</td>
                          <td className="min-w-0 px-1 py-1.5">
                            <p className="truncate text-[11px] font-medium text-slate-900">
                              {inv.fournisseur ?? <span className="text-slate-400 font-normal italic">{inv.originalName}</span>}
                            </p>
                            <p className="truncate text-[10px] text-slate-400">
                              {(inv.invoiceType ?? "achat") === "vente" ? "Facture de vente" : "Facture d'achat"}
                            </p>
                            {inv.category && <p className="truncate text-[10px] text-slate-400">{inv.category}</p>}
                            {cabinetFeatureOn && scheduledLabel && (
                              <span
                                className="mt-1 inline-flex w-fit whitespace-nowrap rounded-full bg-indigo-700 px-2 py-0.5 text-[10px] font-semibold text-white"
                                title="Envoi au cabinet planifié"
                              >
                                Planifié · {scheduledLabel}
                              </span>
                            )}
                          </td>
                          {showAddedByColumn && (
                            <td className="min-w-0 px-1 py-1.5">
                              <p className="truncate text-[10px] font-medium text-slate-700">
                                {inv.submittedByName || inv.submittedByEmail || "—"}
                              </p>
                              {inv.submittedByEmail && (
                                <p className="truncate text-[9px] text-slate-400">{inv.submittedByEmail}</p>
                              )}
                            </td>
                          )}
                          <td className="min-w-0 px-1 py-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <ExtractionStatusIndicator
                                status={
                                  extractionItemStatus[inv.id]
                                  ?? (extractingId === inv.id ? "extracting" : undefined)
                                }
                              />
                              <button
                                type="button"
                                title="Renommer la facture"
                                onClick={() => openRenameDialog(inv)}
                                className="max-w-full truncate text-left text-[10px] text-slate-500 underline decoration-slate-300 decoration-dotted underline-offset-2 hover:text-slate-800"
                              >
                                {inv.originalName}
                              </button>
                            </div>
                          </td>
                          <td className="px-0.5 py-1.5 text-center">
                            <select
                              value={invCurrency}
                              onChange={(e) => void handleSaveCurrency(inv, e.target.value)}
                              disabled={savingCurrencyId === inv.id}
                              title="Modifier la devise"
                              className={`max-w-[4.25rem] rounded border border-slate-200 bg-white px-0.5 py-0.5 text-[10px] font-semibold focus:border-slate-400 focus:outline-none disabled:opacity-50 ${
                                invCurrency === "EUR" ? "text-blue-700"
                                : invCurrency === "GBP" ? "text-violet-700"
                                : invCurrency === "USD" ? "text-green-700"
                                : invCurrency === "CNY" ? "text-red-700"
                                : invCurrency === "GHS" ? "text-amber-700"
                                : invCurrency === "XOF" || invCurrency === "XAF" ? "text-slate-800"
                                : "text-slate-600"
                              }`}
                            >
                              {CURRENCY_OPTIONS.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.code}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-1 py-1.5 text-right font-mono text-[11px] text-slate-700">
                            <div className="flex items-center justify-end gap-0.5">
                              <input
                                key={`ht-${inv.id}-${montantHT ?? "empty"}`}
                                type="text"
                                inputMode="decimal"
                                defaultValue={montantHT != null ? montantHT.toFixed(2) : ""}
                                placeholder="—"
                                disabled={savingMontantKey === `${inv.id}:ht`}
                                title="Modifier le montant HT"
                                onBlur={(e) => void handleSaveMontant(inv, "ht", e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                }}
                                className="w-full min-w-0 max-w-[4.5rem] rounded border border-transparent bg-transparent px-0.5 py-0 text-right text-[11px] text-slate-700 placeholder:text-slate-300 hover:border-slate-200 focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-slate-300 disabled:opacity-50"
                              />
                              <span className="shrink-0 text-[10px] text-slate-400">{invSymbol}</span>
                            </div>
                          </td>
                          <td className="px-0.5 py-1.5 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <select
                                value={isPaidManual ? "yes" : "no"}
                                onChange={(e) => {
                                  const yes = e.target.value === "yes";
                                  void handleSetPayment(inv, yes);
                                }}
                                disabled={savingPaymentId === inv.id}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 focus:outline-none"
                              >
                                <option value="no">Non</option>
                                <option value="yes">Oui</option>
                              </select>
                              {isPaidManual && (
                                <input
                                  type="date"
                                  value={paidDateValue}
                                  onChange={(e) => void handleSetPayment(inv, true, e.target.value)}
                                  disabled={savingPaymentId === inv.id}
                                  className="rounded border border-slate-200 bg-white px-1 py-0.5 text-[10px] text-slate-700 focus:outline-none"
                                />
                              )}
                              {aiPaidFlag === true && paidAmount != null && (
                                <span className="text-[9px] text-emerald-700">
                                  IA: {paidAmount.toFixed(2)} {invSymbol}
                                </span>
                              )}
                              {aiPaidFlag === true && paidAmount == null && (
                                <span className="text-[9px] text-emerald-700">IA: réglée</span>
                              )}
                            </div>
                          </td>
                          <td className="px-1 py-1.5 text-right">
                            <div className="flex items-center justify-end gap-0.5">
                              <input
                                key={`ttc-${inv.id}-${montantTTC ?? "empty"}`}
                                type="text"
                                inputMode="decimal"
                                defaultValue={montantTTC != null ? montantTTC.toFixed(2) : ""}
                                placeholder="—"
                                disabled={savingMontantKey === `${inv.id}:ttc`}
                                title="Modifier le montant TTC"
                                onBlur={(e) => void handleSaveMontant(inv, "ttc", e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") e.currentTarget.blur();
                                }}
                                className="w-full min-w-0 max-w-[4.5rem] rounded border border-transparent bg-transparent px-0.5 py-0 text-right font-mono text-[11px] font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-300 hover:border-slate-200 focus:border-slate-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-slate-300 disabled:opacity-50"
                              />
                              <span className="shrink-0 text-[10px] text-slate-400">{invSymbol}</span>
                            </div>
                          </td>
                          <td className="px-0.5 py-1.5 text-center">
                            {(() => {
                              const wf =
                                isCabinetTab(activeTab) && activeCabinetRegionKey
                                  ? invoiceWorkflowBadge(inv, {
                                      cabinetRegion: activeCabinetRegionKey,
                                    })
                                  : invoiceWorkflowBadge(inv);
                              return (
                                <span
                                  className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${invoiceWorkflowBadgeClass(wf.tone)}`}
                                >
                                  {wf.label}
                                </span>
                              );
                            })()}
                          </td>
                          {isCabinetTab(activeTab) && cabinetFeatureOn && activeCabinetRegionKey && (
                            <td className="px-0.5 py-1.5 text-center align-top">
                              {(() => {
                                const sentHere = isSentToCabinetRegion(
                                  inv,
                                  activeCabinetRegionKey,
                                );
                                const sentAt = cabinetSentAtForRegion(
                                  inv.cabinetSentAtByRegion,
                                  activeCabinetRegionKey,
                                );
                                return (
                                  <div className="flex flex-col items-center gap-0.5">
                                    {sentHere && sentAt && (
                                      <span
                                        className="max-w-[4.5rem] text-center text-[9px] font-medium leading-tight text-emerald-800"
                                        title={`Envoyée au cabinet ${regionDisplayLabel(activeCabinetRegionKey)}`}
                                      >
                                        Envoyée le{" "}
                                        {new Date(sentAt).toLocaleDateString("fr-FR", {
                                          day: "2-digit",
                                          month: "2-digit",
                                          year: "2-digit",
                                        })}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      disabled={!inv.fileUrl || sendCabinetOpen}
                                      onClick={() => openSendCabinetModal([inv])}
                                      className={`inline-flex w-full max-w-[4.25rem] items-center justify-center rounded-md border px-1.5 py-1 text-[10px] font-semibold shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${
                                        sentHere
                                          ? "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                                          : "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800"
                                      }`}
                                      title={
                                        sentHere
                                          ? `Renvoyer au cabinet ${regionDisplayLabel(activeCabinetRegionKey)}`
                                          : `Envoyer au cabinet ${regionDisplayLabel(activeCabinetRegionKey)}`
                                      }
                                    >
                                      {sentHere ? "Renvoyer" : "Envoyer"}
                                    </button>
                                  </div>
                                );
                              })()}
                            </td>
                          )}
                          <td className="relative min-w-0 px-0.5 py-1.5 text-right align-top">
                            <div
                              className="relative inline-flex max-w-full flex-col items-end gap-1"
                              data-invoice-action-menu={inv.id}
                            >
                              <div className="flex flex-wrap items-center justify-end gap-0.5">
                                {isAwaitingUserConfirmation(inv) ? (
                                  <button
                                    type="button"
                                    disabled={confirmingId === inv.id || confirmAllBusy}
                                    onClick={() => void handleConfirmInvoices([inv.id])}
                                    className="inline-flex shrink-0 items-center rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-1 text-[10px] font-semibold text-indigo-900 shadow-sm transition hover:border-indigo-300 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
                                    title="Confirmer l'extraction"
                                  >
                                    {confirmingId === inv.id ? "Confirmation…" : "Confirmer"}
                                  </button>
                                ) : !isCabinetTab(activeTab) ? (
                                  <button
                                    type="button"
                                    disabled={extractingId === inv.id || !inv.fileUrl}
                                    onClick={() => void handleExtract(inv.id)}
                                    className="inline-flex shrink-0 items-center rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-1 text-[10px] font-semibold text-emerald-900 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                                    title={
                                      extractProvider === "rules"
                                        ? "Extraire les données (OCR + règles)"
                                        : "Extraire les données (IA vision)"
                                    }
                                  >
                                    {extractingId === inv.id ? "Extraction…" : "Extraction"}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  data-invoice-menu-button={inv.id}
                                  aria-expanded={openActionMenuId === inv.id}
                                  aria-haspopup="menu"
                                  aria-label="Autres actions"
                                  onClick={() =>
                                    setOpenActionMenuId((prev) => (prev === inv.id ? null : inv.id))
                                  }
                                  className="inline-flex h-7 min-w-[1.75rem] shrink-0 items-center justify-center rounded border border-slate-200 bg-white px-0.5 text-base leading-none text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
                                  title="Plus d’actions"
                                >
                                  ⋮
                                </button>
                              </div>
                              {extractResults[inv.id]?.msg && (
                                <span
                                  className={`max-w-full truncate text-left text-[9px] leading-tight ${
                                    extractResults[inv.id].ok ? "text-slate-600" : "text-slate-700"
                                  }`}
                                  title={extractResults[inv.id].msg}
                                >
                                  {extractResults[inv.id].msg}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                        })}
                      </Fragment>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB: IMPORT EMAIL */}
        {/* ============================================================ */}
        {activeTab === "email" && (
          <div className="w-full min-w-0 border-t border-slate-200 pt-3">
            <div className="rounded-xl border-2 border-sky-300 bg-gradient-to-b from-sky-50 via-white to-white p-4 shadow-md ring-1 ring-sky-100/80">
              <header className="border-b border-sky-100 pb-3">
                <h2 className="text-base font-bold tracking-tight text-slate-900">Import de factures par email (IMAP)</h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Pièces jointes <strong className="text-slate-800">PDF</strong> ou <strong className="text-slate-800">images</strong> des{" "}
                  <strong className="text-slate-900">90 derniers jours</strong>. Serveur et port Gmail sont préconfigurés.
                </p>
              </header>

              <div className="mt-4 space-y-4">
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950 shadow-sm">
                  <p className="font-semibold text-amber-950">Gmail : mot de passe d&apos;application obligatoire</p>
                  <p className="mt-1 text-[11px] leading-snug text-amber-900/90">
                    Google → Compte → Sécurité → Validation en 2 étapes → Mots de passe des applications.{" "}
                    <a
                      href="https://myaccount.google.com/apppasswords"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium text-amber-950 underline decoration-2 underline-offset-2 hover:text-amber-800"
                    >
                      Créer un mot de passe
                    </a>
                  </p>
                </div>

                {/* Serveur IMAP : défaut visible, édition au clic */}
                <div className="rounded-lg border-2 border-slate-200 bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Connexion IMAP (valeurs par défaut Gmail)
                      </p>
                      {!imapEditingServer ? (
                        <p className="mt-2 break-all font-mono text-sm font-semibold leading-snug text-slate-900 sm:text-base">
                          <span className="text-emerald-700">{imapHost}</span>
                          <span className="mx-1.5 text-slate-300">·</span>
                          <span>port </span>
                          <span className="text-emerald-700">{imapPort}</span>
                          <span className="ml-2 inline-block rounded-md bg-emerald-100 px-2 py-0.5 align-middle text-[10px] font-bold uppercase tracking-wide text-emerald-900">
                            SSL
                          </span>
                        </p>
                      ) : (
                        <p className="mt-1 text-[11px] text-slate-500">Modifiez uniquement si votre fournisseur impose d&apos;autres paramètres.</p>
                      )}
                    </div>
                    {!imapEditingServer ? (
                      <button
                        type="button"
                        onClick={() => setImapEditingServer(true)}
                        className="inline-flex shrink-0 items-center gap-2 rounded-lg border-2 border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 shadow-sm transition hover:border-slate-400 hover:bg-white"
                        aria-expanded={false}
                        aria-label="Modifier le serveur IMAP et le port"
                      >
                        <svg className="h-4 w-4 text-slate-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                          />
                        </svg>
                        Modifier
                      </button>
                    ) : (
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setImapHost(IMAP_DEFAULT_HOST);
                            setImapPort(IMAP_DEFAULT_PORT);
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Rétablir Gmail
                        </button>
                        <button
                          type="button"
                          onClick={() => setImapEditingServer(false)}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                        >
                          Terminer
                        </button>
                      </div>
                    )}
                  </div>
                  {imapEditingServer && (
                    <div className="mt-3 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-700">Serveur IMAP</label>
                        <input
                          type="text"
                          value={imapHost}
                          onChange={(e) => setImapHost(e.target.value)}
                          placeholder={IMAP_DEFAULT_HOST}
                          className="w-full rounded-lg border-2 border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11px] font-semibold text-slate-700">Port</label>
                        <input
                          type="number"
                          value={imapPort}
                          onChange={(e) => setImapPort(e.target.value)}
                          placeholder={IMAP_DEFAULT_PORT}
                          className="w-full rounded-lg border-2 border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-800">Adresse email</label>
                    <input
                      type="email"
                      value={imapUser}
                      onChange={(e) => setImapUser(e.target.value)}
                      placeholder="vous@gmail.com"
                      autoComplete="email"
                      className="w-full rounded-lg border-2 border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-inner focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-bold text-slate-800">Mot de passe d&apos;application</label>
                    <div className="flex gap-2">
                      <input
                        type={imapShowPassword ? "text" : "password"}
                        value={imapPass}
                        onChange={(e) => setImapPass(e.target.value)}
                        placeholder="Saisissez le mot de passe à 16 caractères"
                        autoComplete="current-password"
                        spellCheck={false}
                        className="min-w-0 flex-1 rounded-lg border-2 border-slate-300 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 caret-slate-900 shadow-inner placeholder:font-normal placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
                        style={{ WebkitTextFillColor: "#0f172a" }}
                      />
                      <button
                        type="button"
                        onClick={() => setImapShowPassword((v) => !v)}
                        className="shrink-0 rounded-lg border-2 border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-sm hover:bg-slate-50"
                      >
                        {imapShowPassword ? "Masquer" : "Afficher"}
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] text-slate-500">Astuce : « Afficher » permet de vérifier la saisie (ne partagez jamais cet écran).</p>
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-xs font-bold text-slate-800">
                    Pays / région des factures importées
                  </span>
                  <button
                    type="button"
                    aria-expanded={showImapCountryPicker}
                    aria-haspopup="listbox"
                    onClick={() => setShowImapCountryPicker((v) => !v)}
                    className="mb-2 flex w-full max-w-2xl items-center justify-between gap-2 rounded-lg border-2 border-slate-300 bg-slate-50 px-3 py-2.5 text-left text-sm font-semibold text-slate-900 shadow-sm transition hover:border-slate-400 hover:bg-slate-100"
                  >
                    <span>Sélection : {regionDisplayLabel(imapRegion)}</span>
                    <span className="shrink-0 text-slate-400" aria-hidden>{showImapCountryPicker ? "▲" : "▼"}</span>
                  </button>
                  {showImapCountryPicker && (
                    <>
                      <input
                        id="imap-country-filter"
                        type="search"
                        value={imapCountryFilter}
                        onChange={(e) => setImapCountryFilter(e.target.value)}
                        placeholder="Tapez des lettres pour filtrer les pays (ex. bel, maroc, usa…)"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full max-w-2xl rounded-lg border-2 border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-sm focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
                      />
                      <ul
                        role="listbox"
                        aria-label="Pays filtrés"
                        className="mt-2 max-h-52 max-w-2xl overflow-y-auto rounded-lg border-2 border-slate-200 bg-white shadow-inner"
                      >
                        {IMAP_REGION_OPTIONS_SORTED.filter((o) =>
                          imapCountryFilterMatch(imapCountryFilter, o.label, o.value),
                        ).map((o) => (
                          <li key={o.value} role="none">
                            <button
                              type="button"
                              role="option"
                              aria-selected={imapRegion === o.value}
                              onClick={() => {
                                setImapRegion(o.value);
                                setImapCountryFilter("");
                                setShowImapCountryPicker(false);
                              }}
                              className={`flex w-full items-center px-3 py-2 text-left text-sm transition hover:bg-slate-100 ${
                                imapRegion === o.value ? "bg-slate-900 font-semibold text-white hover:bg-slate-800" : "text-slate-800"
                              }`}
                            >
                              {o.label}
                            </button>
                          </li>
                        ))}
                      </ul>
                      {IMAP_REGION_OPTIONS_SORTED.every(
                        (o) => !imapCountryFilterMatch(imapCountryFilter, o.label, o.value),
                      ) && (
                        <p className="mt-1.5 text-[11px] text-amber-800">Aucun pays ne correspond. Essayez un autre mot-clé.</p>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowImapCountryPicker(false)}
                        className="mt-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                      >
                        Fermer la liste
                      </button>
                    </>
                  )}
                  <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">
                    Chaque pièce importée sera enregistrée avec ce pays (filtres de la liste).
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleImapImport}
                  disabled={imapImporting || !imapUser || !imapPass}
                  className="w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-bold text-white shadow-md transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {imapImporting ? "Import en cours (30–60 s)…" : "Lancer l'import email"}
                </button>
              </div>
            </div>

              {imapResult && (
                <div className="space-y-1 border-t border-slate-200 pt-3 text-slate-800">
                  {imapResult.error ? (
                    <p className="text-[11px] font-medium text-slate-900">{imapResult.error}</p>
                  ) : (
                    <>
                      <p className="text-[11px] font-semibold text-slate-900">
                        {imapResult.imported ?? 0} import(s)
                        {typeof imapResult.emailsFound === "number" && ` · ${imapResult.emailsFound} email(s) analysé(s)`}
                      </p>
                      {imapResult.imported === 0 && (
                        <p className="text-[10px] text-slate-600">
                          Aucune pièce jointe pertinente sur 90 jours. Vérifiez les PJ (pas seulement le corps du mail).
                        </p>
                      )}
                      {(imapResult.errors ?? []).length > 0 && (
                        <details className="mt-1">
                          <summary className="cursor-pointer text-[10px] font-medium text-slate-800">{imapResult.errors!.length} erreur(s)</summary>
                          <ul className="mt-1 space-y-0.5">
                            {imapResult.errors!.map((e, i) => <li key={i} className="text-[10px] text-slate-700">{e}</li>)}
                          </ul>
                        </details>
                      )}
                      {(imapResult.imported ?? 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveTab("invoices")}
                          className="mt-0.5 text-[10px] font-medium text-slate-900 underline"
                        >
                          Voir les factures importées
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
          </div>
        )}
      </div>

      {openActionMenuId && actionMenuInvoice && (
        <div
          ref={actionMenuRef}
          role="menu"
          data-invoice-action-menu
          className="fixed z-[100] max-h-[min(70vh,calc(100dvh-2rem))] min-w-[11rem] overflow-y-auto rounded border border-slate-200 bg-white py-0.5 shadow-lg"
          style={{
            top: actionMenuPlacement?.top ?? -9999,
            left: actionMenuPlacement?.left ?? 0,
            visibility: actionMenuPlacement ? "visible" : "hidden",
          }}
        >
          <ul className="text-left text-[11px] text-slate-700">
            <li>
              <button
                type="button"
                role="menuitem"
                disabled={!actionMenuInvoice.fileUrl}
                onClick={() => {
                  setOpenActionMenuId(null);
                  void previewInvoiceDocument(actionMenuInvoice.id, actionMenuInvoice.originalName);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Voir le document
              </button>
            </li>
            <li>
              <button
                type="button"
                role="menuitem"
                disabled={!actionMenuInvoice.fileUrl}
                onClick={() => {
                  setOpenActionMenuId(null);
                  void openInvoiceDocument(actionMenuInvoice.id);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Télécharger (PDF)
              </button>
            </li>
            <li className="pointer-events-none mx-1.5 list-none border-t border-slate-100 py-0" role="separator" />
            <li>
              <button
                type="button"
                role="menuitem"
                disabled={fiscalAiAnalyzingId === actionMenuInvoice.id}
                onClick={() => {
                  setOpenActionMenuId(null);
                  void handleFiscalAiAnalyze(actionMenuInvoice);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50 disabled:opacity-40"
              >
                {fiscalAiAnalyzingId === actionMenuInvoice.id ? "Analyse IA…" : "Analyse IA fiscale"}
              </button>
            </li>
            <li>
              <button
                type="button"
                role="menuitem"
                onClick={() => openRenameDialog(actionMenuInvoice)}
                className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50"
              >
                Renommer
              </button>
            </li>
            <li>
              <button
                type="button"
                role="menuitem"
                disabled={journalFromInvoiceId === actionMenuInvoice.id}
                onClick={() => {
                  setOpenActionMenuId(null);
                  void handleJournalFromInvoice(actionMenuInvoice.id);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50 disabled:opacity-40"
              >
                Créer écriture comptable
              </button>
            </li>
            {cabinetFeatureOn && (
              <>
                <li>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpenActionMenuId(null);
                      openScheduleCabinetModal([actionMenuInvoice]);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50"
                  >
                    Planifier envoi cabinet
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!actionMenuInvoice.fileUrl || sendCabinetOpen}
                    onClick={() => {
                      setOpenActionMenuId(null);
                      openSendCabinetModal([actionMenuInvoice]);
                    }}
                    className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50 disabled:opacity-40"
                  >
                    Envoyer au cabinet maintenant
                  </button>
                </li>
              </>
            )}
            <li>
              <button
                type="button"
                role="menuitem"
                disabled={sharingId === actionMenuInvoice.id}
                onClick={() => {
                  setOpenActionMenuId(null);
                  void handleShare(actionMenuInvoice.id);
                }}
                className="w-full px-2.5 py-1.5 text-left hover:bg-slate-50 disabled:opacity-40"
              >
                Partager (lien)
              </button>
            </li>
            <li className="pointer-events-none mx-1.5 list-none border-t border-slate-100 py-0" role="separator" />
            <li>
              <button
                type="button"
                role="menuitem"
                disabled={deletingId === actionMenuInvoice.id}
                onClick={() => {
                  setOpenActionMenuId(null);
                  void handleDelete(actionMenuInvoice);
                }}
                className="w-full px-2.5 py-1.5 text-left text-rose-700 hover:bg-rose-50 disabled:opacity-40"
              >
                Supprimer
              </button>
            </li>
          </ul>
        </div>
      )}

      {scheduleCabinetOpen && (
        <ScheduleCabinetSendModal
          open={scheduleCabinetOpen}
          invoiceIds={scheduleCabinetIds}
          invoiceCount={scheduleCabinetIds.length}
          token={
            token ??
            (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null)
          }
          onClose={() => {
            setScheduleCabinetOpen(false);
            setScheduleCabinetIds([]);
          }}
          onSaved={(text) => {
            showSendSuccessToast(text);
            void reloadInvoices({ silent: true });
          }}
        />
      )}

      {sendCabinetOpen && (
        <SendToCabinetModal
          open={sendCabinetOpen}
          invoices={sendCabinetInvoices}
          restrictToRegion={sendCabinetRestrictRegion}
          token={
            token ??
            (typeof window !== "undefined" ? window.localStorage.getItem("compta-token") : null)
          }
          defaultSenderName={userDisplayName}
          onClose={() => {
            setSendCabinetOpen(false);
            setSendCabinetRestrictRegion(null);
          }}
          onSuccess={(text) => {
            showSendSuccessToast(text);
            void reloadInvoices({ silent: true });
            const t = token ?? window.localStorage.getItem("compta-token");
            if (t) void loadCabinetRegions(t);
          }}
        />
      )}

      {renameInvoice && (
        <div
          className="fixed inset-0 z-[200] flex items-end justify-center bg-black/40 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rename-invoice-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
            <h2 id="rename-invoice-title" className="text-base font-semibold text-slate-900">
              Renommer la facture
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Libellé affiché dans la liste (fichier / pièce jointe). Le fournisseur OCR reste inchangé.
            </p>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={255}
              autoFocus
              className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400 focus:ring-1 focus:ring-slate-300"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !renameSaving) {
                  void handleSaveOriginalName(renameInvoice, renameValue).then((ok) => {
                    if (ok) setRenameInvoice(null);
                  });
                }
              }}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={renameSaving}
                onClick={() => setRenameInvoice(null)}
                className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={renameSaving || !renameValue.trim()}
                onClick={() => {
                  void handleSaveOriginalName(renameInvoice, renameValue).then((ok) => {
                    if (ok) setRenameInvoice(null);
                  });
                }}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
              >
                {renameSaving ? "Enregistrement…" : "Enregistrer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {fiscalAiModal && (
        <div
          className="fixed inset-0 z-[200] flex items-end justify-center bg-black/40 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fiscal-ai-modal-title"
          onClick={() => setFiscalAiModal(null)}
        >
          <div
            className="flex max-h-[min(88dvh,720px)] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
              <h2 id="fiscal-ai-modal-title" className="text-sm font-semibold text-slate-900">
                {fiscalAiModal.title}
              </h2>
              <button
                type="button"
                onClick={() => setFiscalAiModal(null)}
                className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                Fermer
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <div className="space-y-0.5">
                {formatFiscalAiAnswer(fiscalAiModal.body)}
              </div>
            </div>
            <div className="border-t border-slate-100 px-4 py-2 text-[10px] text-slate-500">
              Réponse indicative — validez avec votre expert-comptable. La synthèse est aussi enregistrée côté serveur avec la facture.
            </div>
          </div>
        </div>
      )}

      {sendSuccessToast && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-[max(5.5rem,env(safe-area-inset-bottom,0px))] z-[320] flex justify-center px-4 sm:bottom-8 lg:bottom-8"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <div className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-2xl border border-emerald-200 bg-white px-4 py-3.5 shadow-lg shadow-emerald-900/10 ring-1 ring-emerald-500/15">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-sm font-semibold text-emerald-900">Envoi réussi</p>
              <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-600">{sendSuccessToast}</p>
            </div>
            <button
              type="button"
              aria-label="Fermer la notification"
              onClick={() => {
                if (sendSuccessToastTimerRef.current) {
                  clearTimeout(sendSuccessToastTimerRef.current);
                  sendSuccessToastTimerRef.current = null;
                }
                setSendSuccessToast(null);
              }}
              className="shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
