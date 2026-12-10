"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Mail } from "lucide-react";
import { useCurrentUser } from "../../lib/currentUserContext";
import { getSupabaseBrowser } from "../../lib/supabaseBrowser";

/** Opt-in digest e-mail matinal (08:00 Europe/Paris). */
export default function DailyDigestPanel() {
  const { user, loading: userLoading } = useCurrentUser();
  const supabase = useMemo(() => getSupabaseBrowser(), []);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    if (!user?.id || busy) return;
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

  if (userLoading || loading) {
    return (
      <section className="ui-surface flex items-center gap-2 rounded-2xl p-5 text-sm text-[color:var(--foreground)]/55">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        Chargement du digest…
      </section>
    );
  }

  if (!user) return null;

  return (
    <section className="ui-surface space-y-4 rounded-2xl p-5">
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
            Chaque jour à 08:00 (Europe/Paris) : en retard, en cours, à venir et à faire — uniquement
            vos tâches.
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
          disabled={busy}
          onClick={() => void toggle()}
          className={[
            "relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200",
            enabled ? "bg-[var(--accent)]" : "bg-[var(--line-strong)]",
            busy ? "opacity-60" : "",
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

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </section>
  );
}
