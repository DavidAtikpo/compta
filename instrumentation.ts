export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { ensureAppDatabaseSchema } = await import("@/lib/ensure-app-schema");
  try {
    await ensureAppDatabaseSchema();
  } catch (err) {
    console.error("[ensure-app-schema]", (err as Error).message);
  }
}