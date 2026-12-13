import "dotenv/config";
import pg from "pg";

function prismaSchemaFromUrl(url) {
  const fromEnv = process.env.DATABASE_SCHEMA?.trim();
  if (fromEnv && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(fromEnv)) return fromEnv;
  if (!url) return undefined;
  const m = url.match(/[?&]schema=([^&]+)/);
  const raw = m ? decodeURIComponent(m[1]) : undefined;
  return raw && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(raw) ? raw : undefined;
}

function unpooledUrl(url) {
  if (!url) return undefined;
  return url.replace(/(ep-[^.]+)-pooler(\.[^/]+)/, "$1$2");
}

const pooledUrl = process.env.DATABASE_URL;
const connectionString = unpooledUrl(pooledUrl) ?? pooledUrl;
const prismaSchema = prismaSchemaFromUrl(pooledUrl);

const pool = new pg.Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  ...(prismaSchema ? { options: `-c search_path=${prismaSchema},public` } : {}),
});

await pool.query(`
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendEnabled" BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendFrequency" VARCHAR(16) NOT NULL DEFAULT 'off';
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendHourParis" SMALLINT NOT NULL DEFAULT 8;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendWeekday" SMALLINT NOT NULL DEFAULT 1;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendMonthDay" SMALLINT NOT NULL DEFAULT 1;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendOnlyConfirmed" BOOLEAN NOT NULL DEFAULT true;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetAutoSendLastRunSlot" VARCHAR(64);
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetNotifyOnSend" BOOLEAN NOT NULL DEFAULT true;
  ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "cabinetNotifyEmail" BOOLEAN NOT NULL DEFAULT true;
`);
console.log("User cabinet columns OK");
await pool.end();