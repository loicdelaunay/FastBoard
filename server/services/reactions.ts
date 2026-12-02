import { isReactionEmoji, REACTION_LIMITS, type ReactionDTO, type ReactionTarget } from '../../shared/reactions.ts';
import { requireBoard } from '../boards/store.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso, type Db } from '../db/database.ts';
import { requireNode, requireSpace } from '../docs/store.ts';
import { badRequest, HttpError, notFound } from '../http/errors.ts';
import { requireProject, type AuthUser } from './access.ts';
import { requireTicket } from './tickets.ts';

/**
 * Réactions emoji d'un ticket, d'une note ou d'un tableau blanc. Les lire demande de voir l'élément ; réagir, de pouvoir
 * commenter un ticket (projet non archivé), ou de pouvoir lire la note ou le tableau. Chaque changement est diffusé à
 * qui regarde le projet ou l'espace.
 */

/** Réactions d'un élément, regroupées par emoji, dans l'ordre de leur première apparition. */
export function listReactions(db: Db, kind: ReactionTarget, id: number): ReactionDTO[] {
  const rows = db.all<{ emoji: string; user_id: number }>('SELECT emoji, user_id FROM reactions WHERE target_kind = ? AND target_id = ? ORDER BY created_at, rowid', kind, id);
  const byEmoji = new Map<string, number[]>();
  for (const row of rows) byEmoji.set(row.emoji, [...(byEmoji.get(row.emoji) ?? []), row.user_id]);
  return [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds }));
}

/** Vérifie l'accès à l'élément (lecture, ou réaction) et dit où diffuser un changement. */
function access(ctx: AppContext, user: AuthUser, kind: ReactionTarget, id: number, actor: Actor | null): () => void {
  const write = actor !== null;
  if (kind === 'ticket') {
    const ticket = requireTicket(ctx.db, id);
    const project = requireProject(ctx, user, ticket.project_id, write ? 'comment.create' : undefined);
    if (write && project.project.archived === 1) throw new HttpError(409, 'Ce projet est archivé : il est en lecture seule.', 'conflict');
    return () => ctx.hub.publish(ticket.project_id, [{ type: 'reactions.changed', ticketId: id, reactions: listReactions(ctx.db, 'ticket', id) }], actor ?? { userId: user.id, origin: null });
  }
  if (kind === 'doc') {
    const node = requireNode(ctx.db, id);
    requireSpace(ctx, user, node.space_id, 'reader');
    if (node.deleted_at || (node.kind !== 'markdown' && node.kind !== 'template')) throw notFound('Fichier introuvable.');
    return () => ctx.docRooms.publishReactions(node.space_id, id, listReactions(ctx.db, 'doc', id));
  }
  const { node } = requireBoard(ctx, user, id, 'reader');
  return () => ctx.boardRooms.publishReactions(node.space_id, id, listReactions(ctx.db, 'board', id));
}

export function readReactions(ctx: AppContext, user: AuthUser, kind: ReactionTarget, id: number): ReactionDTO[] {
  access(ctx, user, kind, id, null);
  return listReactions(ctx.db, kind, id);
}

/** Ajoute la réaction de la personne, ou la retire si elle l'avait déjà donnée. */
export function toggleReaction(ctx: AppContext, actor: Actor, user: AuthUser, kind: ReactionTarget, id: number, emoji: string): ReactionDTO[] {
  if (!isReactionEmoji(emoji)) throw badRequest('Une réaction est un emoji.');
  const publish = access(ctx, user, kind, id, actor);
  const { db } = ctx;
  const mine = db.get('SELECT 1 AS found FROM reactions WHERE target_kind = ? AND target_id = ? AND user_id = ? AND emoji = ?', kind, id, user.id, emoji);
  if (mine) db.run('DELETE FROM reactions WHERE target_kind = ? AND target_id = ? AND user_id = ? AND emoji = ?', kind, id, user.id, emoji);
  else {
    const distinct = db.get<{ count: number }>('SELECT COUNT(DISTINCT emoji) AS count FROM reactions WHERE target_kind = ? AND target_id = ?', kind, id)?.count ?? 0;
    const known = db.get('SELECT 1 AS found FROM reactions WHERE target_kind = ? AND target_id = ? AND emoji = ?', kind, id, emoji);
    if (!known && distinct >= REACTION_LIMITS.perTarget) throw new HttpError(409, `Pas plus de ${REACTION_LIMITS.perTarget} réactions différentes par élément.`, 'conflict');
    db.run('INSERT INTO reactions (target_kind, target_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)', kind, id, user.id, emoji, nowIso());
  }
  publish();
  return listReactions(db, kind, id);
}
