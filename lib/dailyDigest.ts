import { DONE_COLUMN_NAME } from "./workflowConstants";
import type { Task } from "./types";

export const DAILY_DIGEST_TIMEZONE = "Europe/Paris";
/** Fenêtre « à venir » : échéance dans les N prochains jours (hors aujourd’hui passé). */
export const DAILY_DIGEST_UPCOMING_DAYS = 7;

export type DigestBucket = "overdue" | "inProgress" | "upcoming" | "todo";

export type DigestTaskLine = {
  id: string;
  title: string;
  deadline: string | null;
  column: string;
  salonTitle: string | null;
  bucket: DigestBucket;
};

export type UserDigest = {
  overdue: DigestTaskLine[];
  inProgress: DigestTaskLine[];
  upcoming: DigestTaskLine[];
  todo: DigestTaskLine[];
};

/** Date civile YYYY-MM-DD dans un fuseau donné. */
export function civilDateInTimeZone(now: Date, timeZone: string = DAILY_DIGEST_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

/** Heure 0–23 dans le fuseau (pour le gate cron 08:00 Paris). */
export function hourInTimeZone(now: Date, timeZone: string = DAILY_DIGEST_TIMEZONE): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const raw = parts.find((p) => p.type === "hour")?.value ?? "0";
  // Certains runtimes renvoient "24" pour minuit.
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return 0;
  return n === 24 ? 0 : n;
}

/** true si on est dans l’heure d’envoi matinale (08:00–08:59 Europe/Paris). */
export function isDailyDigestSendHour(now: Date = new Date()): boolean {
  return hourInTimeZone(now, DAILY_DIGEST_TIMEZONE) === 8;
}

