import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  buildDigestEmail,
  buildUserDigest,
  civilDateInTimeZone,
  DAILY_DIGEST_TIMEZONE,
  digestHasItems,
  type UserDigest,
} from "../dailyDigest";
import { getServerPublicAppOrigin } from "./publicAppOrigin";
import { getValidAccessToken } from "./outlookSync";
import { sendTransactionalEmail } from "./sendEmail";
import { taskRowConcernsUser } from "../taskConcernsUser";
import { mapTaskRow } from "../taskMappers";
import { TASK_SELECT_WITH_EVENT } from "../taskQueries";
import type { Task } from "../types";

type ProfileRow = {
  id: string;
  display_name: string | null;
  team_member_id: string | null;
  daily_digest_enabled: boolean | null;
  team_members:
    | { display_name: string | null }
    | { display_name: string | null }[]
    | null;
};

export type DailyDigestResult = {
  timezone: string;
  today: string;
  usersConsidered: number;
  emailsSent: number;
  emailsSkippedEmpty: number;
  emailsSkippedNoAddress: number;
  emailsFailed: number;
  errors: string[];
};

export type SingleDigestSendResult = {
  today: string;
  email: string;
  empty: boolean;
  sent: boolean;
  reason?: string;
  detail?: string;
};

async function listAuthUsersById(
  admin: SupabaseClient,
): Promise<Map<string, User>> {
  const byId = new Map<string, User>();
  let page = 1;
  const perPage = 200;

  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const users = data?.users ?? [];
    for (const u of users) byId.set(u.id, u);
    if (users.length < perPage) break;
    page += 1;
    if (page > 50) break;
  }

  return byId;
}

function memberName(row: ProfileRow): string | null {
  const tm = row.team_members;
  if (!tm) return null;
  if (Array.isArray(tm)) return tm[0]?.display_name ?? null;
  return tm.display_name ?? null;
}

async function loadOpenTasks(
  admin: SupabaseClient,
): Promise<{ row: Record<string, unknown>; task: Task }[]> {
  const { data: taskRows, error: tasksErr } = await admin
    .from("tasks")
    .select(TASK_SELECT_WITH_EVENT)
    .eq("is_archived", false)
    .is("parent_task_id", null)
    .neq("column_id", "Terminé")
    .limit(5000);

  if (tasksErr) throw tasksErr;

  return (taskRows ?? []).map((row) => ({
    row: row as Record<string, unknown>,
    task: mapTaskRow(row),
  }));
}

export function tasksForIdentity(
  allTasks: { row: Record<string, unknown>; task: Task }[],
  identity: { teamMemberName: string | null; displayName: string | null; email: string },
): Task[] {
  return allTasks
    .filter(({ row }) => taskRowConcernsUser(row, identity))
    .map(({ task }) => task);
}

/**
 * Construit le digest d’un utilisateur (même logique que le cron).
 */
export async function buildDigestForUser(
  admin: SupabaseClient,
  params: {
    userId: string;
    email: string;
    displayName?: string | null;
    teamMemberName?: string | null;
    now?: Date;
  },
): Promise<{ today: string; digest: UserDigest; displayName: string | null }> {
  const now = params.now ?? new Date();
  const today = civilDateInTimeZone(now, DAILY_DIGEST_TIMEZONE);

  let teamMemberName = params.teamMemberName ?? null;
  let displayName = params.displayName ?? null;

  if (teamMemberName == null || displayName == null) {
    const { data: profile } = await admin
      .from("profiles")
      .select("display_name, team_members(display_name)")
      .eq("id", params.userId)
      .maybeSingle();
    const row = profile as ProfileRow | null;
    if (row) {
      displayName = displayName ?? row.display_name;
      teamMemberName = teamMemberName ?? memberName(row);
    }
  }

  const allTasks = await loadOpenTasks(admin);
  const mine = tasksForIdentity(allTasks, {
    teamMemberName,
    displayName,
    email: params.email,
  });

  return {
    today,
    digest: buildUserDigest(mine, today),
    displayName: teamMemberName || displayName,
  };
}

/**
 * Envoie immédiatement le digest à l’utilisateur (mail test inclus).
 * `allowEmpty` : envoie même sans tâches (sections vides + message clair).
 */
