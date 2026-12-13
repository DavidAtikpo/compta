import { pool } from "./postgres";
import { isInvoiceExtractionDone } from "./invoice-extraction-marker";
import { normalizeRegionKey } from "./country-regions";
import { isSentToCabinetRegion, type CabinetSendRegions } from "./invoice-workflow-ui";
import { loadInvoiceCabinetSendsMap } from "./invoice-cabinet-sends";
import { resolveCabinetRecipientEmails } from "./cabinet-send";

type InvoiceRow = {
  id: string;
  region: string | null;
  ocrText: string | null;
  montantTTC: number | null;
  amount: number | null;
  fournisseur: string | null;
  numeroFacture: string | null;
  invoiceDate: string | null;
  userConfirmedAt: Date | string | null;
  status: string;
};

/** Factures prêtes à envoyer, groupées par région (clé normalisée). */
export async function listEligibleInvoicesByRegion(
  workspaceOwnerId: string,
  onlyConfirmed: boolean,
): Promise<Map<string, string[]>> {
  const res = await pool.query(
    `SELECT id, region, "ocrText", "montantTTC", amount, fournisseur, "numeroFacture",
            "invoiceDate", "userConfirmedAt", status
     FROM invoices
     WHERE "userId" = $1 AND "deletedAt" IS NULL AND "fileUrl" IS NOT NULL
       AND status != 'archived'
       AND ($2::boolean = false OR "userConfirmedAt" IS NOT NULL)`,
    [workspaceOwnerId, onlyConfirmed],
  );
  const rows = res.rows as InvoiceRow[];
  if (rows.length === 0) return new Map();

  const ids = rows.map((r) => r.id);
  const sendsMap = await loadInvoiceCabinetSendsMap(workspaceOwnerId, ids);

  const byRegion = new Map<string, string[]>();

  for (const inv of rows) {
    if (!isInvoiceExtractionDone(inv)) continue;
    const regionKey = normalizeRegionKey(inv.region || "france");
    const cabinetSentAtByRegion = sendsMap.get(inv.id) as CabinetSendRegions | undefined;
    if (isSentToCabinetRegion({ cabinetSentAtByRegion }, regionKey)) continue;

    const list = byRegion.get(regionKey) ?? [];
    list.push(inv.id);
    byRegion.set(regionKey, list);
  }

  return byRegion;
}

export async function regionsWithCabinetConfigured(
  workspaceOwnerId: string,
  regionKeys: string[],
): Promise<string[]> {
  const out: string[] = [];
  for (const key of regionKeys) {
    const emails = await resolveCabinetRecipientEmails(key, workspaceOwnerId);
    if (emails.length > 0) out.push(key);
  }
  return out;
}