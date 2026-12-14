"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  IMAP_REGION_OPTIONS_SORTED,
  regionDisplayLabel,
  regionOptions,
  sortRegionOptions,
} from "@/lib/country-regions";
import { isCabinetFeatureEnabledClient } from "@/lib/cabinet-feature";
import { PdfHeaderPreview } from "@/components/PdfHeaderPreview";
import {
  normalizePdfHeaderLayout,
  parsePdfTable,
  PDF_HEADER_LAYOUT_LOGO_TABLE_ROW,
  PDF_HEADER_LAYOUT_STACKED,
  type PdfHeaderLayoutId,
} from "@/lib/pdf-invoice-export";
import { billingPlanDisplayName, TEAM_MODE_UI } from "@/lib/plans";

const emptyPdfTable = (): string[][] => [
  ["", "", "", ""],
  ["", "", "", ""],
];

const businessTypes = [
  "Auto-entrepreneur / Micro",
  "EURL / SASU",
  "SARL",
  "SAS",
  "SCI",
  "Association loi 1901",
  "Profession libérale BNC",
  "Holding IS",
  "Salarié / Particulier",
];

interface Structure {
  id: string;
  name: string;
  region: string;
  type: string;
  siret: string | null;
}

const LS_DEFAULT_REGION = "compta-default-invoice-region";

type TabId = "overview" | "profile" | "pdf" | "preferences" | "structures" | "cabinets";

type AccountantRow = {
  id: string;
  region: string;
  email: string;
  label: string | null;
};

const TABS: { id: TabId; label: string }[] = [
  { id: "overview", label: "Vue d’ensemble" },
  { id: "profile", label: "Profil" },
  { id: "pdf", label: "PDF & en-têtes" },
  { id: "preferences", label: "Préférences" },
  { id: "structures", label: "Structures" },
];

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("compta-token");
}

function notifyProfileChanged() {
  window.dispatchEvent(new Event("compta-profile-updated"));
}

