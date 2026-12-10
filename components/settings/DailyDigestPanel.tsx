"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Mail, Send } from "lucide-react";
import { useCurrentUser } from "../../lib/currentUserContext";
import { getSupabaseBrowser } from "../../lib/supabaseBrowser";

/** Opt-in digest e-mail matinal (≈ 08:00 Europe/Paris) + envoi test. */
export default function DailyDigestPanel() {
  const { user, loading: userLoading } = useCurrentUser();
  const supabase = useMemo(() => getSupabaseBrowser(), []);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testMessage, setTestMessage] = useState<{
    kind: "ok" | "err";
    text: string;
  } | null>(null);

  const load = useCallback(async () => {
    if (!user?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: qErr } = await supabase
      .from("profiles")
      .select("daily_digest_enabled")
      .eq("id", user.id)
      .maybeSingle();
    if (qErr) {
      setError(qErr.message);
      setLoading(false);
      return;
    }
    setEnabled(data?.daily_digest_enabled !== false);
    setLoading(false);
  }, [supabase, user?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async () => {
    if (!user?.id || busy || testBusy) return;
    const next = !enabled;
    setBusy(true);
    setError(null);
    setEnabled(next);
    const { error: uErr } = await supabase
      .from("profiles")
      .update({ daily_digest_enabled: next })
      .eq("id", user.id);
    if (uErr) {
      setEnabled(!next);
      setError(uErr.message);
    }
    setBusy(false);
  };

  const sendTest = async () => {
    if (!user?.email || testBusy || busy) return;
    setTestBusy(true);
    setTestMessage(null);
    setError(null);
    try {
      const res = await fetch("/api/account/daily-digest-test", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
        empty?: boolean;
        email?: string;
      };
      if (!res.ok) {
        setTestMessage({
          kind: "err",
          text: body.error || `Échec (${res.status}).`,
        });
        return;
      }
      const emptyHint = body.empty
        ? " (aucune tâche — mail « rien à signaler »)."
        : ".";
      setTestMessage({
        kind: "ok",
        text: `Mail test envoyé à ${body.email ?? user.email}${emptyHint}`,
      });
    } catch {
      setTestMessage({
        kind: "err",
        text: "Réseau indisponible — réessayez.",
      });
    } finally {
      setTestBusy(false);
    }
  };

  if (userLoading || loading) {
    return (
      <section
        id="daily-digest"
        className="ui-surface flex items-center gap-2 rounded-2xl p-5 text-sm text-[color:var(--foreground)]/55"
      >
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Chargement du digest…
      </section>
    );
  }

  if (!user) return null;

  return (
    <section id="daily-digest" className="ui-surface space-y-4 rounded-2xl p-5">
      <header className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-soft)] ring-1 ring-[var(--line)]">
          <Mail className="h-4 w-4 text-[var(--accent)]" aria-hidden />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
            E-mail
          </p>
          <h2 className="mt-1 text-lg font-semibold text-[var(--foreground)]">Digest matinal</h2>
          <p className="mt-1 text-sm text-[color:var(--foreground)]/55">
            Chaque jour vers 08:00 (Europe/Paris) : en retard, en cours, à venir et à faire —
            uniquement vos tâches.
            {user.email ? (
              <span className="text-[color:var(--foreground)]/35"> · {user.email}</span>
            ) : null}
          </p>
        </div>
      </header>

      <label className="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-[var(--line)] bg-[var(--surface-soft)]/50 px-4 py-3">
        <span className="text-sm font-medium text-[var(--foreground)]">
          Recevoir le digest matinal
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={busy || testBusy}
          onClick={() => void toggle()}
          className={[
            "relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200",
            enabled ? "bg-[var(--accent)]" : "bg-[var(--line-strong)]",
            busy || testBusy ? "opacity-60" : "",
          ].join(" ")}
        >
          <span
            className={[
              "absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200",
              enabled ? "translate-x-5" : "translate-x-0",
            ].join(" ")}
          />
        </button>
      </label>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button
          type="button"
          onClick={() => void sendTest()}
          disabled={testBusy || busy || !user.email}
          className="ui-btn ui-btn-secondary h-9 justify-center gap-2 px-3 text-xs disabled:opacity-60"
        >
          {testBusy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
          ) : (
            <Send className="h-3.5 w-3.5" aria-hidden />
          )}
          {testBusy ? "Envoi…" : "Envoyer un mail test"}
        </button>
        <p className="text-[11px] text-[color:var(--foreground)]/40 sm:ml-1">
          Aperçu immédiat du rendu (même avec aucune tâche).
        </p>
      </div>

      {testMessage ? (
        <p
          className={
            testMessage.kind === "ok"
              ? "text-xs text-emerald-700"
              : "text-xs text-red-600"
          }
          role="status"
        >
          {testMessage.text}
        </p>
      ) : null}

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </section>
  );
}
