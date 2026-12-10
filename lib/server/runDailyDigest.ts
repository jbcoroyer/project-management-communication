import type { SupabaseClient, User } from "@supabase/supabase-js";
import {
  buildDigestEmail,
  buildUserDigest,
  civilDateInTimeZone,
  DAILY_DIGEST_TIMEZONE,
  digestHasItems,
  isDailyDigestSendHour,
} from "../dailyDigest";
import { getServerPublicAppOrigin } from "./publicAppOrigin";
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
  skippedHour: boolean;
  usersConsidered: number;
  emailsSent: number;
  emailsSkippedEmpty: number;
  emailsSkippedNoAddress: number;
  emailsFailed: number;
  errors: string[];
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

/**
 * Digest matinal : une e-mail par utilisateur opt-in, tâches assignées (CSV multi-admins).
 * Scope produit Communication + Salons = tâches board existantes (salon_id / event_id inclus).
 */
export async function runDailyDigest(
  admin: SupabaseClient,
  options?: {
    now?: Date;
    /** Ignore le gate 08:00 Paris (tests manuels / force=1). */
    force?: boolean;
    appUrl?: string;
  },
): Promise<DailyDigestResult> {
  const now = options?.now ?? new Date();
  const today = civilDateInTimeZone(now, DAILY_DIGEST_TIMEZONE);
  const errors: string[] = [];

  const result: DailyDigestResult = {
    timezone: DAILY_DIGEST_TIMEZONE,
    today,
    skippedHour: false,
    usersConsidered: 0,
    emailsSent: 0,
    emailsSkippedEmpty: 0,
    emailsSkippedNoAddress: 0,
    emailsFailed: 0,
    errors,
  };

  if (!options?.force && !isDailyDigestSendHour(now)) {
    result.skippedHour = true;
    return result;
  }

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

  const { data: taskRows, error: tasksErr } = await admin
    .from("tasks")
    .select(TASK_SELECT_WITH_EVENT)
    .eq("is_archived", false)
    .is("parent_task_id", null)
    .neq("column_id", "Terminé")
    .limit(5000);

  if (tasksErr) {
    errors.push(tasksErr.message);
    return result;
  }

  const allTasks: { row: Record<string, unknown>; task: Task }[] = (taskRows ?? []).map(
    (row) => ({
      row: row as Record<string, unknown>,
      task: mapTaskRow(row),
    }),
  );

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

    const mine = allTasks
      .filter(({ row }) => taskRowConcernsUser(row, identity))
      .map(({ task }) => task);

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
      const sent = await sendTransactionalEmail({
        to: email,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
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
