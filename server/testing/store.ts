import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { extractDocLinks } from '../../shared/docLinks.ts';
import { docRoleAtLeast, normalizeDocPath } from '../../shared/docs.ts';
import { hasPermission } from '../../shared/permissions.ts';
import {
  applyOps,
  parseProcedure,
  procedureCounts,
  procedureTexts,
  sanitizeProcedure,
  TEST_LIMITS,
  TEST_VERSION_LIMITS,
  testTitle,
  type TestMemberDTO,
  type TestNodeDTO,
  type TestNodeKind,
  type TestOp,
  type TestPriority,
  type TestProcedure,
  type TestProcedureStatus,
  type TestRole,
  type TestRunStatus,
  type TestSearchHitDTO,
  type TestSpaceDTO,
  type TestVersionDTO,
  type TestVersionKind,
} from '../../shared/testing.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso, type Db } from '../db/database.ts';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../http/errors.ts';
import { readSetting, writeSetting } from '../services/appSettings.ts';
import { getAuthUser, type AuthUser } from '../services/access.ts';
import { collectFrozen, dropSnapshots } from '../services/frozenFiles.ts';
import { roleOfRank, ROLE_RANK_SQL } from '../services/spaceRoles.ts';
import { foldText } from '../services/tickets.ts';
import { removeTestSpaceAssets } from './assets.ts';

/**
 * Module Tests : espaces (droits), arbre de dossiers, de procédures et de modèles, contenu de chaque procédure (JSON),
 * modifié par petites opérations et gardé dans un historique. Tout est en base, sauf les images (`uploads/test-assets`).
 */

interface SpaceRow {
  id: number;
  name: string;
  description: string;
  allow_latest: number;
  failure_tickets: number;
  created_at: string;
  updated_at: string;
}

export interface TestNodeRow {
  id: number;
  space_id: number;
  path: string;
  kind: TestNodeKind;
  revision: number;
  status: TestProcedureStatus;
  priority: TestPriority;
  chapter_count: number;
  item_count: number;
  created_by: number | null;
  updated_by: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  last_run: string | null;
}

/** Le dernier passage de chaque procédure : « id|état|date ». */
const LAST_RUN_SQL = "(SELECT r.id || '|' || r.status || '|' || r.updated_at FROM test_runs r WHERE r.node_id = test_nodes.id AND r.status != 'todo' ORDER BY r.updated_at DESC, r.id DESC LIMIT 1)";
const NODE_COLUMNS = `id, space_id, path, kind, revision, status, priority, chapter_count, item_count, created_by, updated_by, created_at, updated_at, deleted_at, ${LAST_RUN_SQL} AS last_run`;

function lastRunOf(raw: string | null): TestNodeDTO['lastRun'] {
  if (!raw) return null;
  const [id, status, at] = raw.split('|');
  return { id: Number(id), status: status as TestRunStatus, at: at ?? '' };
}

export const testNodeDTO = (row: TestNodeRow): TestNodeDTO => ({
  id: row.id,
  spaceId: row.space_id,
  path: row.path,
  kind: row.kind,
  status: row.status,
  priority: row.priority,
  chapterCount: row.chapter_count,
  itemCount: row.item_count,
  lastRun: lastRunOf(row.last_run),
  updatedAt: row.updated_at,
  updatedBy: row.updated_by,
  deletedAt: row.deleted_at,
});

// --- Module ----------------------------------------------------------------------------------------------------------

/** Activé d'office ; l'administrateur peut le couper (les données restent en base). */
export function testsEnabled(db: Db): boolean {
  return readSetting<{ enabled?: boolean }>(db, 'tests')?.enabled !== false;
}

export function setTestsEnabled(db: Db, enabled: boolean): void {
  writeSetting(db, 'tests', { enabled });
}

export function requireTestsEnabled(db: Db): void {
  if (!testsEnabled(db)) throw new HttpError(409, "Le module Tests n'est pas activé sur ce site.", 'tests_disabled');
}

// --- Droits ----------------------------------------------------------------------------------------------------------

/** Rôle de la personne dans un espace : le plus large, direct ou par un groupe ; `tests.manage` donne la main sur tous. */
export function testRole(db: Db, user: AuthUser, spaceId: number): TestRole | null {
  if (!db.get('SELECT 1 FROM test_spaces WHERE id = ?', spaceId)) return null;
  if (hasPermission(user.permissions, 'tests.manage')) return 'owner';
  return roleOfRank(db.get<{ rank: number | null }>(`SELECT ${ROLE_RANK_SQL} AS rank FROM test_access WHERE space_id = ? AND user_id = ?`, spaceId, user.id)?.rank);
}

