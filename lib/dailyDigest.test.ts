import { describe, expect, it } from "vitest";
import {
  buildDigestEmail,
  buildUserDigest,
  civilDateInTimeZone,
  classifyDigestTask,
  daysBetweenCivil,
  digestHasItems,
  hourInTimeZone,
  isDailyDigestSendHour,
} from "./dailyDigest";
import type { Task } from "./types";

function task(partial: Partial<Task> & Pick<Task, "id" | "projectName" | "column">): Task {
  return {
    company: "IDENA",
    domain: "🌎 General",
    admins: ["Alice"],
    isClientRequest: false,
    clientName: "",
    requestDate: "",
    deadline: "",
    budget: "",
    description: "",
    priority: "Moyenne",
    projectedWork: [],
    elapsedMs: 0,
    isRunning: false,
    isArchived: false,
    estimatedHours: 0,
    estimatedDays: 0,
    ...partial,
  };
}

describe("civilDateInTimeZone / hourInTimeZone", () => {
  it("calcule la date et l’heure Paris autour d’un instant UTC connu", () => {
    // 2026-07-15 06:30 UTC = 08:30 CEST
    const summer = new Date("2026-07-15T06:30:00.000Z");
    expect(civilDateInTimeZone(summer)).toBe("2026-07-15");
    expect(hourInTimeZone(summer)).toBe(8);
    expect(isDailyDigestSendHour(summer)).toBe(true);

    // 2026-01-15 07:15 UTC = 08:15 CET
    const winter = new Date("2026-01-15T07:15:00.000Z");
    expect(civilDateInTimeZone(winter)).toBe("2026-01-15");
    expect(hourInTimeZone(winter)).toBe(8);
    expect(isDailyDigestSendHour(winter)).toBe(true);

    // Hors fenêtre
    expect(isDailyDigestSendHour(new Date("2026-01-15T06:59:00.000Z"))).toBe(false);
  });
});

describe("daysBetweenCivil", () => {
  it("compte les jours civils", () => {
    expect(daysBetweenCivil("2026-12-10", "2026-12-10")).toBe(0);
    expect(daysBetweenCivil("2026-12-10", "2026-12-17")).toBe(7);
    expect(daysBetweenCivil("2026-12-10", "2026-12-09")).toBe(-1);
  });
});

describe("classifyDigestTask", () => {
  const today = "2026-12-10";

  it("ignore terminé / archivé / sous-tâche", () => {
    expect(classifyDigestTask(task({ id: "1", projectName: "A", column: "Terminé" }), today)).toBeNull();
    expect(
      classifyDigestTask(task({ id: "2", projectName: "B", column: "À faire", isArchived: true }), today),
    ).toBeNull();
    expect(
      classifyDigestTask(
        task({ id: "3", projectName: "C", column: "À faire", parentTaskId: "parent" }),
        today,
      ),
    ).toBeNull();
  });

  it("priorise le retard, puis en cours, à venir, à faire", () => {
    expect(
      classifyDigestTask(
        task({ id: "1", projectName: "Late", column: "En cours", deadline: "2026-12-01" }),
        today,
      ),
    ).toBe("overdue");

    expect(
      classifyDigestTask(
        task({ id: "2", projectName: "WIP", column: "En cours", deadline: "2026-12-20" }),
        today,
      ),
    ).toBe("inProgress");

    expect(
      classifyDigestTask(
        task({ id: "3", projectName: "Soon", column: "À faire", deadline: "2026-12-14" }),
        today,
      ),
    ).toBe("upcoming");

    expect(
      classifyDigestTask(
        task({ id: "4", projectName: "Later", column: "À faire", deadline: "2026-12-30" }),
        today,
      ),
    ).toBe("todo");

    expect(
      classifyDigestTask(task({ id: "5", projectName: "No date", column: "À faire" }), today),
    ).toBe("todo");
  });
});

describe("buildUserDigest + email", () => {
  it("groupe, trie et conserve le titre salon tel quel", () => {
    const digest = buildUserDigest(
      [
        task({
          id: "1",
          projectName: "Bâche",
          column: "À faire",
          deadline: "2026-12-12",
          salonName: "SPACE 2026",
        }),
        task({
          id: "2",
          projectName: "Retard",
          column: "À faire",
          deadline: "2026-12-01",
          salonName: "ildex",
        }),
      ],
      "2026-12-10",
    );

    expect(digest.overdue).toHaveLength(1);
    expect(digest.overdue[0]?.salonTitle).toBe("ildex");
    expect(digest.upcoming[0]?.salonTitle).toBe("SPACE 2026");
    expect(digestHasItems(digest)).toBe(true);

    const mail = buildDigestEmail({
      displayName: "JB",
      digest,
      today: "2026-12-10",
      appUrl: "https://example.com",
    });
    expect(mail.subject).toContain("Tuesday");
    expect(mail.text).toContain("En retard");
    expect(mail.text).toContain("ildex");
    expect(mail.text).toContain("SPACE 2026");
    expect(mail.html).toContain("SPACE 2026");
  });

  it("mail vide : message clair + sections à 0", () => {
    const digest = buildUserDigest([], "2026-12-10");
    const mail = buildDigestEmail({
      displayName: "JB",
      digest,
      today: "2026-12-10",
      includeEmptySections: true,
      subjectPrefix: "[Test] ",
    });
    expect(mail.subject.startsWith("[Test] ")).toBe(true);
    expect(mail.text).toContain("Rien à signaler");
    expect(mail.text).toContain("En retard (0)");
    expect(mail.html).toContain("Rien à signaler");
  });
});