export default function SettingsPage() {
  const [tab, setTab] = useState<TabId>("overview");

  const [loading, setLoading] = useState(true);

  const [structures, setStructures] = useState<Structure[]>([]);
  const [newStruct, setNewStruct] = useState({ name: "", region: "", type: "EURL / SASU", siret: "" });
  const [structMsg, setStructMsg] = useState("");
  const [savingStruct, setSavingStruct] = useState(false);

  const [defaultInvoiceRegion, setDefaultInvoiceRegion] = useState("france");
  const [prefsMsg, setPrefsMsg] = useState("");

  // Billing / crédits
  const [creditsBalance, setCreditsBalance] = useState(0);
  const [creditsLoading, setCreditsLoading] = useState(true);
  const [purchaseAmountUsd, setPurchaseAmountUsd] = useState("5");
  const [purchaseBusy, setPurchaseBusy] = useState(false);
  const [purchaseMsg, setPurchaseMsg] = useState("");
  const [billingPlan, setBillingPlan] = useState("starter");
  const [planBusy, setPlanBusy] = useState(false);
  const [planMsg, setPlanMsg] = useState("");

  // Profil & PDF (serveur)
  const [accountEmail, setAccountEmail] = useState("");
  const [profileName, setProfileName] = useState("");
  const [profileImageUrl, setProfileImageUrl] = useState("");
  const [pdfHeader, setPdfHeader] = useState("");
  const [pdfFooter, setPdfFooter] = useState("");
  const [pdfHeaderImageUrl, setPdfHeaderImageUrl] = useState("");
  const [pdfFooterImageUrl, setPdfFooterImageUrl] = useState("");
  const [pdfLogoUrl, setPdfLogoUrl] = useState("");
  const [pdfHeaderTitle, setPdfHeaderTitle] = useState("");
  const [pdfHeaderAddress, setPdfHeaderAddress] = useState("");
  const [pdfTable, setPdfTable] = useState<string[][]>(emptyPdfTable);
  const [pdfHeaderLayout, setPdfHeaderLayout] = useState<PdfHeaderLayoutId>(PDF_HEADER_LAYOUT_STACKED);
  const [pdfAssetUploading, setPdfAssetUploading] = useState<"logo" | "headerImg" | "footerImg" | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profileSaving, setProfileSaving] = useState(false);
  const [pdfSaving, setPdfSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [pdfMsg, setPdfMsg] = useState("");
  const [passwordMsg, setPasswordMsg] = useState("");

  const [ocrDiagLoading, setOcrDiagLoading] = useState(false);
  const [ocrDiagMsg, setOcrDiagMsg] = useState("");
  const [ocrTestUrl, setOcrTestUrl] = useState("");
  const [ocrTestLoading, setOcrTestLoading] = useState(false);
  const [ocrTestMsg, setOcrTestMsg] = useState("");

  const cabinetFeatureOn = isCabinetFeatureEnabledClient();
  const [accountants, setAccountants] = useState<AccountantRow[]>([]);
  const [newCabinet, setNewCabinet] = useState({ region: "france", email: "", label: "" });
  const [cabinetMsg, setCabinetMsg] = useState("");
  const [cabinetSaving, setCabinetSaving] = useState(false);
  const [cabinetSchedule, setCabinetSchedule] = useState({
    enabled: false,
    frequency: "off" as "off" | "daily" | "weekly" | "monthly",
    hourParis: 8,
    weekday: 1,
    monthDay: 1,
    onlyConfirmed: true,
    notifyInApp: true,
    notifyEmail: true,
    canEdit: true,
  });
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleMsg, setScheduleMsg] = useState("");

  const visibleTabs = useMemo(() => {
    const tabs = [...TABS];
    if (cabinetFeatureOn) {
      tabs.push({ id: "cabinets", label: "Cabinets par pays" });
    }
    return tabs;
  }, [cabinetFeatureOn]);

  const loadAccountants = useCallback(async () => {
    if (!cabinetFeatureOn) return;
    const t = getToken();
    if (!t) return;
    try {
      const res = await fetch("/api/accountants", { headers: { Authorization: `Bearer ${t}` } });
      if (res.ok) {
        const data = (await res.json()) as AccountantRow[];
        setAccountants(Array.isArray(data) ? data : []);
      }
    } catch {
      /* silent */
    }
  }, [cabinetFeatureOn]);

  const loadCabinetSchedule = useCallback(async () => {
    if (!cabinetFeatureOn) return;
    const t = getToken();
    if (!t) return;
    try {
      const res = await fetch("/api/user/cabinet-schedule", {
        headers: { Authorization: `Bearer ${t}` },
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok) {
        setCabinetSchedule((prev) => ({
          ...prev,
          enabled: !!d.enabled,
          frequency:
            d.frequency === "daily" || d.frequency === "weekly" || d.frequency === "monthly"
              ? d.frequency
              : "off",
          hourParis: Number(d.hourParis ?? 8),
          weekday: Number(d.weekday ?? 1),
          monthDay: Number(d.monthDay ?? 1),
          onlyConfirmed: d.onlyConfirmed !== false,
          notifyInApp: d.notifyInApp !== false,
          notifyEmail: d.notifyEmail !== false,
          canEdit: d.canEdit !== false,
        }));
      }
    } catch {
      /* silent */
    }
  }, [cabinetFeatureOn]);

  const loadMe = useCallback(async () => {
    const t = getToken();
    if (!t) return;
    try {
      const res = await fetch("/api/auth/me", { headers: { Authorization: `Bearer ${t}` } });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.email) {
        setAccountEmail(String(d.email));
        setProfileName(typeof d.name === "string" ? d.name : "");
        setProfileImageUrl(typeof d.imageUrl === "string" ? d.imageUrl : "");
        setPdfHeader(typeof d.pdfHeaderText === "string" ? d.pdfHeaderText : "");
        setPdfFooter(typeof d.pdfFooterText === "string" ? d.pdfFooterText : "");
        setPdfHeaderImageUrl(typeof d.pdfHeaderImageUrl === "string" ? d.pdfHeaderImageUrl : "");
        setPdfFooterImageUrl(typeof d.pdfFooterImageUrl === "string" ? d.pdfFooterImageUrl : "");
        setPdfLogoUrl(typeof d.pdfLogoUrl === "string" ? d.pdfLogoUrl : "");
        setPdfHeaderTitle(typeof d.pdfHeaderTitle === "string" ? d.pdfHeaderTitle : "");
        setPdfHeaderAddress(typeof d.pdfHeaderAddress === "string" ? d.pdfHeaderAddress : "");
        const tj = typeof d.pdfHeaderTableJson === "string" ? d.pdfHeaderTableJson : "";
        const parsed = parsePdfTable(tj || null);
        setPdfTable(parsed ?? emptyPdfTable());
        setPdfHeaderLayout(
          normalizePdfHeaderLayout(typeof d.pdfHeaderLayout === "string" ? d.pdfHeaderLayout : null),
        );
        if (typeof d.billingPlan === "string") setBillingPlan(d.billingPlan);
      }
    } catch {
      /* silent */
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await loadStructures();
      setLoading(false);
    })();
    void loadMe();
    void loadCredits();
    void loadAccountants();
    void loadCabinetSchedule();
    if (typeof window !== "undefined") {
      const r = window.localStorage.getItem(LS_DEFAULT_REGION);
      if (r?.trim()) setDefaultInvoiceRegion(r.trim().toLowerCase());
      const p = new URLSearchParams(window.location.search);
      const tabParam = p.get("tab");
      if (tabParam === "cabinets" && cabinetFeatureOn) setTab("cabinets");
      if (p.get("planPurchase") === "success") {
        setPlanMsg("Abonnement activé. Merci !");
        void loadMe();
        notifyProfileChanged();
      }
    }
  }, [loadMe, loadAccountants, loadCabinetSchedule, cabinetFeatureOn]);

  const loadCredits = async () => {
    const t = getToken();
    if (!t) {
      setCreditsLoading(false);
      return;
    }
    try {
      const res = await fetch("/api/billing/credits", { headers: { Authorization: `Bearer ${t}` } });
      const d = await res.json().catch(() => ({}));
      if (res.ok) setCreditsBalance(Number(d?.balance ?? 0));
    } catch {
      /* silent */
    } finally {
      setCreditsLoading(false);
    }
  };

  const handlePlanSubscribe = async (plan: "pro" | "entreprise") => {
    const t = getToken();
    if (!t) return;
    setPlanBusy(true);
    setPlanMsg("");
    try {
      const res = await fetch("/api/billing/stripe/plan-checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ plan }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.url) {
        setPlanMsg(d?.error || "Impossible de démarrer le paiement.");
        return;
      }
      window.location.assign(String(d.url));
    } catch {
      setPlanMsg("Erreur réseau.");
    } finally {
      setPlanBusy(false);
    }
  };

  const handleBuyCredits = async () => {
    const t = getToken();
    if (!t) return;
    const amountUsd = Number(purchaseAmountUsd);
    if (!Number.isFinite(amountUsd) || amountUsd < 5) {
      setPurchaseMsg("Minimum 5$.");
      return;
    }
    setPurchaseBusy(true);
    setPurchaseMsg("");
    try {
      const res = await fetch("/api/billing/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ amountUsd }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d?.url) {
        setPurchaseMsg(d?.error || "Impossible de démarrer le paiement.");
        return;
      }
      window.location.assign(String(d.url));
    } catch {
      setPurchaseMsg("Erreur réseau.");
    } finally {
      setPurchaseBusy(false);
    }
  };

  const knownRegions = useMemo(() => {
    const values = Array.from(
      new Set([
        ...structures.map((s) => s.region).filter(Boolean),
        ...regionOptions.map((r) => r.value),
      ]),
    );
    return sortRegionOptions(values.map((value) => ({ value, label: regionDisplayLabel(value) }))).map(
      (o) => o.value,
    );
  }, [structures]);

  const loadStructures = async () => {
    const t = getToken();
    if (!t) return;
    try {
      const res = await fetch("/api/structures", {
        headers: { Authorization: `Bearer ${t}` },
      });
      if (res.ok) setStructures(await res.json());
    } catch {
      /* silent */
    }
  };

  const applyAuthPayload = (data: { token?: string }) => {
    if (data.token) window.localStorage.setItem("compta-token", data.token);
    notifyProfileChanged();
  };

  const handleSaveProfileName = async () => {
    const t = getToken();
    if (!t) return;
    setProfileSaving(true);
    setProfileMsg("");
    try {
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ name: profileName.trim() || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProfileMsg(data.error ?? "Erreur d’enregistrement.");
        return;
      }
      applyAuthPayload(data);
      setProfileMsg("Profil enregistré.");
    } catch {
      setProfileMsg("Erreur réseau.");
    } finally {
      setProfileSaving(false);
      setTimeout(() => setProfileMsg(""), 4000);
    }
  };

  const patchPdfField = async (
    payload: Record<string, string | null>,
    okMsg: string,
  ): Promise<boolean> => {
    const tok = getToken();
    if (!tok) return false;
    setPdfMsg("");
    try {
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPdfMsg(typeof data.error === "string" ? data.error : "Erreur d’enregistrement.");
        setTimeout(() => setPdfMsg(""), 5000);
        return false;
      }
      applyAuthPayload(data);
      setPdfMsg(okMsg);
      setTimeout(() => setPdfMsg(""), 4000);
      return true;
    } catch {
      setPdfMsg("Erreur réseau.");
      setTimeout(() => setPdfMsg(""), 5000);
      return false;
    }
  };

  const handleUploadPdfImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    field: "pdfLogoUrl" | "pdfHeaderImageUrl" | "pdfFooterImageUrl",
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const map: Record<typeof field, "logo" | "headerImg" | "footerImg"> = {
      pdfLogoUrl: "logo",
      pdfHeaderImageUrl: "headerImg",
      pdfFooterImageUrl: "footerImg",
    };
    setPdfAssetUploading(map[field]);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const up = await fetch("/api/upload", { method: "POST", body: fd });
      const raw = await up.json().catch(() => ({}));
      if (!up.ok || !raw.url) {
        setPdfMsg(typeof raw.error === "string" ? raw.error : "Échec de l’envoi.");
        setTimeout(() => setPdfMsg(""), 5000);
        return;
      }
      const ok = await patchPdfField({ [field]: raw.url } as Record<string, string | null>, "Image enregistrée.");
      if (ok) {
        if (field === "pdfLogoUrl") setPdfLogoUrl(raw.url);
        if (field === "pdfHeaderImageUrl") setPdfHeaderImageUrl(raw.url);
        if (field === "pdfFooterImageUrl") setPdfFooterImageUrl(raw.url);
      }
    } finally {
      setPdfAssetUploading(null);
    }
  };

  const handleSavePdfBranding = async () => {
    const t = getToken();
    if (!t) return;
    setPdfSaving(true);
    setPdfMsg("");
    try {
      const tableAllEmpty = pdfTable.every((row) => row.every((c) => !String(c).trim()));
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({
          pdfHeaderText: pdfHeader.trim() || null,
          pdfFooterText: pdfFooter.trim() || null,
          pdfHeaderImageUrl: pdfHeaderImageUrl.trim() || null,
          pdfFooterImageUrl: pdfFooterImageUrl.trim() || null,
          pdfLogoUrl: pdfLogoUrl.trim() || null,
          pdfHeaderTitle: pdfHeaderTitle.trim() || null,
          pdfHeaderAddress: pdfHeaderAddress.trim() || null,
          pdfHeaderTableJson: tableAllEmpty ? null : JSON.stringify(pdfTable),
          pdfHeaderLayout,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPdfMsg(data.error ?? "Erreur d’enregistrement.");
        return;
      }
      applyAuthPayload(data);
      if (typeof data.pdfHeaderLayout === "string") {
        setPdfHeaderLayout(normalizePdfHeaderLayout(data.pdfHeaderLayout));
      }
      setPdfMsg("En-tête et pied de page enregistrés.");
    } catch {
      setPdfMsg("Erreur réseau.");
    } finally {
      setPdfSaving(false);
      setTimeout(() => setPdfMsg(""), 4000);
    }
  };

  const handleChangePassword = async () => {
    if (newPassword !== confirmPassword) {
      setPasswordMsg("Les nouveaux mots de passe ne correspondent pas.");
      setTimeout(() => setPasswordMsg(""), 4000);
      return;
    }
    const t = getToken();
    if (!t) return;
    setPasswordSaving(true);
    setPasswordMsg("");
    try {
      const res = await fetch("/api/user/password", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPasswordMsg(data.error ?? "Erreur.");
        return;
      }
      applyAuthPayload(data);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMsg("Mot de passe mis à jour.");
    } catch {
      setPasswordMsg("Erreur réseau.");
    } finally {
      setPasswordSaving(false);
      setTimeout(() => setPasswordMsg(""), 4000);
    }
  };

  const handleAvatarFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !file.type.startsWith("image/")) return;
    const t = getToken();
    if (!t) return;
    setAvatarUploading(true);
    setProfileMsg("");
    try {
      const fd = new FormData();
      fd.set("file", file);
      const up = await fetch("/api/upload", { method: "POST", body: fd });
      const raw = await up.json().catch(() => ({}));
      if (!up.ok || !raw.url) {
        setProfileMsg(typeof raw.error === "string" ? raw.error : "Échec de l’envoi de la photo.");
        setTimeout(() => setProfileMsg(""), 5000);
        return;
      }
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ imageUrl: raw.url }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProfileMsg(data.error ?? "Impossible d’enregistrer la photo.");
        setTimeout(() => setProfileMsg(""), 5000);
        return;
      }
      setProfileImageUrl(typeof data.imageUrl === "string" ? data.imageUrl : raw.url);
      applyAuthPayload(data);
      setProfileMsg("Photo de profil mise à jour.");
    } catch {
      setProfileMsg("Erreur réseau.");
    } finally {
      setAvatarUploading(false);
      setTimeout(() => setProfileMsg(""), 4000);
    }
  };

  const handleRemoveAvatar = async () => {
    const t = getToken();
    if (!t) return;
    setAvatarUploading(true);
    setProfileMsg("");
    try {
      const res = await fetch("/api/user/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({ imageUrl: null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProfileMsg(data.error ?? "Erreur.");
        return;
      }
      setProfileImageUrl("");
      applyAuthPayload(data);
      setProfileMsg("Photo retirée.");
    } catch {
      setProfileMsg("Erreur réseau.");
    } finally {
      setAvatarUploading(false);
      setTimeout(() => setProfileMsg(""), 4000);
    }
  };

  const handleSaveDefaultRegion = () => {
    const v = defaultInvoiceRegion.trim().toLowerCase();
    if (typeof window === "undefined") return;
    window.localStorage.setItem(LS_DEFAULT_REGION, v);
    setPrefsMsg("Pays par défaut enregistré pour les nouvelles factures.");
    setTimeout(() => setPrefsMsg(""), 3500);
  };

  const handleAddStructure = async () => {
    if (!newStruct.name.trim() || !newStruct.region.trim()) return;
    setSavingStruct(true);
    setStructMsg("");
    try {
      const t = getToken();
      if (!t) {
        setStructMsg("Session expirée. Reconnectez-vous.");
        return;
      }
      const res = await fetch("/api/structures", {
              method: "POST",
              headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify(newStruct),
      });
      if (res.ok) {
        setStructMsg("Structure ajoutée.");
        setNewStruct({ name: "", region: "", type: "EURL / SASU", siret: "" });
        await loadStructures();
      } else {
        const d = await res.json();
        setStructMsg(d.error ?? "Erreur.");
      }
    } catch {
      setStructMsg("Erreur réseau.");
    } finally {
      setSavingStruct(false);
      setTimeout(() => setStructMsg(""), 4000);
    }
  };

  const handleAddCabinet = async () => {
    const t = getToken();
    if (!t) return;
    const region = newCabinet.region.trim().toLowerCase();
    const email = newCabinet.email.trim();
    if (!region || !email) {
      setCabinetMsg("Pays et email requis.");
      return;
    }
    setCabinetSaving(true);
    setCabinetMsg("");
    try {
      const res = await fetch("/api/accountants", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({
          region,
          email,
          label: newCabinet.label.trim() || null,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCabinetMsg(typeof d.error === "string" ? d.error : "Erreur enregistrement.");
        return;
      }
      setCabinetMsg("Cabinet enregistré.");
      setNewCabinet((p) => ({ ...p, email: "", label: "" }));
      await loadAccountants();
    } catch {
      setCabinetMsg("Erreur réseau.");
    } finally {
      setCabinetSaving(false);
      setTimeout(() => setCabinetMsg(""), 4000);
    }
  };

  const handleSaveCabinetSchedule = async () => {
    const t = getToken();
    if (!t) return;
    if (!cabinetSchedule.canEdit) {
      setScheduleMsg("Seul le propriétaire du compte peut modifier la planification.");
      return;
    }
    setScheduleSaving(true);
    setScheduleMsg("");
    try {
      const freq = cabinetSchedule.enabled ? cabinetSchedule.frequency : "off";
      const res = await fetch("/api/user/cabinet-schedule", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
        body: JSON.stringify({
          enabled: cabinetSchedule.enabled && freq !== "off",
          frequency: freq,
          hourParis: cabinetSchedule.hourParis,
          weekday: cabinetSchedule.weekday,
          monthDay: cabinetSchedule.monthDay,
          onlyConfirmed: cabinetSchedule.onlyConfirmed,
          notifyInApp: cabinetSchedule.notifyInApp,
          notifyEmail: cabinetSchedule.notifyEmail,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setScheduleMsg(typeof d.error === "string" ? d.error : "Erreur enregistrement.");
        return;
      }
      setScheduleMsg("Planification enregistrée.");
      await loadCabinetSchedule();
    } catch {
      setScheduleMsg("Erreur réseau.");
    } finally {
      setScheduleSaving(false);
      setTimeout(() => setScheduleMsg(""), 5000);
    }
  };

  const handleDeleteCabinet = async (id: string) => {
    const t = getToken();
    if (!t) return;
    if (!window.confirm("Retirer ce cabinet de la liste ?")) return;
    await fetch(`/api/accountants/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${t}` },
    });
    await loadAccountants();
  };

  const accountantsByRegion = useMemo(() => {
    const map = new Map<string, AccountantRow[]>();
    for (const a of accountants) {
      const key = a.region.trim().toLowerCase();
      const list = map.get(key) ?? [];
      list.push(a);
      map.set(key, list);
    }
    return [...map.entries()].sort((a, b) =>
      regionDisplayLabel(a[0]).localeCompare(regionDisplayLabel(b[0]), "fr"),
    );
  }, [accountants]);

  const handleDeleteStructure = async (id: string) => {
    const t = getToken();
    if (!t) return;
    await fetch("/api/structures", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` },
      body: JSON.stringify({ id }),
    });
    await loadStructures();
  };

  const hasProfile = profileName.trim().length > 0 || profileImageUrl.trim().length > 0;
  const hasPdfConfig =
    pdfHeader.trim().length > 0 ||
    pdfFooter.trim().length > 0 ||
    pdfHeaderImageUrl.trim().length > 0 ||
    pdfFooterImageUrl.trim().length > 0 ||
    pdfLogoUrl.trim().length > 0 ||
    pdfHeaderTitle.trim().length > 0 ||
    pdfHeaderAddress.trim().length > 0;
  const hasStructure = structures.length > 0;
  const setupDoneCount = [hasProfile, hasPdfConfig, hasStructure].filter(Boolean).length;
  const setupPercent = Math.round((setupDoneCount / 3) * 100);

  if (loading) {
    return (
      <div className="px-4 py-6 lg:px-6 lg:py-8">
        <div className="mx-auto max-w-3xl">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm animate-pulse">
            <div className="h-6 bg-slate-200 rounded w-64 mb-4" />
            <div className="space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-14 bg-slate-100 rounded-xl" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="px-4 py-6 lg:px-6 lg:py-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Paramètres</h1>
          <p className="mt-1 text-sm text-slate-500">
            Gérez votre profil, l’apparence des PDF et vos préférences.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {visibleTabs.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition sm:text-sm ${
                tab === id
                  ? "bg-slate-900 text-white shadow-sm"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "overview" && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-blue-200 bg-blue-50 p-6">
              <h2 className="font-semibold text-blue-900">Vue d’ensemble de la configuration</h2>
              <p className="mt-1 text-xs text-blue-800">
                Les éléments ci-dessous reflètent vos derniers enregistrements.
              </p>
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-blue-100">
                <div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${setupPercent}%` }} />
              </div>
              <p className="mt-1 text-xs text-blue-800">
                {setupDoneCount}/3 sections configurées ({setupPercent}%)
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setTab("profile")}
                className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-slate-300 hover:bg-slate-50"
              >
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Profil</p>
                <p className={`mt-1 text-sm font-semibold ${hasProfile ? "text-emerald-700" : "text-amber-700"}`}>
                  {hasProfile ? "Configure" : "A completer"}
                </p>
                <p className="mt-1 text-xs text-slate-500">Nom: {profileName.trim() || "non renseigne"}</p>
              </button>

              <button
                type="button"
                onClick={() => setTab("pdf")}
                className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-slate-300 hover:bg-slate-50"
              >
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">PDF & logo</p>
                <p className={`mt-1 text-sm font-semibold ${hasPdfConfig ? "text-emerald-700" : "text-amber-700"}`}>
                  {hasPdfConfig ? "Configure" : "A completer"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {hasPdfConfig ? "En-tete/pied ou logo disponibles" : "Aucune personnalisation enregistree"}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setTab("structures")}
                className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-slate-300 hover:bg-slate-50"
              >
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Structures</p>
                <p className={`mt-1 text-sm font-semibold ${hasStructure ? "text-emerald-700" : "text-amber-700"}`}>
                  {hasStructure ? "Configure" : "Optionnel"}
                </p>
                <p className="mt-1 text-xs text-slate-500">{structures.length} structure(s) enregistree(s)</p>
              </button>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Abonnement</p>
              <p className="mt-1 text-sm text-slate-600">
                Plan actuel :{" "}
                <span className="font-semibold text-slate-900">{billingPlanDisplayName(billingPlan)}</span>
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-800">Starter</p>
                  <p className="mt-1 text-[11px] text-slate-500">Inclus pour démarrer.</p>
                </div>
                <div className="rounded-lg border border-indigo-100 bg-indigo-50/60 p-3">
                  <p className="text-xs font-semibold text-indigo-900">Pro</p>
                  <p className="mt-1 text-[11px] text-indigo-800/90">Fonctions avancées.</p>
                  <button
                    type="button"
                    disabled={planBusy || billingPlan === "pro"}
                    onClick={() => void handlePlanSubscribe("pro")}
                    className="mt-2 w-full rounded-md bg-indigo-600 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    {billingPlan === "pro" ? "Plan actif" : "Payer avec Stripe"}
                  </button>
                </div>
                <div className="rounded-lg border border-violet-200 bg-violet-50/70 p-3">
                  <p className="text-xs font-semibold text-violet-900">{TEAM_MODE_UI.planDisplayName}</p>
                  <p className="mt-1 text-[11px] text-violet-900/90">
                    Espace équipe, factures partagées, analyses.
                  </p>
                  <button
                    type="button"
                    disabled={planBusy || billingPlan === "entreprise"}
                    onClick={() => void handlePlanSubscribe("entreprise")}
                    className="mt-2 w-full rounded-md bg-violet-700 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
                  >
                    {billingPlan === "entreprise" ? "Plan actif" : "Payer avec Stripe"}
                  </button>
                </div>
              </div>
              {!!planMsg && <p className="mt-2 text-xs text-emerald-700">{planMsg}</p>}
              <p className="mt-2 text-[10px] text-slate-400">
                Montants : variables <code className="rounded bg-slate-100 px-1">STRIPE_PRO_PRICE_USD_CENTS</code> et{" "}
                <code className="rounded bg-slate-100 px-1">STRIPE_ENTREPRISE_PRICE_USD_CENTS</code> (centimes USD).
                Défauts : 29&nbsp;$ et 99&nbsp;$ si non définies.
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Crédits IA</p>
                  <p className="mt-1 text-lg font-bold text-slate-900">
                    {creditsLoading ? "…" : creditsBalance.toLocaleString("fr-FR")} crédits
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">5$ = 2500 crédits. Minimum 5$.</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void loadCredits()}
                    className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200"
                  >
                    Actualiser
                  </button>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Montant (USD)</label>
                  <input
                    value={purchaseAmountUsd}
                    onChange={(e) => setPurchaseAmountUsd(e.target.value)}
                    inputMode="decimal"
                    className="mt-1 w-44 rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                    placeholder="5"
                  />
                </div>
                <div className="pb-2 text-xs text-slate-500">
                  ≈{" "}
                  <span className="font-semibold text-slate-700">
                    {Math.max(0, Math.round(Number(purchaseAmountUsd || 0) * 100) * 5).toLocaleString("fr-FR")}
                  </span>{" "}
                  crédits
                </div>
                <button
                  type="button"
                  disabled={purchaseBusy}
                  onClick={handleBuyCredits}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                >
                  {purchaseBusy ? "Redirection..." : "Payer avec Stripe"}
                </button>
              </div>
              {!!purchaseMsg && <p className="mt-2 text-xs text-rose-600">{purchaseMsg}</p>}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Diagnostic OCR</p>
              <p className="mt-1 text-xs text-slate-500">
                Vérifie la clé Google Vision sur le serveur, ou teste une facture déjà sur Cloudinary (sans console
                développeur).
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={ocrDiagLoading}
                  onClick={async () => {
                    const t = getToken();
                    if (!t) {
                      setOcrDiagMsg("Connectez-vous d’abord.");
                      return;
                    }
                    setOcrDiagLoading(true);
                    setOcrDiagMsg("");
                    try {
                      const res = await fetch("/api/invoices/ocr-preview", {
                        headers: { Authorization: `Bearer ${t}` },
                      });
                      const data = await res.json().catch(() => ({}));
                      if (res.ok && data.apiReachable) {
                        setOcrDiagMsg("✓ Serveur OCR OK (Google Vision joignable).");
                      } else if (data.hint) {
                        setOcrDiagMsg(`✗ ${data.hint}`);
                      } else {
                        setOcrDiagMsg(data.error || JSON.stringify(data));
                      }
                    } catch {
                      setOcrDiagMsg("Erreur réseau.");
                    } finally {
                      setOcrDiagLoading(false);
                    }
                  }}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                >
                  {ocrDiagLoading ? "Test…" : "Tester le serveur OCR"}
                </button>
              </div>
              {!!ocrDiagMsg && <p className="mt-2 text-xs text-slate-700">{ocrDiagMsg}</p>}

              <div className="mt-4 border-t border-slate-100 pt-4">
                <label className="block text-xs font-medium text-slate-600">
                  URL Cloudinary d’une facture (optionnel)
                </label>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Factures → aperçu du fichier → copier l’adresse de l’image (commence par https://res.cloudinary.com/…)
                </p>
                <input
                  value={ocrTestUrl}
                  onChange={(e) => setOcrTestUrl(e.target.value)}
                  placeholder="https://res.cloudinary.com/…"
                  className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-slate-400"
                />
                <button
                  type="button"
                  disabled={ocrTestLoading || !ocrTestUrl.trim()}
                  onClick={async () => {
                    const t = getToken();
                    if (!t) {
                      setOcrTestMsg("Connectez-vous d’abord.");
                      return;
                    }
                    setOcrTestLoading(true);
                    setOcrTestMsg("");
                    try {
                      const res = await fetch("/api/invoices/ocr-preview", {
                        method: "POST",
                        headers: {
                          "Content-Type": "application/json",
                          Authorization: `Bearer ${t}`,
                        },
                        body: JSON.stringify({
                          fileUrl: ocrTestUrl.trim(),
                          originalName: "facture.jpg",
                          mimeType: "image/jpeg",
                        }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (res.ok && data.success && data.preview) {
                        const p = data.preview;
                        const parts = [
                          p.fournisseur,
                          p.montant != null ? `TTC ${p.montant}` : null,
                          p.dateFacture,
                        ].filter(Boolean);
                        setOcrTestMsg(
                          parts.length
                            ? `✓ ${parts.join(" · ")}`
                            : "✓ Texte lu, mais peu de champs reconnus (photo ou parsing).",
                        );
                      } else {
                        const extra = data.hint ? ` — ${data.hint}` : "";
                        setOcrTestMsg((data.error || `Erreur ${res.status}`) + extra);
                      }
                    } catch {
                      setOcrTestMsg("Erreur réseau.");
                    } finally {
                      setOcrTestLoading(false);
                    }
                  }}
                  className="mt-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 disabled:opacity-50"
                >
                  {ocrTestLoading ? "Lecture…" : "Tester OCR sur cette image"}
                </button>
                {!!ocrTestMsg && <p className="mt-2 text-xs text-slate-700">{ocrTestMsg}</p>}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
              <p>
                Pays par defaut des nouvelles factures:{" "}
                <span className="font-semibold text-slate-800">{defaultInvoiceRegion || "france"}</span>
              </p>
              <p className="mt-1">
                Pour importer des factures depuis une boite mail, allez dans{" "}
                <Link href="/invoices" className="font-semibold text-blue-700 underline decoration-blue-300 hover:text-blue-800">
                  Factures
                </Link>{" "}
                puis l&apos;onglet d&apos;import email.
              </p>
            </div>
          </div>
        )}

        {tab === "profile" && (
          <div className="space-y-6">
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="font-semibold text-slate-900">Photo et nom</h2>
                <p className="mt-1 text-xs text-slate-500">La photo apparaît en haut à droite de l’application.</p>
              </div>
              <div className="space-y-4 p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                  <div className="flex items-center gap-4">
                    {profileImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={profileImageUrl}
                        alt=""
                        className="h-20 w-20 rounded-2xl border border-slate-200 object-cover shadow-sm"
                      />
                    ) : (
                      <div className="flex h-20 w-20 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50 text-2xl text-slate-400">
                        ?
                      </div>
                    )}
                    <div className="flex flex-col gap-2">
                      <label className="cursor-pointer rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-center text-sm font-medium text-slate-800 hover:bg-slate-100">
                        {avatarUploading ? "Envoi…" : "Choisir une photo"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          disabled={avatarUploading}
                          onChange={(e) => void handleAvatarFile(e)}
                        />
                      </label>
                      {profileImageUrl && (
                        <button
                          type="button"
                          disabled={avatarUploading}
                          onClick={() => void handleRemoveAvatar()}
                          className="text-xs font-medium text-rose-600 hover:text-rose-800 disabled:opacity-50"
                        >
                          Retirer la photo
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Email (non modifiable)</label>
                  <input
                    readOnly
                    value={accountEmail}
                    className="w-full cursor-not-allowed rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Nom affiché</label>
                  <input
                    type="text"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
                    placeholder="Votre nom ou pseudo"
                  />
                </div>
                <button
                  type="button"
                  disabled={profileSaving}
                  onClick={() => void handleSaveProfileName()}
                  className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  {profileSaving ? "Enregistrement…" : "Enregistrer le nom"}
                </button>
                {profileMsg && (
                  <p
                    className={`text-sm ${
                      profileMsg.includes("Erreur") || profileMsg.includes("échec") || profileMsg.includes("Impossible")
                        ? "text-rose-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {profileMsg}
                  </p>
                )}
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="font-semibold text-slate-900">Mot de passe</h2>
                <p className="mt-1 text-xs text-slate-500">Minimum 6 caractères.</p>
              </div>
              <div className="space-y-3 p-6">
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                  placeholder="Mot de passe actuel"
                  autoComplete="current-password"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                  placeholder="Nouveau mot de passe"
                  autoComplete="new-password"
                />
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                  placeholder="Confirmer le nouveau mot de passe"
                  autoComplete="new-password"
                />
            <button
                  type="button"
                  disabled={passwordSaving || !currentPassword || !newPassword}
                  onClick={() => void handleChangePassword()}
                  className="w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  {passwordSaving ? "Mise à jour…" : "Mettre à jour le mot de passe"}
            </button>
                {passwordMsg && (
                  <p
                    className={`text-sm ${
                      passwordMsg.includes("incorrect") || passwordMsg.includes("Erreur") || passwordMsg.includes("ne correspondent")
                        ? "text-rose-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {passwordMsg}
              </p>
            )}
          </div>
        </div>
          </div>
        )}

        {tab === "pdf" && (
          <div className="space-y-6">
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <p className="font-medium">Deux modes possibles</p>
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs text-amber-900">
                <li>
                  <strong>Images complètes</strong> : une image pour tout l’en-tête et/ou le pied de page (bandeau). Elle
                  remplace la mise en page texte du haut ou du bas pour l’export PDF.
                </li>
                <li>
                  <strong>Mise en page</strong> : logo, titre, adresse, tableau 4×2, puis texte libre ; sinon uniquement
                  le texte libre d’en-tête / pied.
                </li>
              </ul>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="font-semibold text-slate-900">Images en-tête / pied (optionnel)</h2>
                <p className="mt-1 text-xs text-slate-500">PNG ou JPG recommandés (largeur proche d’une page A4 en paysage pour un rendu net).</p>
              </div>
              <div className="grid gap-6 p-6 sm:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-700">Image d’en-tête pleine largeur</p>
                  {pdfHeaderImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pdfHeaderImageUrl}
                      alt=""
                      className="max-h-24 w-full rounded-lg border border-slate-200 object-contain object-left"
                    />
                  ) : (
                    <p className="text-xs text-slate-400">Aucune image</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <label className="cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100">
                      {pdfAssetUploading === "headerImg" ? "Envoi…" : "Téléverser"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        disabled={pdfAssetUploading !== null}
                        onChange={(e) => void handleUploadPdfImage(e, "pdfHeaderImageUrl")}
                      />
                    </label>
                    {pdfHeaderImageUrl && (
                      <button
                        type="button"
                        disabled={pdfAssetUploading !== null}
                        onClick={() =>
                          void patchPdfField({ pdfHeaderImageUrl: null }, "En-tête image retirée.").then((ok) => {
                            if (ok) setPdfHeaderImageUrl("");
                          })
                        }
                        className="text-xs font-medium text-rose-600 hover:text-rose-800 disabled:opacity-50"
                      >
                        Retirer
                      </button>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium text-slate-700">Image de pied de page</p>
                  {pdfFooterImageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pdfFooterImageUrl}
                      alt=""
                      className="max-h-24 w-full rounded-lg border border-slate-200 object-contain object-left"
                    />
                  ) : (
                    <p className="text-xs text-slate-400">Aucune image</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <label className="cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100">
                      {pdfAssetUploading === "footerImg" ? "Envoi…" : "Téléverser"}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        disabled={pdfAssetUploading !== null}
                        onChange={(e) => void handleUploadPdfImage(e, "pdfFooterImageUrl")}
                      />
                    </label>
                    {pdfFooterImageUrl && (
                      <button
                        type="button"
                        disabled={pdfAssetUploading !== null}
                        onClick={() =>
                          void patchPdfField({ pdfFooterImageUrl: null }, "Pied image retiré.").then((ok) => {
                            if (ok) setPdfFooterImageUrl("");
                          })
                        }
                        className="text-xs font-medium text-rose-600 hover:text-rose-800 disabled:opacity-50"
                      >
                        Retirer
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="font-semibold text-slate-900">Disposition de l’en-tête & aperçu</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Choisissez comment le logo et le tableau sont disposés (sauf si vous utilisez une image d’en-tête
                  pleine largeur).
                </p>
              </div>
              <div className="space-y-4 p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                  <label
                    className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${
                      pdfHeaderLayout === PDF_HEADER_LAYOUT_STACKED
                        ? "border-slate-800 bg-white shadow-sm"
                        : "border-slate-200 bg-slate-50/80"
                    }`}
                  >
                    <input
                      type="radio"
                      name="pdf-header-layout"
                      checked={pdfHeaderLayout === PDF_HEADER_LAYOUT_STACKED}
                      onChange={() => setPdfHeaderLayout(PDF_HEADER_LAYOUT_STACKED)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="text-sm font-medium text-slate-900">Classique</span>
                      <span className="mt-0.5 block text-xs text-slate-600">
                        Logo à gauche, titre et adresse à droite, tableau sur toute la largeur en dessous.
                      </span>
                    </span>
                  </label>
                  <label
                    className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 ${
                      pdfHeaderLayout === PDF_HEADER_LAYOUT_LOGO_TABLE_ROW
                        ? "border-slate-800 bg-white shadow-sm"
                        : "border-slate-200 bg-slate-50/80"
                    }`}
                  >
                    <input
                      type="radio"
                      name="pdf-header-layout"
                      checked={pdfHeaderLayout === PDF_HEADER_LAYOUT_LOGO_TABLE_ROW}
                      onChange={() => setPdfHeaderLayout(PDF_HEADER_LAYOUT_LOGO_TABLE_ROW)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="text-sm font-medium text-slate-900">Logo + tableau sur une ligne</span>
                      <span className="mt-0.5 block text-xs text-slate-600">
                        Titre et adresse au-dessus, puis logo et tableau côte à côte (alignés en bas, comme une ligne
                        flex).
                      </span>
                    </span>
                  </label>
                </div>
                {pdfHeaderLayout === PDF_HEADER_LAYOUT_LOGO_TABLE_ROW &&
                  (!pdfLogoUrl.trim() ||
                    !pdfTable.some((row) => row.some((c) => String(c).trim()))) && (
                    <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Pour ce mode dans le PDF, il faut un <strong>logo</strong> et au moins une cellule du{" "}
                      <strong>tableau</strong> remplie — sinon l’export repasse en disposition classique.
                    </p>
                  )}
                <PdfHeaderPreview
                  layout={pdfHeaderLayout}
                  headerImageUrl={pdfHeaderImageUrl}
                  logoUrl={pdfLogoUrl}
                  title={pdfHeaderTitle}
                  address={pdfHeaderAddress}
                  table={pdfTable}
                  extraText={pdfHeader}
                />
              </div>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-6 py-4">
                <h2 className="font-semibold text-slate-900">Logo, titre, adresse & tableau</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Ignoré pour l’en-tête si une <strong>image d’en-tête</strong> est définie ci-dessus. La disposition
                  (classique ou logo + tableau sur une ligne) est réglée dans la section précédente.
                </p>
              </div>
              <div className="space-y-5 p-6">
                <div className="flex flex-wrap items-start gap-4">
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-slate-700">Logo (exports PDF)</p>
                    {pdfLogoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={pdfLogoUrl}
                        alt=""
                        className="h-16 w-16 rounded-lg border border-slate-200 object-contain"
                      />
                    ) : (
                      <div className="flex h-16 w-16 items-center justify-center rounded-lg border border-dashed border-slate-300 text-xs text-slate-400">
                        —
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <label className="cursor-pointer rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100">
                        {pdfAssetUploading === "logo" ? "Envoi…" : "Choisir le logo"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          disabled={pdfAssetUploading !== null}
                          onChange={(e) => void handleUploadPdfImage(e, "pdfLogoUrl")}
                        />
                      </label>
                      {pdfLogoUrl && (
                        <button
                          type="button"
                          disabled={pdfAssetUploading !== null}
                          onClick={() =>
                            void patchPdfField({ pdfLogoUrl: null }, "Logo retiré.").then((ok) => {
                              if (ok) setPdfLogoUrl("");
                            })
                          }
                          className="text-xs font-medium text-rose-600 hover:text-rose-800 disabled:opacity-50"
                        >
                          Retirer
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="min-w-0 flex-1 space-y-3">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Grand titre</label>
                      <input
                        type="text"
                        value={pdfHeaderTitle}
                        onChange={(e) => setPdfHeaderTitle(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                        placeholder="Nom commercial / raison sociale"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-600">Adresse & informations</label>
                      <textarea
                        value={pdfHeaderAddress}
                        onChange={(e) => setPdfHeaderAddress(e.target.value)}
                        rows={3}
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                        placeholder={"Lignes d’adresse, téléphone, email…"}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="mb-2 block text-xs font-medium text-slate-600">Tableau (4 colonnes × 2 lignes)</label>
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[280px] border-collapse text-sm">
                      <tbody>
                        {pdfTable.map((row, ri) => (
                          <tr key={ri}>
                            {row.map((cell, ci) => (
                              <td key={ci} className="border border-slate-200 p-0">
                                <input
                                  type="text"
                                  value={cell}
                                  onChange={(e) => {
                                    const v = e.target.value;
                                    setPdfTable((prev) => {
                                      const n = prev.map((r) => [...r]);
                                      n[ri]![ci] = v;
                                      return n;
                                    });
                                  }}
                                  className="w-full min-w-0 bg-white px-2 py-2 text-xs text-slate-900 outline-none focus:bg-slate-50"
                                  placeholder="—"
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">Première ligne, puis deuxième ligne (ex. SIRET, TVA, capital…).</p>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Texte libre sous la zone (en-tête)</label>
                  <textarea
                    value={pdfHeader}
                    onChange={(e) => setPdfHeader(e.target.value)}
                    rows={3}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                    placeholder="Texte additionnel sous le tableau (facultatif)."
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600">Pied de page texte</label>
                  <p className="mb-2 text-[11px] text-slate-500">
                    Affiché sous la mention de page si vous n’utilisez pas uniquement l’image de pied.
                  </p>
                  <textarea
                    value={pdfFooter}
                    onChange={(e) => setPdfFooter(e.target.value)}
                    rows={3}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
                    placeholder="Mentions légales, RCS, contact…"
                  />
                </div>

                <button
                  type="button"
                  disabled={pdfSaving}
                  onClick={() => void handleSavePdfBranding()}
                  className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  {pdfSaving ? "Enregistrement…" : "Enregistrer la mise en page PDF"}
                </button>
                {pdfMsg && (
                  <p
                    className={`text-sm ${
                      pdfMsg.includes("Erreur") || pdfMsg.includes("Échec") || pdfMsg.includes("invalide")
                        ? "text-rose-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {pdfMsg}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "preferences" && (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-6 py-4">
              <h2 className="font-semibold text-slate-900">Préférences</h2>
              <p className="mt-1 text-xs text-slate-500">Ces réglages sont mémorisés sur cet ordinateur.</p>
            </div>
            <div className="space-y-4 p-6">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-800">
                  Pays ou zone par défaut (nouvelle facture)
                </label>
                <p className="mb-2 text-xs text-slate-500">
                  Préremplit le pays sur la page Nouvelle facture (`/invoices/new`).
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <select
                    value={defaultInvoiceRegion}
                    onChange={(e) => setDefaultInvoiceRegion(e.target.value)}
                    className="w-full max-w-md rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
                  >
                    {IMAP_REGION_OPTIONS_SORTED.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleSaveDefaultRegion}
                    className="rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-100"
                  >
                    Enregistrer
                  </button>
                </div>
                {prefsMsg && <p className="mt-2 text-sm text-emerald-700">{prefsMsg}</p>}
              </div>
              <div className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                <p className="font-medium text-slate-800">Export PDF</p>
                <p className="mt-1">
                  Sur la page Factures, cochez les pièces puis lancez l’export : un seul fichier peut regrouper plusieurs
                  factures à la fois ; un plafond peut s’appliquer selon la liste.
                </p>
              </div>
            </div>
          </div>
        )}

        {tab === "cabinets" && cabinetFeatureOn && (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-6 py-4">
              <h2 className="font-semibold text-slate-900">Cabinets comptables par pays</h2>
              <p className="mt-1 text-xs text-slate-400">
                Une facture Togo part vers le cabinet Togo, une facture France vers le cabinet France, etc. Plusieurs
                emails par pays sont possibles (copie, associé, secrétariat).
              </p>
              <Link href="/history" className="mt-2 inline-block text-xs font-medium text-indigo-700 hover:underline">
                Historique des envois →
              </Link>
            </div>
            <div className="space-y-5 p-6">
              <div className="space-y-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Envoi automatique global (optionnel)</p>
                  <p className="mt-1 text-xs text-slate-600">
                    En complément des dates planifiées <strong>par facture</strong> (liste Factures ou nouvelle facture),
                    vous pouvez aussi envoyer en lot à heure fixe (Europe/Paris) toutes les pièces prêtes non encore
                    envoyées. Notification à chaque envoi (manuel ou planifié).
                  </p>
                </div>
                {!cabinetSchedule.canEdit && (
                  <p className="text-xs text-amber-800">
                    Lecture seule : seul le propriétaire du compte peut activer la planification.
                  </p>
                )}
                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={cabinetSchedule.enabled}
                    disabled={!cabinetSchedule.canEdit}
                    onChange={(e) => setCabinetSchedule((p) => ({ ...p, enabled: e.target.checked }))}
                    className="rounded border-slate-300"
                  />
                  Activer l’envoi planifié
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Fréquence</label>
                    <select
                      value={cabinetSchedule.frequency}
                      disabled={!cabinetSchedule.canEdit || !cabinetSchedule.enabled}
                      onChange={(e) =>
                        setCabinetSchedule((p) => ({
                          ...p,
                          frequency: e.target.value as "off" | "daily" | "weekly" | "monthly",
                        }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50"
                    >
                      <option value="daily">Tous les jours</option>
                      <option value="weekly">Chaque semaine</option>
                      <option value="monthly">Chaque mois</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Heure (Paris)</label>
                    <select
                      value={cabinetSchedule.hourParis}
                      disabled={!cabinetSchedule.canEdit || !cabinetSchedule.enabled}
                      onChange={(e) =>
                        setCabinetSchedule((p) => ({ ...p, hourParis: Number(e.target.value) }))
                      }
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50"
                    >
                      {Array.from({ length: 24 }, (_, h) => (
                        <option key={h} value={h}>
                          {String(h).padStart(2, "0")}:00
                        </option>
                      ))}
                    </select>
                  </div>
                  {cabinetSchedule.enabled && cabinetSchedule.frequency === "weekly" && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Jour</label>
                      <select
                        value={cabinetSchedule.weekday}
                        disabled={!cabinetSchedule.canEdit}
                        onChange={(e) =>
                          setCabinetSchedule((p) => ({ ...p, weekday: Number(e.target.value) }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value={1}>Lundi</option>
                        <option value={2}>Mardi</option>
                        <option value={3}>Mercredi</option>
                        <option value={4}>Jeudi</option>
                        <option value={5}>Vendredi</option>
                        <option value={6}>Samedi</option>
                        <option value={7}>Dimanche</option>
                      </select>
                    </div>
                  )}
                  {cabinetSchedule.enabled && cabinetSchedule.frequency === "monthly" && (
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Jour du mois (1–28)</label>
                      <select
                        value={cabinetSchedule.monthDay}
                        disabled={!cabinetSchedule.canEdit}
                        onChange={(e) =>
                          setCabinetSchedule((p) => ({ ...p, monthDay: Number(e.target.value) }))
                        }
                        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    checked={cabinetSchedule.onlyConfirmed}
                    disabled={!cabinetSchedule.canEdit}
                    onChange={(e) =>
                      setCabinetSchedule((p) => ({ ...p, onlyConfirmed: e.target.checked }))
                    }
                    className="rounded border-slate-300"
                  />
                  Uniquement les factures confirmées par l’entreprise
                </label>
                <div className="flex flex-wrap gap-4">
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={cabinetSchedule.notifyInApp}
                      disabled={!cabinetSchedule.canEdit}
                      onChange={(e) =>
                        setCabinetSchedule((p) => ({ ...p, notifyInApp: e.target.checked }))
                      }
                      className="rounded border-slate-300"
                    />
                    Notification dans l’app (cloche)
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-800">
                    <input
                      type="checkbox"
                      checked={cabinetSchedule.notifyEmail}
                      disabled={!cabinetSchedule.canEdit}
                      onChange={(e) =>
                        setCabinetSchedule((p) => ({ ...p, notifyEmail: e.target.checked }))
                      }
                      className="rounded border-slate-300"
                    />
                    Email de confirmation
                  </label>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveCabinetSchedule()}
                  disabled={scheduleSaving || !cabinetSchedule.canEdit}
                  className="rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-800 disabled:opacity-50"
                >
                  {scheduleSaving ? "Enregistrement…" : "Enregistrer la planification"}
                </button>
                {scheduleMsg && (
                  <p
                    className={`text-xs ${scheduleMsg.includes("Erreur") || scheduleMsg.includes("seul") ? "text-rose-700" : "text-emerald-700"}`}
                  >
                    {scheduleMsg}
                  </p>
                )}
              </div>

              {accountantsByRegion.length === 0 ? (
                <p className="text-sm text-slate-500">Aucun cabinet configuré.</p>
              ) : (
                <ul className="space-y-4">
                  {accountantsByRegion.map(([regionKey, rows]) => (
                    <li key={regionKey} className="rounded-xl border border-slate-200 bg-slate-50/80 p-4">
                      <p className="text-sm font-semibold text-slate-900">{regionDisplayLabel(regionKey)}</p>
                      <ul className="mt-2 space-y-2">
                        {rows.map((a) => (
                          <li
                            key={a.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                          >
                            <div className="min-w-0">
                              {a.label && <p className="text-sm font-medium text-slate-900">{a.label}</p>}
                              <p className="truncate text-xs text-slate-600">{a.email}</p>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteCabinet(a.id)}
                              className="shrink-0 text-xs text-rose-500 hover:text-rose-700"
                            >
                              Retirer
                            </button>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-medium text-slate-800">Ajouter un cabinet</p>
                <select
                  value={newCabinet.region}
                  onChange={(e) => setNewCabinet((p) => ({ ...p, region: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none"
                >
                  {IMAP_REGION_OPTIONS_SORTED.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <input
                  type="email"
                  value={newCabinet.email}
                  onChange={(e) => setNewCabinet((p) => ({ ...p, email: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none"
                  placeholder="Email du cabinet"
                />
                <input
                  type="text"
                  value={newCabinet.label}
                  onChange={(e) => setNewCabinet((p) => ({ ...p, label: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none"
                  placeholder="Nom du cabinet (optionnel)"
                />
                <button
                  type="button"
                  onClick={() => void handleAddCabinet()}
                  disabled={cabinetSaving || !newCabinet.email.trim()}
                  className="w-full rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700 disabled:opacity-50"
                >
                  {cabinetSaving ? "Enregistrement…" : "Enregistrer le cabinet"}
                </button>
                {cabinetMsg && (
                  <p
                    className={`text-xs ${cabinetMsg.includes("Erreur") || cabinetMsg.includes("requis") ? "text-rose-700" : "text-emerald-700"}`}
                  >
                    {cabinetMsg}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {tab === "structures" && (
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-6 py-4">
              <h2 className="font-semibold text-slate-900">Structures juridiques</h2>
              <p className="mt-1 text-xs text-slate-400">Plusieurs entités (sociétés, associations) par pays.</p>
            </div>
            <div className="space-y-5 p-6">
              {structures.length > 0 && (
                <ul className="space-y-2">
                  {structures.map((s) => (
                    <li
                      key={s.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"
                    >
                      <div>
                        <p className="text-sm font-medium text-slate-900">{s.name}</p>
                        <p className="text-xs text-slate-400">
                          {regionOptions.find((r) => r.value === s.region)?.flag} {s.region} — {s.type}
                          {s.siret ? ` — SIRET ${s.siret}` : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteStructure(s.id)}
                        className="text-xs text-rose-500 transition hover:text-rose-700"
                      >
                        Supprimer
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-medium text-slate-800">Ajouter une structure</p>
                <input
                  type="text"
                  value={newStruct.name}
                  onChange={(e) => setNewStruct((s) => ({ ...s, name: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
                  placeholder="Nom de la société / structure"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={newStruct.region}
                    onChange={(e) => setNewStruct((s) => ({ ...s, region: e.target.value.trim().toLowerCase() }))}
                    list="known-regions-list"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none"
                    placeholder="Pays / zone"
                  />
                  <select
                    value={newStruct.type}
                    onChange={(e) => setNewStruct((s) => ({ ...s, type: e.target.value }))}
                    className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-none"
                  >
                    {businessTypes.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <datalist id="known-regions-list">
                  {knownRegions.map((r) => (
                    <option key={r} value={r} />
                  ))}
                </datalist>
                <input
                  type="text"
                  value={newStruct.siret}
                  onChange={(e) => setNewStruct((s) => ({ ...s, siret: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-slate-500 focus:outline-none"
                  placeholder="SIRET (optionnel)"
                />
                <button
                  type="button"
                  onClick={() => void handleAddStructure()}
                  disabled={savingStruct || !newStruct.name.trim()}
                  className="w-full rounded-xl bg-slate-800 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700 disabled:opacity-50"
                >
                  {savingStruct ? "Ajout…" : "Ajouter la structure"}
                </button>
                {structMsg && (
                  <p
                    className={`rounded-lg px-3 py-2 text-center text-xs ${
                      structMsg.includes("Erreur") ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {structMsg}
                  </p>
                )}
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
