/** Auth partagée pour les routes `/api/cron/*`. */
export function isCronAuthorized(request: Request): boolean {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const auth = request.headers.get("authorization");
  const vercelCron = request.headers.get("x-vercel-cron");

  // Vercel Cron envoie Authorization: Bearer <CRON_SECRET> quand la var est définie.
  if (cronSecret && auth === `Bearer ${cronSecret}`) return true;

  // Secours : en-tête interne Vercel Cron (réseau plateforme).
  if (vercelCron) return true;

  // Local sans secret configuré uniquement.
  return process.env.NODE_ENV === "development" && !cronSecret;
}
