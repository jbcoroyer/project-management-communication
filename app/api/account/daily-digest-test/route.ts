import { NextResponse } from "next/server";
import { createServerSupabase } from "../../../../lib/server/supabaseServer";
import { createSupabaseAdmin } from "../../../../lib/server/supabaseAdmin";
import { sendDigestToUser } from "../../../../lib/server/runDailyDigest";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Envoie immédiatement un digest de test à l’utilisateur connecté
 * (même rendu que le cron, y compris si aucune tâche).
 */
export async function POST() {
  const supabase = await createServerSupabase();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();

  if (userErr || !user?.id) {
    return NextResponse.json({ error: "Non authentifié." }, { status: 401 });
  }

  const email = user.email?.trim() ?? "";
  if (!email) {
    return NextResponse.json(
      { error: "Aucune adresse e-mail sur ce compte." },
      { status: 400 },
    );
  }

  try {
    const admin = createSupabaseAdmin();
    const result = await sendDigestToUser(admin, {
      userId: user.id,
      email,
      allowEmpty: true,
      includeEmptySections: true,
      subjectPrefix: "[Test] ",
    });

    if (!result.sent) {
      let hint = "";
      if (result.reason === "missing_api_key" || result.reason === "missing_from") {
        hint =
          " Connectez Outlook 365 (Réglages → Compte) ou configurez RESEND_API_KEY / RESEND_FROM_EMAIL.";
      } else if (result.reason === "missing_outlook") {
        hint =
          " Déconnectez puis reconnectez Outlook 365 pour autoriser l’envoi d’e-mails (Mail.Send).";
      }
      return NextResponse.json(
        {
          error: `Envoi impossible (${result.reason ?? "erreur"}).${hint}`,
          detail: result.detail,
          empty: result.empty,
          today: result.today,
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ok: true,
      email: result.email,
      today: result.today,
      empty: result.empty,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Échec envoi digest test";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