/** Accès à un espace : introuvable pour qui n'en est pas membre, interdit en dessous du rôle demandé. */
export function requireTestSpace(ctx: AppContext, user: AuthUser, spaceId: number, minimum: TestRole = 'reader'): TestRole {
  requireTestsEnabled(ctx.db);
  const role = testRole(ctx.db, user, spaceId);
  if (!role) throw notFound('Espace de tests introuvable.');
  if (!docRoleAtLeast(role, minimum)) throw forbidden();
  return role;
}

export function requireTestNode(db: Db, nodeId: number): TestNodeRow {
  const row = db.get<TestNodeRow>(`SELECT ${NODE_COLUMNS} FROM test_nodes WHERE id = ?`, nodeId);
  if (!row) throw notFound('Procédure introuvable.');
  return row;
}

/** Procédure ou modèle (pas un dossier) hors de la corbeille, avec le rôle de la personne dans son espace. */
export function requireProcedure(ctx: AppContext, user: AuthUser, nodeId: number, minimum: TestRole = 'reader'): { node: TestNodeRow; role: TestRole } {
  const node = requireTestNode(ctx.db, nodeId);
  const role = requireTestSpace(ctx, user, node.space_id, minimum);
  if (node.kind === 'folder' || node.deleted_at) throw notFound('Procédure introuvable.');
  return { node, role };
}

// --- Espaces ---------------------------------------------------------------------------------------------------------

