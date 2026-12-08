import { describe, expect, it } from "vitest";
import { applyBoardScopeToQuery, taskMatchesBoardScope } from "./taskBoardScope";

describe("taskMatchesBoardScope", () => {
  const scopedDefault = {
    isBoardScoped: true,
    activeBoardId: "board-default",
    includeLegacyNull: true,
  };
  const scopedOther = {
    isBoardScoped: true,
    activeBoardId: "board-other",
    includeLegacyNull: false,
  };

  it("laisse tout passer hors scope board", () => {
    expect(
      taskMatchesBoardScope(
        { boardId: "x" },
        { isBoardScoped: false, activeBoardId: null, includeLegacyNull: false },
      ),
    ).toBe(true);
  });

  it("inclut les tâches du board actif", () => {
    expect(taskMatchesBoardScope({ boardId: "board-default" }, scopedDefault)).toBe(true);
    expect(taskMatchesBoardScope({ boardId: "board-other" }, scopedOther)).toBe(true);
  });

  it("legacy sans board_id uniquement sur board défaut", () => {
    expect(taskMatchesBoardScope({ boardId: null }, scopedDefault)).toBe(true);
    expect(taskMatchesBoardScope({ boardId: undefined }, scopedDefault)).toBe(true);
    expect(taskMatchesBoardScope({ boardId: null }, scopedOther)).toBe(false);
  });

  it("exclut les autres boards", () => {
    expect(taskMatchesBoardScope({ boardId: "board-other" }, scopedDefault)).toBe(false);
    expect(taskMatchesBoardScope({ boardId: "board-default" }, scopedOther)).toBe(false);
  });
});

describe("applyBoardScopeToQuery", () => {
  function makeQuery() {
    const calls: { method: string; args: unknown[] }[] = [];
    const query = {
      eq(column: string, value: string) {
        calls.push({ method: "eq", args: [column, value] });
        return query;
      },
      or(filters: string) {
        calls.push({ method: "or", args: [filters] });
        return query;
      },
    };
    return { query, calls };
  }

  it("no-op hors scope", () => {
    const { query, calls } = makeQuery();
    applyBoardScopeToQuery(query, {
      isBoardScoped: false,
      activeBoardId: "b1",
      includeLegacyNull: true,
    });
    expect(calls).toEqual([]);
  });

  it("filtre eq board_id sur board non défaut", () => {
    const { query, calls } = makeQuery();
    applyBoardScopeToQuery(query, {
      isBoardScoped: true,
      activeBoardId: "b2",
      includeLegacyNull: false,
    });
    expect(calls).toEqual([{ method: "eq", args: ["board_id", "b2"] }]);
  });

  it("filtre or board_id + null sur board défaut", () => {
    const { query, calls } = makeQuery();
    applyBoardScopeToQuery(query, {
      isBoardScoped: true,
      activeBoardId: "b1",
      includeLegacyNull: true,
    });
    expect(calls).toEqual([
      { method: "or", args: ["board_id.eq.b1,board_id.is.null"] },
    ]);
  });
});
