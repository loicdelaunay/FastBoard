import type { ReactionDTO, ReactionTarget } from '../../shared/reactions.ts';
import type { Db } from '../db/database.ts';

/**
 * Lecture des réactions, sans contrôle d'accès : les services qui rendent un élément (commentaires d'un ticket ou d'une
 * note) y joignent ses réactions. Les droits se vérifient dans `reactions.ts`.
 */

/** Réactions de plusieurs éléments d'un même genre, regroupées par emoji dans l'ordre de leur première apparition. */
export function reactionsOf(db: Db, kind: ReactionTarget, ids: readonly number[]): Map<number, ReactionDTO[]> {
  const result = new Map<number, ReactionDTO[]>();
  if (!ids.length) return result;
  const rows = db.all<{ target_id: number; emoji: string; user_id: number }>(
    `SELECT target_id, emoji, user_id FROM reactions WHERE target_kind = ? AND target_id IN (${ids.map(Number).join(',')}) ORDER BY created_at, rowid`,
    kind,
  );
  const grouped = new Map<number, Map<string, number[]>>();
  for (const row of rows) {
    const byEmoji = grouped.get(row.target_id) ?? new Map<string, number[]>();
    byEmoji.set(row.emoji, [...(byEmoji.get(row.emoji) ?? []), row.user_id]);
    grouped.set(row.target_id, byEmoji);
  }
  for (const [id, byEmoji] of grouped) result.set(id, [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds })));
  return result;
}

/** Réactions d'un élément. */
export function listReactions(db: Db, kind: ReactionTarget, id: number): ReactionDTO[] {
  return reactionsOf(db, kind, [id]).get(id) ?? [];
}
