/**
 * Scoping tâches par board actif (filtre serveur + cohérence realtime / UI).
 * Legacy sans board_id : visible uniquement sur le board par défaut.
 */

export type BoardScopeOpts = {
  isBoardScoped: boolean;
  activeBoardId: string | null;
  /** true si le board actif est le board défaut (legacy null inclus). */
  includeLegacyNull: boolean;
};

export function taskMatchesBoardScope(
  task: { boardId?: string | null },
  opts: BoardScopeOpts,
): boolean {
  if (!opts.isBoardScoped || !opts.activeBoardId) return true;
  if (task.boardId === opts.activeBoardId) return true;
  if (!task.boardId) return opts.includeLegacyNull;
  return false;
}

type FilterableQuery = {
  eq: (column: string, value: string) => FilterableQuery;
  or: (filters: string) => FilterableQuery;
};

/** Applique le filtre board_id côté requête Supabase quand un board est actif. */
export function applyBoardScopeToQuery<T extends FilterableQuery>(
  query: T,
  opts: BoardScopeOpts,
): T {
  if (!opts.isBoardScoped || !opts.activeBoardId) return query;
  if (opts.includeLegacyNull) {
    return query.or(
      `board_id.eq.${opts.activeBoardId},board_id.is.null`,
    ) as T;
  }
  return query.eq("board_id", opts.activeBoardId) as T;
}