export function listTestSpaces(ctx: AppContext, user: AuthUser): TestSpaceDTO[] {
  const seesAll = hasPermission(user.permissions, 'tests.manage');
  const rows = ctx.db
    .all<SpaceRow & { my_rank: number | null; procedures: number; campaigns: number; members: number }>(
      `SELECT s.*,
              (SELECT ${ROLE_RANK_SQL} FROM test_access a WHERE a.space_id = s.id AND a.user_id = ?) AS my_rank,
              (SELECT COUNT(*) FROM test_nodes n WHERE n.space_id = s.id AND n.deleted_at IS NULL AND n.kind = 'procedure') AS procedures,
              (SELECT COUNT(*) FROM test_campaigns c WHERE c.space_id = s.id) AS campaigns,
              (SELECT COUNT(DISTINCT x.user_id) FROM test_access x WHERE x.space_id = s.id) AS members
         FROM test_spaces s
        ORDER BY s.updated_at DESC`,
      user.id,
    )
    .map((row) => ({ ...row, my_role: roleOfRank(row.my_rank) }))
    .filter((row) => seesAll || row.my_role !== null);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    role: seesAll ? 'owner' : row.my_role!,
    adminAccess: seesAll && row.my_role !== 'owner',
    procedureCount: row.procedures,
    campaignCount: row.campaigns,
    memberCount: row.members,
    allowLatest: row.allow_latest === 1,
    failureTickets: row.failure_tickets === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function getTestSpace(ctx: AppContext, user: AuthUser, spaceId: number): TestSpaceDTO {
  const space = listTestSpaces(ctx, user).find((entry) => entry.id === spaceId);
  if (!space) throw notFound('Espace de tests introuvable.');
  return space;
}

export function createTestSpace(ctx: AppContext, user: AuthUser, input: { name: string; description: string }): TestSpaceDTO {
  const now = nowIso();
  let spaceId = 0;
  ctx.db.transaction(() => {
    spaceId = ctx.db.run('INSERT INTO test_spaces (name, description, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', input.name, input.description, user.id, now, now).lastInsertRowid;
    ctx.db.run("INSERT INTO test_members (space_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)", spaceId, user.id, now);
  });
  ctx.logger.info('tests', `Espace de tests créé : ${input.name}`, { spaceId }, user.id);
  return getTestSpace(ctx, user, spaceId);
}

export function updateTestSpace(ctx: AppContext, user: AuthUser, spaceId: number, patch: { name?: string; description?: string; allowLatest?: boolean; failureTickets?: boolean }): TestSpaceDTO {
  const row = ctx.db.get<SpaceRow>('SELECT * FROM test_spaces WHERE id = ?', spaceId)!;
  ctx.db.run(
    'UPDATE test_spaces SET name = ?, description = ?, allow_latest = ?, failure_tickets = ?, updated_at = ? WHERE id = ?',
    patch.name ?? row.name,
    patch.description ?? row.description,
    patch.allowLatest === undefined ? row.allow_latest : patch.allowLatest ? 1 : 0,
    patch.failureTickets === undefined ? row.failure_tickets : patch.failureTickets ? 1 : 0,
    nowIso(),
    spaceId,
  );
  ctx.testRooms.refreshSpace(spaceId);
  return getTestSpace(ctx, user, spaceId);
}

export function deleteTestSpace(ctx: AppContext, user: AuthUser, spaceId: number): void {
  ctx.testRooms.closeSpace(spaceId);
  removeTestSpaceAssets(ctx, spaceId);
  ctx.db.run('DELETE FROM test_spaces WHERE id = ?', spaceId);
  dropSnapshots(ctx, 'tests', spaceId);
  ctx.db.run("DELETE FROM space_favorites WHERE kind = 'tests' AND space_id = ?", spaceId);
  ctx.logger.info('tests', 'Espace de tests supprimé', { spaceId }, user.id);
}

export function touchTestSpace(db: Db, spaceId: number): void {
  db.run('UPDATE test_spaces SET updated_at = ? WHERE id = ?', nowIso(), spaceId);
}

// --- Membres ---------------------------------------------------------------------------------------------------------

export function listTestMembers(db: Db, spaceId: number): TestMemberDTO[] {
  return db.all<{ user_id: number; role: TestRole }>('SELECT user_id, role FROM test_members WHERE space_id = ? ORDER BY created_at', spaceId).map((row) => ({ userId: row.user_id, role: row.role }));
}

function guardLastOwner(db: Db, spaceId: number, userId: number): void {
  const owners = db.all<{ user_id: number }>("SELECT user_id FROM test_members WHERE space_id = ? AND role = 'owner'", spaceId);
  if (owners.length === 1 && owners[0]!.user_id === userId) throw conflict('Un espace doit garder au moins un propriétaire.');
}

export function setTestMember(ctx: AppContext, spaceId: number, userId: number, role: TestRole): TestMemberDTO[] {
  const account = getAuthUser(ctx.db, userId);
  if (!account?.isActive) throw badRequest('Utilisateur introuvable ou désactivé.');
  if (role !== 'owner') guardLastOwner(ctx.db, spaceId, userId);
  ctx.db.run(
    'INSERT INTO test_members (space_id, user_id, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (space_id, user_id) DO UPDATE SET role = excluded.role',
    spaceId,
    userId,
    role,
    nowIso(),
  );
  ctx.testRooms.refreshAccess(spaceId, userId);
  return listTestMembers(ctx.db, spaceId);
}

export function removeTestMember(ctx: AppContext, spaceId: number, userId: number): TestMemberDTO[] {
  guardLastOwner(ctx.db, spaceId, userId);
  ctx.db.run('DELETE FROM test_members WHERE space_id = ? AND user_id = ?', spaceId, userId);
  ctx.testRooms.refreshAccess(spaceId, userId);
  return listTestMembers(ctx.db, spaceId);
}

// --- Arbre -----------------------------------------------------------------------------------------------------------

export function listTestNodes(db: Db, spaceId: number): TestNodeDTO[] {
  return db.all<TestNodeRow>(`SELECT ${NODE_COLUMNS} FROM test_nodes WHERE space_id = ? AND deleted_at IS NULL ORDER BY path COLLATE NOCASE`, spaceId).map(testNodeDTO);
}

export function listTestTrash(db: Db, spaceId: number): TestNodeDTO[] {
  return db.all<TestNodeRow>(`SELECT ${NODE_COLUMNS} FROM test_nodes WHERE space_id = ? AND deleted_at IS NOT NULL AND kind IN ('procedure', 'template') ORDER BY deleted_at DESC`, spaceId).map(testNodeDTO);
}

/** Nœud actif à ce chemin ; les modèles ont leurs noms à eux, à part de ceux des procédures et dossiers. */
const activeNode = (db: Db, spaceId: number, path: string, template = false): TestNodeRow | undefined =>
  db.get<TestNodeRow>(`SELECT ${NODE_COLUMNS} FROM test_nodes WHERE space_id = ? AND path = ? COLLATE NOCASE AND deleted_at IS NULL AND (kind = 'template') = ?`, spaceId, path, template ? 1 : 0);

function cleanPath(raw: string): string {
  const path = normalizeDocPath(raw);
  if (!path || path.length > TEST_LIMITS.pathMax || path.split('/').length > TEST_LIMITS.depthMax || path.split('/').some((segment) => segment.length > TEST_LIMITS.nameMax)) {
    throw badRequest('Nom invalide : évitez les caractères spéciaux et les noms commençant par un point.');
  }
  return path;
}

/** Premier chemin libre : « Nom », « Nom (2) »… */
export function freeTestPath(db: Db, spaceId: number, path: string, template = false, reserved?: ReadonlySet<string>): string {
  const taken = (candidate: string): boolean => activeNode(db, spaceId, candidate, template) !== undefined || reserved?.has(candidate.toLowerCase()) === true;
  if (!taken(path)) return path;
  for (let index = 2; ; index += 1) {
    const candidate = `${path} (${index})`;
    if (!taken(candidate)) return candidate;
  }
}

function templatePath(raw: string): string {
  const path = cleanPath(raw);
  if (path.includes('/')) throw badRequest('Un modèle se nomme sans dossier.');
  return path;
}

function insertNode(db: Db, spaceId: number, path: string, kind: TestNodeKind, userId: number | null): number {
  const count = db.get<{ count: number }>('SELECT COUNT(*) AS count FROM test_nodes WHERE space_id = ? AND deleted_at IS NULL', spaceId)?.count ?? 0;
  if (count >= TEST_LIMITS.nodesPerSpace) throw conflict(`Un espace ne peut pas contenir plus de ${TEST_LIMITS.nodesPerSpace} procédures et dossiers.`);
  const now = nowIso();
  return db.run('INSERT INTO test_nodes (space_id, path, kind, created_by, updated_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', spaceId, path, kind, userId, userId, now, now).lastInsertRowid;
}

/** Crée les dossiers manquants au-dessus d'un chemin. */
function ensureFolders(db: Db, spaceId: number, path: string, userId: number | null): void {
  const segments = path.split('/').slice(0, -1);
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const folder = segments.slice(0, depth).join('/');
    const existing = activeNode(db, spaceId, folder);
    if (existing && existing.kind !== 'folder') throw conflict('Une procédure porte déjà le nom de ce dossier.');
    if (!existing) insertNode(db, spaceId, folder, 'folder', userId);
  }
}