export async function sendDigestToUser(
  admin: SupabaseClient,
  params: {
    userId: string;
    email: string;
    displayName?: string | null;
    teamMemberName?: string | null;
    now?: Date;
    allowEmpty?: boolean;
    subjectPrefix?: string;
    includeEmptySections?: boolean;
    appUrl?: string;
  },
): Promise<SingleDigestSendResult> {
  const built = await buildDigestForUser(admin, params);
  const empty = !digestHasItems(built.digest);

  if (empty && !params.allowEmpty) {
    return {
      today: built.today,
      email: params.email,
      empty: true,
      sent: false,
      reason: "empty",
    };
  }

  const appUrl = params.appUrl || getServerPublicAppOrigin() || undefined;
  const mail = buildDigestEmail({
    displayName: built.displayName,
    digest: built.digest,
    today: built.today,
    appUrl,
    includeEmptySections: params.includeEmptySections ?? params.allowEmpty,
    subjectPrefix: params.subjectPrefix,
  });

  const outlookAccessToken = await getValidAccessToken(params.userId).catch(() => null);

  const sent = await sendTransactionalEmail({
    to: params.email,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    outlookAccessToken,
  });

  if (sent.sent) {
    return { today: built.today, email: params.email, empty, sent: true };
  }

  return {
    today: built.today,
    email: params.email,
    empty,
    sent: false,
    reason: sent.reason,
    detail: sent.detail,
  };
}

/**
 * Digest matinal : une e-mail par utilisateur opt-in, tâches assignées (CSV multi-admins).
 * Scope produit Communication + Salons = tâches board existantes (salon_id / event_id inclus).
 *
 * Planifié 1×/jour (Hobby Vercel) à 07:00 UTC ≈ 08:00 Europe/Paris en hiver (CET),
 * ≈ 09:00 en été (CEST). Pas de gate horaire (sinon l’été ne partirait jamais).
 */
export async function runDailyDigest(
  admin: SupabaseClient,
  options?: {
    now?: Date;
    appUrl?: string;
  },
): Promise<DailyDigestResult> {
  const now = options?.now ?? new Date();
  const today = civilDateInTimeZone(now, DAILY_DIGEST_TIMEZONE);
  const errors: string[] = [];

  const result: DailyDigestResult = {
    timezone: DAILY_DIGEST_TIMEZONE,
    today,
    usersConsidered: 0,
    emailsSent: 0,
    emailsSkippedEmpty: 0,
    emailsSkippedNoAddress: 0,
    emailsFailed: 0,
    errors,
  };

  const { data: profileRows, error: profilesErr } = await admin
    .from("profiles")
    .select("id, display_name, team_member_id, daily_digest_enabled, team_members(display_name)")
    .eq("daily_digest_enabled", true);

  if (profilesErr) {
    errors.push(profilesErr.message);
    return result;
  }

  const profiles = (profileRows ?? []) as ProfileRow[];
  if (profiles.length === 0) return result;

  const authUsers = await listAuthUsersById(admin);
  const allTasks = await loadOpenTasks(admin);
  const appUrl = options?.appUrl || getServerPublicAppOrigin() || undefined;

  for (const profile of profiles) {
    result.usersConsidered += 1;
    const authUser = authUsers.get(profile.id);
    const email = authUser?.email?.trim() ?? "";
    if (!email) {
      result.emailsSkippedNoAddress += 1;
      continue;
    }

    const identity = {
      teamMemberName: memberName(profile),
      displayName: profile.display_name,
      email,
    };

    const mine = tasksForIdentity(allTasks, identity);
    const digest = buildUserDigest(mine, today);
    if (!digestHasItems(digest)) {
      result.emailsSkippedEmpty += 1;
      continue;
    }

    const mail = buildDigestEmail({
      displayName: identity.teamMemberName || identity.displayName,
      digest,
      today,
      appUrl,
    });

    try {
      const outlookAccessToken = await getValidAccessToken(profile.id).catch(() => null);
      const sent = await sendTransactionalEmail({
        to: email,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        outlookAccessToken,
      });
      if (sent.sent) {
        result.emailsSent += 1;
      } else {
        result.emailsFailed += 1;
        errors.push(`${email}: ${sent.reason}${sent.detail ? ` (${sent.detail})` : ""}`);
      }
    } catch (err) {
      result.emailsFailed += 1;
      const message = err instanceof Error ? err.message : "send failed";
      errors.push(`${email}: ${message}`);
    }
  }

  return result;
}
