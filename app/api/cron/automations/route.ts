import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isCronAuthorized } from "../../../../lib/server/cronAuth";
import { runAutomationsServer } from "../../../../lib/server/runAutomations";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Cron Vercel : exécute les automatisations hors navigateur.
 * Définir CRON_SECRET sur Vercel (Authorization: Bearer …).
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

  const admin = createClient(url, key, { auth: { persistSession: false } });
  const result = await runAutomationsServer(admin);
  return NextResponse.json({ ok: true, ...result });
}