function deadlineOnly(deadline: string | null | undefined): string | null {
  if (!deadline?.trim()) return null;
  const d = deadline.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** Jours entre today et deadline (0 = aujourd’hui), dates civiles YYYY-MM-DD. */
export function daysBetweenCivil(today: string, deadline: string): number {
  const t = Date.parse(`${today}T12:00:00Z`);
  const d = Date.parse(`${deadline}T12:00:00Z`);
  return Math.round((d - t) / 86_400_000);
}

function salonTitleOf(task: Task): string | null {
  // Titres tels que saisis — pas de normalisation de casse.
  const salon = task.salonName?.trim() || null;
  if (salon) return salon;
  const event = task.eventName?.trim() || null;
  return event;
}

function toLine(task: Task, bucket: DigestBucket): DigestTaskLine {
  return {
    id: task.id,
    title: task.projectName || "(sans titre)",
    deadline: deadlineOnly(task.deadline),
    column: task.column,
    salonTitle: salonTitleOf(task),
    bucket,
  };
}

/**
 * Classe une tâche dans un seul seau (priorité : retard → en cours → à venir → à faire).
 * Ignore Terminé / archivées / sous-tâches.
 */
export function classifyDigestTask(
  task: Task,
  today: string,
  upcomingDays: number = DAILY_DIGEST_UPCOMING_DAYS,
): DigestBucket | null {
  if (task.isArchived) return null;
  if (task.parentTaskId) return null;
  if (task.column === DONE_COLUMN_NAME) return null;

  const dl = deadlineOnly(task.deadline);
  if (dl && dl < today) return "overdue";

  const col = task.column.trim();
  if (col === "En cours" || col === "En validation") return "inProgress";

  if (dl) {
    const delta = daysBetweenCivil(today, dl);
    if (delta >= 0 && delta <= upcomingDays) return "upcoming";
  }

  if (col === "À faire" || col.length > 0) return "todo";
  return null;
}

export function buildUserDigest(
  tasks: Task[],
  today: string,
  upcomingDays: number = DAILY_DIGEST_UPCOMING_DAYS,
): UserDigest {
  const digest: UserDigest = {
    overdue: [],
    inProgress: [],
    upcoming: [],
    todo: [],
  };

  for (const task of tasks) {
    const bucket = classifyDigestTask(task, today, upcomingDays);
    if (!bucket) continue;
    digest[bucket].push(toLine(task, bucket));
  }

  const byDeadlineThenTitle = (a: DigestTaskLine, b: DigestTaskLine) => {
    const da = a.deadline ?? "9999-99-99";
    const db = b.deadline ?? "9999-99-99";
    if (da !== db) return da < db ? -1 : 1;
    return a.title.localeCompare(b.title, "fr");
  };

  digest.overdue.sort(byDeadlineThenTitle);
  digest.inProgress.sort(byDeadlineThenTitle);
  digest.upcoming.sort(byDeadlineThenTitle);
  digest.todo.sort(byDeadlineThenTitle);

  return digest;
}

export function digestHasItems(digest: UserDigest): boolean {
  return (
    digest.overdue.length +
      digest.inProgress.length +
      digest.upcoming.length +
      digest.todo.length >
    0
  );
}

function formatDeadlineFr(deadline: string | null): string {
  if (!deadline) return "sans échéance";
  const [y, m, d] = deadline.split("-");
  if (!y || !m || !d) return deadline;
  return `${d}/${m}/${y}`;
}

function renderSection(
  title: string,
  lines: DigestTaskLine[],
  includeEmpty: boolean,
): string {
  if (lines.length === 0) {
    return includeEmpty ? `${title} (0)\n— Aucune\n` : "";
  }
  const items = lines
    .map((line) => {
      const salon = line.salonTitle ? ` · ${line.salonTitle}` : "";
      return `• ${line.title}${salon} — ${formatDeadlineFr(line.deadline)}`;
    })
    .join("\n");
  return `${title} (${lines.length})\n${items}\n`;
}

function renderSectionHtml(
  title: string,
  lines: DigestTaskLine[],
  includeEmpty: boolean,
): string {
  if (lines.length === 0) {
    return includeEmpty
      ? `<h2 style="font-size:16px;margin:20px 0 8px;">${escapeHtml(title)} (0)</h2><p style="margin:0;color:#666;">— Aucune</p>`
      : "";
  }
  const items = lines
    .map((line) => {
      const salon = line.salonTitle
        ? ` · <em>${escapeHtml(line.salonTitle)}</em>`
        : "";
      return `<li><strong>${escapeHtml(line.title)}</strong>${salon} — ${escapeHtml(formatDeadlineFr(line.deadline))}</li>`;
    })
    .join("");
  return `<h2 style="font-size:16px;margin:20px 0 8px;">${escapeHtml(title)} (${lines.length})</h2><ul style="padding-left:18px;margin:0;">${items}</ul>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildDigestEmail(params: {
  displayName: string | null;
  digest: UserDigest;
  today: string;
  appUrl?: string;
  /** Affiche les 4 sections même à 0 (mail test). */
  includeEmptySections?: boolean;
  /** Préfixe sujet, ex. `[Test] `. */
  subjectPrefix?: string;
}): { subject: string; text: string; html: string } {
  const name = params.displayName?.trim() || "bonjour";
  const [, m, d] = params.today.split("-");
  const dateLabel = m && d ? `${d}/${m}` : params.today;
  const empty = !digestHasItems(params.digest);
  const includeEmpty = params.includeEmptySections === true || empty;
  const prefix = params.subjectPrefix ?? "";
  const subject = `${prefix}Tuesday — votre journée (${dateLabel})`;

  const emptyNotice = empty
    ? "Rien à signaler pour aujourd’hui — aucune tâche en retard, en cours, à venir ou à faire.\n"
    : "";

  const sectionsText = [
    renderSection("En retard", params.digest.overdue, includeEmpty),
    renderSection("En cours", params.digest.inProgress, includeEmpty),
    renderSection("À venir", params.digest.upcoming, includeEmpty),
    renderSection("À faire", params.digest.todo, includeEmpty),
  ]
    .filter(Boolean)
    .join("\n");

  const text = [
    `Bonjour ${name},`,
    "",
    `Voici le résumé de vos tâches pour aujourd’hui (${params.today}, Europe/Paris).`,
    "",
    emptyNotice.trimEnd(),
    emptyNotice ? "" : null,
    sectionsText.trimEnd(),
    "",
    params.appUrl ? `Ouvrir Tuesday : ${params.appUrl}` : "",
    "",
    "Pour couper ce mail : Réglages → Compte → Digest matinal.",
  ]
    .filter((line): line is string => line != null)
    .filter((line, i, arr) => !(line === "" && arr[i - 1] === ""))
    .join("\n")
    .trimEnd();

  const emptyNoticeHtml = empty
    ? `<p style="margin:16px 0;padding:12px;background:#f6f6f6;border-radius:8px;"><strong>Rien à signaler</strong> pour aujourd’hui — aucune tâche en retard, en cours, à venir ou à faire.</p>`
    : "";

  const sectionsHtml = [
    renderSectionHtml("En retard", params.digest.overdue, includeEmpty),
    renderSectionHtml("En cours", params.digest.inProgress, includeEmpty),
    renderSectionHtml("À venir", params.digest.upcoming, includeEmpty),
    renderSectionHtml("À faire", params.digest.todo, includeEmpty),
  ].join("");

  const appLink = params.appUrl
    ? `<p style="margin-top:24px;"><a href="${escapeHtml(params.appUrl)}">Ouvrir Tuesday</a></p>`
    : "";

  const html = `<!DOCTYPE html><html lang="fr"><body style="font-family:system-ui,sans-serif;color:#111;line-height:1.45;">
<p>Bonjour ${escapeHtml(name)},</p>
<p>Voici le résumé de vos tâches pour aujourd’hui (<strong>${escapeHtml(params.today)}</strong>, Europe/Paris).</p>
${emptyNoticeHtml}
${sectionsHtml}
${appLink}
<p style="margin-top:24px;color:#666;font-size:13px;">Pour couper ce mail : Réglages → Compte → Digest matinal.</p>
</body></html>`;

  return { subject, text, html };
}