export function createTestNode(ctx: AppContext, actor: Actor, spaceId: number, input: { path: string; kind: TestNodeKind; procedure?: unknown }): TestNodeDTO {
  const template = input.kind === 'template';
  const path = template ? templatePath(input.path) : cleanPath(input.path);
  if (activeNode(ctx.db, spaceId, path, template)) throw conflict(template ? 'Un modèle porte déjà ce nom.' : 'Un élément porte déjà ce nom.');
  let nodeId = 0;
  ctx.db.transaction(() => {
    if (!template) ensureFolders(ctx.db, spaceId, path, actor.userId);
    nodeId = insertNode(ctx.db, spaceId, path, input.kind, actor.userId);
    if (input.kind !== 'folder') storeProcedure(ctx.db, nodeId, sanitizeProcedure(input.procedure ?? {}), actor.userId, 'edit', input.procedure !== undefined);
    touchTestSpace(ctx.db, spaceId);
  });
  ctx.testRooms.publishTree(spaceId);
  return testNodeDTO(requireTestNode(ctx.db, nodeId));
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Renomme ou déplace une procédure ou un dossier (avec tout son contenu). */
export function moveTestNode(ctx: AppContext, actor: Actor, nodeId: number, rawPath: string): TestNodeDTO {
  const node = requireTestNode(ctx.db, nodeId);
  if (node.deleted_at) throw conflict('Cette procédure est dans la corbeille.');
  const template = node.kind === 'template';
  const path = template ? templatePath(rawPath) : cleanPath(rawPath);
  if (path === node.path) return testNodeDTO(node);
  if (node.kind === 'folder' && path.toLowerCase().startsWith(`${node.path.toLowerCase()}/`)) throw badRequest('Un dossier ne peut pas aller dans lui-même.');
  const other = activeNode(ctx.db, node.space_id, path, template);
  if (other && other.id !== node.id) throw conflict(template ? 'Un modèle porte déjà ce nom.' : 'Un élément porte déjà ce nom.');
  ctx.db.transaction(() => {
    if (!template) ensureFolders(ctx.db, node.space_id, path, actor.userId);
    const now = nowIso();
    if (node.kind === 'folder') {
      const children = ctx.db.all<{ id: number; path: string }>(`SELECT id, path FROM test_nodes WHERE space_id = ? AND deleted_at IS NULL AND kind != 'template' AND path LIKE ? ESCAPE '\\'`, node.space_id, `${escapeLike(node.path)}/%`);
      for (const child of children) ctx.db.run('UPDATE test_nodes SET path = ? WHERE id = ?', `${path}${child.path.slice(node.path.length)}`, child.id);
    }
    ctx.db.run('UPDATE test_nodes SET path = ?, updated_at = ?, updated_by = ? WHERE id = ?', path, now, actor.userId, node.id);
    touchTestSpace(ctx.db, node.space_id);
  });
  ctx.testRooms.publishTree(node.space_id);
  return testNodeDTO(requireTestNode(ctx.db, nodeId));
}

/** Met à la corbeille une procédure, ou un dossier et tout ce qu'il contient. */
export function deleteTestNode(ctx: AppContext, actor: Actor, nodeId: number): void {
  const node = requireTestNode(ctx.db, nodeId);
  if (node.deleted_at) return;
  const now = nowIso();
  const ids = [node.id];
  if (node.kind === 'folder') {
    ids.push(...ctx.db.all<{ id: number }>(`SELECT id FROM test_nodes WHERE space_id = ? AND deleted_at IS NULL AND kind != 'template' AND path LIKE ? ESCAPE '\\'`, node.space_id, `${escapeLike(node.path)}/%`).map((row) => row.id));
  }
  ctx.db.transaction(() => {
    for (const id of ids) ctx.db.run('UPDATE test_nodes SET deleted_at = ?, updated_by = ? WHERE id = ?', now, actor.userId, id);
    touchTestSpace(ctx.db, node.space_id);
  });
  ctx.testRooms.publishTree(node.space_id);
}

/** Sort une procédure de la corbeille (sous un autre nom si le sien a été repris). */
export function restoreTestNode(ctx: AppContext, actor: Actor, nodeId: number): TestNodeDTO {
  const node = requireTestNode(ctx.db, nodeId);
  if (!node.deleted_at) return testNodeDTO(node);
  ctx.db.transaction(() => {
    const template = node.kind === 'template';
    const path = freeTestPath(ctx.db, node.space_id, node.path, template);
    if (!template) ensureFolders(ctx.db, node.space_id, path, actor.userId);
    ctx.db.run('UPDATE test_nodes SET path = ?, deleted_at = NULL, updated_at = ?, updated_by = ? WHERE id = ?', path, nowIso(), actor.userId, node.id);
    touchTestSpace(ctx.db, node.space_id);
  });
  ctx.testRooms.publishTree(node.space_id);
  return testNodeDTO(requireTestNode(ctx.db, nodeId));
}

/** Copie d'une procédure à côté d'elle (ou procédure tirée d'un modèle, `kind`). */
export function duplicateProcedure(ctx: AppContext, actor: Actor, node: TestNodeRow, options: { path?: string; kind?: TestNodeKind } = {}): TestNodeDTO {
  const kind = options.kind ?? (node.kind === 'template' ? 'template' : 'procedure');
  const wanted = options.path ? cleanPath(options.path) : `${node.path} (copie)`;
  const path = freeTestPath(ctx.db, node.space_id, kind === 'template' ? testTitle(wanted) : wanted, kind === 'template');
  return createTestNode(ctx, actor, node.space_id, { path, kind, procedure: readProcedure(ctx.db, node.id) });
}

// --- Contenu ---------------------------------------------------------------------------------------------------------

export function readProcedure(db: Db, nodeId: number): TestProcedure {
  return parseProcedure(db.get<{ content: string }>('SELECT content FROM test_nodes WHERE id = ?', nodeId)?.content);
}

/** Ce que cite une procédure : notes, tickets, tableaux, autres procédures (mentions), et les exigences couvertes. */
export interface TestLinks {
  docs: number[];
  tickets: number[];
  boards: number[];
  tests: number[];
  requirements: number[];
  /** Notes couvertes (exigences de documents). */
  docRequirements: number[];
}

export function procedureLinks(doc: TestProcedure): TestLinks {
  const all = procedureTexts(doc).join('\n');
  const found = extractDocLinks(all);
  const tests = [...new Set([...all.matchAll(/@\[[^\]\n]{1,80}\]\(test:(\d+)(?:#[A-Za-z0-9:,_-]{1,400})?\)/g)].map((match) => Number(match[1])))];
  return { docs: found.docs, tickets: found.tickets, boards: found.boards ?? [], tests, requirements: doc.requirements, docRequirements: [...new Set(doc.docRequirements.map((entry) => entry.nodeId))] };
}

export function readTestLinks(db: Db, nodeId: number): TestLinks {
  const raw = db.get<{ links: string }>('SELECT links FROM test_nodes WHERE id = ?', nodeId)?.links;
  try {
    const parsed = JSON.parse(raw ?? '{}') as Partial<TestLinks>;
    return { docs: parsed.docs ?? [], tickets: parsed.tickets ?? [], boards: parsed.boards ?? [], tests: parsed.tests ?? [], requirements: parsed.requirements ?? [], docRequirements: parsed.docRequirements ?? [] };
  } catch {
    return { docs: [], tickets: [], boards: [], tests: [], requirements: [], docRequirements: [] };
  }
}

const docHash = (json: string): string => createHash('sha1').update(json).digest('hex');

/**
 * Enregistre le contenu d'une procédure : JSON, colonnes tirées de lui (statut, comptes, texte cherchable, liens), et
 * une version dans l'historique. La révision avance de 1 ; `history` faux : pas de version (procédure vide à la création).
 */
export function storeProcedure(db: Db, nodeId: number, doc: TestProcedure, userId: number | null, kind: TestVersionKind = 'edit', history = true): number {
  const json = JSON.stringify(doc);
  if (Buffer.byteLength(json) > TEST_LIMITS.docBytes) throw badRequest('Procédure trop volumineuse.');
  const row = db.get<{ space_id: number; path: string; revision: number }>('SELECT space_id, path, revision FROM test_nodes WHERE id = ?', nodeId);
  if (!row) throw notFound('Procédure introuvable.');
  const counts = procedureCounts(doc);
  const revision = row.revision + 1;
  db.run(
    'UPDATE test_nodes SET content = ?, revision = ?, status = ?, priority = ?, chapter_count = ?, item_count = ?, search_text = ?, links = ?, updated_at = ?, updated_by = ? WHERE id = ?',
    json,
    revision,
    doc.status,
    doc.priority,
    counts.chapters,
    counts.items,
    foldText(procedureTexts(doc).join('\n')),
    JSON.stringify(procedureLinks(doc)),
    nowIso(),
    userId,
    nodeId,
  );
  if (history) recordTestVersion(db, nodeId, json, counts.items, userId, kind);
  touchTestSpace(db, row.space_id);
  return revision;
}

/**
 * Applique des opérations à une procédure, enregistre le résultat et le diffuse : les autres l'appliquent à leur tour
 * (idempotent). Renvoie la nouvelle révision ; rien n'est enregistré si rien ne change.
 */
export function applyProcedureOps(ctx: AppContext, actor: Actor, node: TestNodeRow, ops: readonly TestOp[]): { revision: number; procedure: TestProcedure } {
  if (!ops.length) return { revision: node.revision, procedure: readProcedure(ctx.db, node.id) };
  let result: { revision: number; procedure: TestProcedure } | null = null;
  ctx.db.transaction(() => {
    const current = readProcedure(ctx.db, node.id);
    const next = applyOps(current, ops);
    const revision = JSON.stringify(next) === JSON.stringify(current) ? requireTestNode(ctx.db, node.id).revision : storeProcedure(ctx.db, node.id, next, actor.userId);
    result = { revision, procedure: next };
  });
  const done = result as unknown as { revision: number; procedure: TestProcedure };
  ctx.testRooms.publishOps(node.space_id, node.id, done.revision, ops, actor);
  ctx.testRooms.publishTree(node.space_id);
  return done;
}

/** Remplace tout le contenu d'une procédure (API, import, restauration) ; les pages ouvertes le relisent. */
export function replaceProcedure(ctx: AppContext, actor: Actor, node: TestNodeRow, raw: unknown, kind: TestVersionKind = 'edit'): { revision: number; procedure: TestProcedure } {
  const doc = sanitizeProcedure(raw);
  const revision = ctx.db.transaction(() => storeProcedure(ctx.db, node.id, doc, actor.userId, kind));
  ctx.testRooms.publishReplace(node.space_id, node.id, revision, actor);
  ctx.testRooms.publishTree(node.space_id);
  return { revision, procedure: doc };
}

// --- Historique ------------------------------------------------------------------------------------------------------

interface VersionRow {
  id: number;
  node_id: number;
  user_id: number | null;
  kind: TestVersionKind;
  item_count: number;
  hash: string;
  created_at: string;
  tag: string | null;
  tagged_at: string | null;
}

const VERSION_COLUMNS = 'id, node_id, user_id, kind, item_count, hash, created_at, tag, tagged_at';
const toVersionDTO = (row: VersionRow): TestVersionDTO => ({ id: row.id, createdAt: row.created_at, userId: row.user_id, kind: row.kind, itemCount: row.item_count, tag: row.tag, taggedAt: row.tagged_at });
const lastVersion = (db: Db, nodeId: number): VersionRow | undefined => db.get<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM test_versions WHERE node_id = ? ORDER BY id DESC LIMIT 1`, nodeId);

function insertVersion(db: Db, nodeId: number, json: string, count: number, userId: number | null, kind: TestVersionKind, at: string): number {
  return db.run('INSERT INTO test_versions (node_id, user_id, kind, item_count, hash, content, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', nodeId, userId, kind, count, docHash(json), gzipSync(json), at).lastInsertRowid;
}

/**
 * Note l'état d'une procédure dans son historique. Sans changement, rien n'est ajouté ; une modification qui suit de
 * près celle de la même personne complète sa version au lieu d'en créer une.
 */
export function recordTestVersion(db: Db, nodeId: number, json: string, count: number, userId: number | null, kind: TestVersionKind = 'edit', now = Date.now()): void {
  const last = lastVersion(db, nodeId);
  const hash = docHash(json);
  if (last?.hash === hash) return;
  if (last && !last.tag && kind === 'edit' && last.kind === 'edit' && last.user_id === userId && now - Date.parse(last.created_at) < TEST_VERSION_LIMITS.mergeMs) {
    db.run('UPDATE test_versions SET item_count = ?, hash = ?, content = ? WHERE id = ?', count, hash, gzipSync(json), last.id);
    return;
  }
  insertVersion(db, nodeId, json, count, userId, kind, new Date(now).toISOString());
  db.run(
    'DELETE FROM test_versions WHERE node_id = ? AND tag IS NULL AND id NOT IN (SELECT id FROM test_versions WHERE node_id = ? AND tag IS NULL ORDER BY id DESC LIMIT ?)',
    nodeId,
    nodeId,
    TEST_VERSION_LIMITS.perNode,
  );
}

export function testHistory(db: Db, nodeId: number): { versions: TestVersionDTO[]; currentVersionId: number | null } {
  const versions = db.all<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM test_versions WHERE node_id = ? ORDER BY id`, nodeId).map(toVersionDTO);
  const content = db.get<{ content: string }>('SELECT content FROM test_nodes WHERE id = ?', nodeId)?.content ?? '';
  const last = lastVersion(db, nodeId);
  return { versions, currentVersionId: last && last.hash === docHash(content) ? last.id : null };
}

export function testVersion(db: Db, nodeId: number, versionId: number): { version: TestVersionDTO; procedure: TestProcedure } {
  const row = db.get<VersionRow & { content: Uint8Array }>(`SELECT ${VERSION_COLUMNS}, content FROM test_versions WHERE id = ? AND node_id = ?`, versionId, nodeId);
  if (!row) throw notFound('Version introuvable.');
  let procedure: TestProcedure;
  try {
    procedure = parseProcedure(gunzipSync(row.content).toString('utf8'));
  } catch {
    procedure = parseProcedure(null);
  }
  return { version: toVersionDTO(row), procedure };
}

/** Remet une procédure dans l'état d'une version ; l'état d'avant reste dans l'historique. */
export function restoreTestVersion(ctx: AppContext, actor: Actor, node: TestNodeRow, versionId: number): { revision: number; procedure: TestProcedure } {
  const { procedure } = testVersion(ctx.db, node.id, versionId);
  return replaceProcedure(ctx, actor, node, procedure, 'restore');
}

/** Étiquette une version (`versionId`) ou l'état actuel ; `null` retire l'étiquette. */
export function tagTestVersion(ctx: AppContext, actor: Actor, node: TestNodeRow, versionId: number | null, name: string | null): TestVersionDTO {
  const { db } = ctx;
  let id = versionId;
  if (id === null) {
    const content = db.get<{ content: string; item_count: number }>('SELECT content, item_count FROM test_nodes WHERE id = ?', node.id)!;
    const json = content.content || JSON.stringify(parseProcedure(null));
    const last = lastVersion(db, node.id);
    id = last && last.hash === docHash(json) ? last.id : insertVersion(db, node.id, json, content.item_count, actor.userId, 'edit', nowIso());
  } else if (!db.get('SELECT 1 FROM test_versions WHERE id = ? AND node_id = ?', id, node.id)) {
    throw notFound('Version introuvable.');
  }
  if (name !== null && db.get('SELECT id FROM test_versions WHERE node_id = ? AND tag = ? COLLATE NOCASE AND id != ?', node.id, name, id)) throw conflict('Une autre version porte déjà cette étiquette.');
  db.run('UPDATE test_versions SET tag = ?, tagged_by = ?, tagged_at = ? WHERE id = ? AND node_id = ?', name, name === null ? null : actor.userId, name === null ? null : nowIso(), id, node.id);
  return toVersionDTO(db.get<VersionRow>(`SELECT ${VERSION_COLUMNS} FROM test_versions WHERE id = ?`, id)!);
}

// --- Recherche et corbeille ------------------------------------------------------------------------------------------

/** Procédures des espaces accessibles, par leur nom d'abord, puis par leur contenu. */
export function searchTests(ctx: AppContext, user: AuthUser, rawQuery: string, limit = 10): TestSearchHitDTO[] {
  if (!testsEnabled(ctx.db)) return [];
  const spaces = new Map(listTestSpaces(ctx, user).map((space) => [space.id, space.name]));
  if (!spaces.size) return [];
  const query = foldText(rawQuery.trim());
  const rows = ctx.db.all<{ id: number; space_id: number; path: string; status: TestProcedureStatus; updated_at: string; search_text: string }>(
    `SELECT id, space_id, path, status, updated_at, search_text FROM test_nodes
      WHERE kind = 'procedure' AND deleted_at IS NULL AND space_id IN (${[...spaces.keys()].join(',')})`,
  );
  const rank = (row: (typeof rows)[number]): number | null => {
    if (!query) return 0;
    const title = foldText(testTitle(row.path));
    if (title.startsWith(query)) return 0;
    if (title.includes(query)) return 1;
    if (foldText(row.path).includes(query)) return 2;
    return row.search_text.includes(query) ? 3 : null;
  };
  const snippet = (row: (typeof rows)[number]): string => {
    if (!query) return '';
    const at = row.search_text.indexOf(query);
    if (at < 0) return '';
    const start = Math.max(0, at - 40);
    return `${start > 0 ? '…' : ''}${row.search_text.slice(start, at + query.length + 80).replace(/\s+/g, ' ').trim()}…`;
  };
  return rows
    .map((row) => ({ row, score: rank(row) }))
    .filter((hit): hit is { row: (typeof rows)[number]; score: number } => hit.score !== null)
    .sort((a, b) => a.score - b.score || b.row.updated_at.localeCompare(a.row.updated_at))
    .slice(0, limit)
    .map(({ row, score }) => ({ id: row.id, spaceId: row.space_id, spaceName: spaces.get(row.space_id) ?? '', path: row.path, title: testTitle(row.path), status: row.status, snippet: score === 3 ? snippet(row) : '' }));
}

/** Vide la corbeille des procédures au-delà de la durée de conservation. */
export function purgeTests(ctx: AppContext, now = Date.now()): void {
  const limit = new Date(now - TEST_LIMITS.retentionDays * 24 * 60 * 60 * 1000).toISOString();
  const removed = ctx.db.run('DELETE FROM test_nodes WHERE deleted_at IS NOT NULL AND deleted_at < ?', limit).changes;
  if (removed) {
    ctx.logger.info('tests', `Corbeille des tests vidée : ${removed} élément(s)`, { removed });
    collectFrozen(ctx);
  }
}
