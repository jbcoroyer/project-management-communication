import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../../lib/server/cronAuth";
import { runDailyDigest } from "../../../../lib/server/runDailyDigest";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Cron Vercel : digest matinal des tâches (08:00 Europe/Paris).
 * Planifié à 06:00 et 07:00 UTC ; le handler n’envoie que pendant l’heure Paris 08h
 * (sauf `?force=1` avec auth, pour un test manuel).
 *
 * Secrets : CRON_SECRET, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, RESEND_FROM_EMAIL.
 */
export async function GET(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Supabase non configuré" }, { status: 500 });
  }

  const force = new URL(request.url).searchParams.get("force") === "1";
  const admin = createClient(url, key, { auth: { persistSession: false } });

  try {
    const result = await runDailyDigest(admin, { force });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : "daily-digest failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
