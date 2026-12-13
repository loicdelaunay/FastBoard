import { docRoleAtLeast } from '../../shared/docs.ts';
import { TEST_ID, testTitle, type TestCommentDTO, type TestRole } from '../../shared/testing.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso, type Db } from '../db/database.ts';
import { badRequest, forbidden, notFound } from '../http/errors.ts';
import { getAuthUser } from '../services/access.ts';
import { mentionedUserIds, notifyTestMention } from '../services/notifications.ts';
import { reactionsOf } from '../services/reactionList.ts';
import { requireTestNode, testRole, type TestNodeRow } from './store.ts';

/**
 * Commentaires en fil sur une procédure : posés sur la procédure, un chapitre ou une étape, avec des réponses, et marqués
 * « résolus » une fois traités. Une personne mentionnée (`@[Nom](user:12)`) est notifiée si elle voit l'espace.
 */

interface CommentRow {
  id: number;
  node_id: number;
  target: string;
  parent_id: number | null;
  user_id: number | null;
  body: string;
  resolved_at: string | null;
  resolved_by: number | null;
  created_at: string;
  updated_at: string;
}

const toDTO = (row: CommentRow): TestCommentDTO => ({
  id: row.id,
  nodeId: row.node_id,
  target: row.target,
  parentId: row.parent_id,
  userId: row.user_id,
  body: row.body,
  resolvedAt: row.resolved_at,
  resolvedBy: row.resolved_by,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  reactions: [],
});

export function listTestComments(db: Db, nodeId: number): TestCommentDTO[] {
  const comments = db.all<CommentRow>('SELECT * FROM test_comments WHERE node_id = ? ORDER BY id', nodeId).map(toDTO);
  const reactions = reactionsOf(db, 'testComment', comments.map((comment) => comment.id));
  return comments.map((comment) => ({ ...comment, reactions: reactions.get(comment.id) ?? [] }));
}

function requireCommentRow(db: Db, commentId: number): CommentRow {
  const row = db.get<CommentRow>('SELECT * FROM test_comments WHERE id = ?', commentId);
  if (!row) throw notFound('Commentaire introuvable.');
  return row;
}

/** Procédure d'un commentaire : de quoi vérifier l'accès avant d'y toucher. */
export function testCommentNode(db: Db, commentId: number): TestNodeRow {
  return requireTestNode(db, requireCommentRow(db, commentId).node_id);
}

function publish(ctx: AppContext, node: TestNodeRow): void {
  ctx.testRooms.publishComments(node.space_id, node.id, listTestComments(ctx.db, node.id));
}

export function createTestComment(ctx: AppContext, actor: Actor, node: TestNodeRow, input: { body: string; target?: string; parentId?: number }): TestCommentDTO {
  const { db } = ctx;
  const parent = input.parentId === undefined ? null : requireCommentRow(db, input.parentId);
  if (parent && parent.node_id !== node.id) throw badRequest('Ce commentaire appartient à une autre procédure.');
  const target = parent ? parent.target : (input.target ?? '');
  if (target && target !== 'meta' && !TEST_ID.test(target)) throw badRequest('Cible du commentaire invalide.');
  // Une réponse suit le fil de son premier commentaire.
  const threadId = parent ? (parent.parent_id ?? parent.id) : null;
  const now = nowIso();
  const { lastInsertRowid } = db.run(
    'INSERT INTO test_comments (node_id, target, parent_id, user_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    node.id,
    target,
    threadId,
    actor.userId,
    input.body,
    now,
    now,
  );
  for (const userId of mentionedUserIds(input.body)) {
    if (userId === actor.userId) continue;
    const account = getAuthUser(db, userId);
    if (account?.isActive && testRole(db, account, node.space_id)) notifyTestMention(ctx, actor, userId, node.id, testTitle(node.path), input.body);
  }
  publish(ctx, node);
  return toDTO(requireCommentRow(db, lastInsertRowid));
}

export function resolveTestComment(ctx: AppContext, actor: Actor, commentId: number, resolved: boolean): TestCommentDTO {
  const { db } = ctx;
  const row = requireCommentRow(db, commentId);
  if (row.parent_id !== null) throw badRequest('Seul le premier commentaire d’un fil se résout.');
  db.run('UPDATE test_comments SET resolved_at = ?, resolved_by = ?, updated_at = ? WHERE id = ?', resolved ? nowIso() : null, resolved ? actor.userId : null, nowIso(), commentId);
  publish(ctx, requireTestNode(db, row.node_id));
  return toDTO(requireCommentRow(db, commentId));
}

/** Son auteur peut corriger son texte. */
export function editTestComment(ctx: AppContext, actor: Actor, commentId: number, body: string): TestCommentDTO {
  const { db } = ctx;
  const row = requireCommentRow(db, commentId);
  if (row.user_id !== actor.userId) throw forbidden('Seul son auteur peut modifier un commentaire.');
  db.run('UPDATE test_comments SET body = ?, updated_at = ? WHERE id = ?', body, nowIso(), commentId);
  publish(ctx, requireTestNode(db, row.node_id));
  return toDTO(requireCommentRow(db, commentId));
}

/** Son auteur ou un propriétaire de l'espace ; les réponses partent avec le premier commentaire. */
export function deleteTestComment(ctx: AppContext, actor: Actor, commentId: number, role: TestRole): void {
  const { db } = ctx;
  const row = requireCommentRow(db, commentId);
  if (row.user_id !== actor.userId && !docRoleAtLeast(role, 'owner')) throw forbidden();
  db.run('DELETE FROM test_comments WHERE id = ?', commentId);
  publish(ctx, requireTestNode(db, row.node_id));
}
