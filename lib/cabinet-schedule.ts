import type { CabinetAutoSendFrequency, CabinetScheduleRow } from "./cabinet-schedule-schema";

const PARIS = "Europe/Paris";

type ParisParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  weekdayIso: number;
};

function parisParts(now: Date): ParisParts {
  const dtf = new Intl.DateTimeFormat("en-GB", {
    timeZone: PARIS,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(dtf.formatToParts(now).map((p) => [p.type, p.value]));
  const weekdayShort = new Intl.DateTimeFormat("en-US", {
    timeZone: PARIS,
    weekday: "short",
  }).format(now);
  const weekdayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    weekdayIso: weekdayMap[weekdayShort] ?? 1,
  };
}

export function normalizeCabinetFrequency(raw: string | null | undefined): CabinetAutoSendFrequency {
  const v = String(raw || "off").toLowerCase();
  if (v === "daily" || v === "weekly" || v === "monthly") return v;
  return "off";
}

export function cabinetScheduleSlotKey(row: CabinetScheduleRow, now: Date = new Date()): string | null {
  const freq = normalizeCabinetFrequency(row.cabinetAutoSendFrequency);
  if (!row.cabinetAutoSendEnabled || freq === "off") return null;
  const p = parisParts(now);
  const h = row.cabinetAutoSendHourParis;
  if (p.hour !== h) return null;

  if (freq === "daily") {
    return `daily:${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}:${h}`;
  }
  if (freq === "weekly") {
    if (p.weekdayIso !== row.cabinetAutoSendWeekday) return null;
    return `weekly:${p.year}-W${p.weekdayIso}:${h}`;
  }
  const monthDay = Math.min(28, Math.max(1, row.cabinetAutoSendMonthDay));
  if (p.day !== monthDay) return null;
  return `monthly:${p.year}-${String(p.month).padStart(2, "0")}-${String(monthDay).padStart(2, "0")}:${h}`;
}

export function isCabinetAutoSendDue(row: CabinetScheduleRow, now: Date = new Date()): boolean {
  const slot = cabinetScheduleSlotKey(row, now);
  if (!slot) return false;
  if (row.cabinetAutoSendLastRunSlot === slot) return false;
  return true;
}

export function cabinetScheduleToApi(row: CabinetScheduleRow) {
  const freq = normalizeCabinetFrequency(row.cabinetAutoSendFrequency);
  return {
    enabled: row.cabinetAutoSendEnabled && freq !== "off",
    frequency: freq,
    hourParis: row.cabinetAutoSendHourParis,
    weekday: row.cabinetAutoSendWeekday,
    monthDay: row.cabinetAutoSendMonthDay,
    onlyConfirmed: row.cabinetAutoSendOnlyConfirmed,
    notifyInApp: row.cabinetNotifyOnSend,
    notifyEmail: row.cabinetNotifyEmail,
    lastRunSlot: row.cabinetAutoSendLastRunSlot,
  };
}