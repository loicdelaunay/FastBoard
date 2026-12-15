import {
  countResults,
  emptyCounts,
  parseProcedure,
  procedureItems,
  runStatusOf,
  sanitizeMediaList,
  TEST_LIMITS,
  TEST_RESULT_STATUSES,
  testTitle,
  type TestCampaignDTO,
  type TestCampaignStatus,
  type TestMedia,
  type TestProcedure,
  type TestResultCounts,
  type TestResultDTO,
  type TestResultStatus,
  type TestRole,
  type TestRunDetailDTO,
  type TestRunDTO,
  type TestRunStatus,
} from '../../shared/testing.ts';
import { docRoleAtLeast } from '../../shared/docs.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso, type Db } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { getAuthUser, resolveProjectAccess, type AuthUser } from '../services/access.ts';
import { readProcedure, requireTestNode, requireTestSpace, touchTestSpace } from './store.ts';

/**
 * Campagnes et exécutions. Une campagne regroupe des procédures à passer pour une version (et, au besoin, une livraison
 * d'un projet). Chaque exécution copie la procédure à son lancement : ses résultats restent lisibles même si la
 * procédure change ensuite (« Reprendre la dernière version » la recopie en gardant les résultats des items restés).
 */

interface CampaignRow {
  id: number;
  space_id: number;
  name: string;
  description: string;
  version: string;
  status: TestCampaignStatus;
  project_id: number | null;
  delivery_id: number | null;
  starts_on: string | null;
  ends_on: string | null;
  created_by: number | null;
  created_at: string;
  updated_at: string;
}

interface RunRow {
  id: number;
  space_id: number;
  campaign_id: number | null;
  node_id: number | null;
  title: string;
  assignee_id: number | null;
  status: TestRunStatus;
  counts: string;
  total: number;
  position: number;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ResultRow {
  run_id: number;
  item_id: string;
  status: TestResultStatus;
  comment: string;
  media: string;
  tickets: string;
  user_id: number | null;
  updated_at: string;
}

const RUN_COLUMNS = 'id, space_id, campaign_id, node_id, title, assignee_id, status, counts, total, position, started_at, finished_at, created_at, updated_at';

function parseCounts(raw: string): TestResultCounts {
  const counts = emptyCounts();
  try {
    const parsed = JSON.parse(raw) as Partial<TestResultCounts>;
    for (const status of TEST_RESULT_STATUSES) if (typeof parsed[status] === 'number') counts[status] = parsed[status];
  } catch {
    // Comptes illisibles : à zéro.
  }
  return counts;
}

const parseList = <T>(raw: string): T[] => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

export const runDTO = (row: RunRow): TestRunDTO => ({
  id: row.id,
  spaceId: row.space_id,
  campaignId: row.campaign_id,
  nodeId: row.node_id,
  title: row.title,
  assigneeId: row.assignee_id,
  status: row.status,
  counts: parseCounts(row.counts),
  total: row.total,
  startedAt: row.started_at,
  finishedAt: row.finished_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const resultDTO = (row: ResultRow): TestResultDTO => ({
  itemId: row.item_id,
  status: row.status,
  comment: row.comment,
  media: sanitizeMediaList(parseList(row.media)),
  ticketIds: parseList<number>(row.tickets).filter((id) => Number.isInteger(id)),
  userId: row.user_id,
  updatedAt: row.updated_at,
});

// --- Campagnes -------------------------------------------------------------------------------------------------------

function campaignDTO(db: Db, user: AuthUser, row: CampaignRow, runs: RunRow[]): TestCampaignDTO {
  const counts = emptyCounts();
  let total = 0;
  for (const run of runs) {
    const runCounts = parseCounts(run.counts);
    for (const status of TEST_RESULT_STATUSES) counts[status] += runCounts[status];
    total += run.total;
  }
  let delivery: TestCampaignDTO['delivery'] = null;
  if (row.delivery_id !== null) {
    const found = db.get<{ id: number; name: string; end_date: string | null; project_id: number; project_name: string; project_key: string }>(
      'SELECT d.id, d.name, d.end_date, d.project_id, p.name AS project_name, p.key AS project_key FROM deliveries d JOIN projects p ON p.id = d.project_id WHERE d.id = ?',
      row.delivery_id,
    );
    // La livraison ne se montre qu'à qui voit son projet.
    if (found && resolveProjectAccess(db, user, found.project_id)) {
      delivery = { projectId: found.project_id, projectName: found.project_name, projectKey: found.project_key, deliveryId: found.id, name: found.name, dueDate: found.end_date };
    }
  }
  return {
    id: row.id,
    spaceId: row.space_id,
    name: row.name,
    description: row.description,
    version: row.version,
    status: row.status,
    delivery,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    runCount: runs.length,
    counts,
    total,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireCampaignRow(db: Db, campaignId: number): CampaignRow {
  const row = db.get<CampaignRow>('SELECT * FROM test_campaigns WHERE id = ?', campaignId);
  if (!row) throw notFound('Campagne introuvable.');
  return row;
}

const runsOf = (db: Db, campaignId: number): RunRow[] => db.all<RunRow>(`SELECT ${RUN_COLUMNS} FROM test_runs WHERE campaign_id = ? ORDER BY position, id`, campaignId);

/** Campagne lisible par la personne (lecteur de son espace), avec son rôle. */
export function requireCampaign(ctx: AppContext, user: AuthUser, campaignId: number, minimum: TestRole = 'reader'): { row: CampaignRow; role: TestRole } {
  const row = requireCampaignRow(ctx.db, campaignId);
  return { row, role: requireTestSpace(ctx, user, row.space_id, minimum) };
}

export function listCampaigns(ctx: AppContext, user: AuthUser, spaceId: number): TestCampaignDTO[] {
  const rows = ctx.db.all<CampaignRow>("SELECT * FROM test_campaigns WHERE space_id = ? ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, updated_at DESC", spaceId);
  return rows.map((row) => campaignDTO(ctx.db, user, row, runsOf(ctx.db, row.id)));
}

export function getCampaign(ctx: AppContext, user: AuthUser, campaignId: number): { campaign: TestCampaignDTO; runs: TestRunDTO[] } {
  const row = requireCampaignRow(ctx.db, campaignId);
  const runs = runsOf(ctx.db, campaignId);
  return { campaign: campaignDTO(ctx.db, user, row, runs), runs: runs.map(runDTO) };
}

/** Campagnes qui valident une livraison, parmi les espaces de tests que la personne voit. */
export function campaignsOfDelivery(ctx: AppContext, user: AuthUser, deliveryId: number): TestCampaignDTO[] {
  const rows = ctx.db.all<CampaignRow>('SELECT * FROM test_campaigns WHERE delivery_id = ? ORDER BY updated_at DESC', deliveryId);
  return rows.flatMap((row) => {
    try {
      requireTestSpace(ctx, user, row.space_id);
    } catch {
      return [];
    }
    return [campaignDTO(ctx.db, user, row, runsOf(ctx.db, row.id))];
  });
}

/** Livraison à relier : il faut voir son projet. `null` détache la campagne. */
function checkDelivery(ctx: AppContext, user: AuthUser, deliveryId: number | null): { projectId: number | null; deliveryId: number | null } {
  if (deliveryId === null) return { projectId: null, deliveryId: null };
  const delivery = ctx.db.get<{ project_id: number }>('SELECT project_id FROM deliveries WHERE id = ?', deliveryId);
  if (!delivery || !resolveProjectAccess(ctx.db, user, delivery.project_id)) throw badRequest('Livraison introuvable.');
  return { projectId: delivery.project_id, deliveryId };
}

export interface CampaignInput {
  name: string;
  description?: string;
  version?: string;
  status?: TestCampaignStatus;
  deliveryId?: number | null;
  startsOn?: string | null;
  endsOn?: string | null;
}

export function createCampaign(ctx: AppContext, actor: Actor, user: AuthUser, spaceId: number, input: CampaignInput & { nodeIds?: number[]; assigneeId?: number | null }): { campaign: TestCampaignDTO; runs: TestRunDTO[] } {
  const count = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM test_campaigns WHERE space_id = ?', spaceId)?.n ?? 0;
  if (count >= TEST_LIMITS.campaignsPerSpace) throw conflict(`Un espace ne peut pas compter plus de ${TEST_LIMITS.campaignsPerSpace} campagnes.`);
  const link = checkDelivery(ctx, user, input.deliveryId ?? null);
  const now = nowIso();
  let campaignId = 0;
  ctx.db.transaction(() => {
    campaignId = ctx.db.run(
      'INSERT INTO test_campaigns (space_id, name, description, version, status, project_id, delivery_id, starts_on, ends_on, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      spaceId,
      input.name,
      input.description ?? '',
      input.version ?? '',
      input.status ?? 'planned',
      link.projectId,
      link.deliveryId,
      input.startsOn ?? null,
      input.endsOn ?? null,
      actor.userId,
      now,
      now,
    ).lastInsertRowid;
    if (input.nodeIds?.length) addRuns(ctx, actor, spaceId, campaignId, input.nodeIds, input.assigneeId ?? null, false);
    touchTestSpace(ctx.db, spaceId);
  });
  ctx.logger.info('tests', `Campagne créée : ${input.name}`, { campaignId, spaceId }, actor.userId);
  ctx.testRooms.publishCampaigns(spaceId);
  return getCampaign(ctx, user, campaignId);
}

export function updateCampaign(ctx: AppContext, actor: Actor, user: AuthUser, row: CampaignRow, patch: Partial<CampaignInput>): { campaign: TestCampaignDTO; runs: TestRunDTO[] } {
  const link = patch.deliveryId !== undefined ? checkDelivery(ctx, user, patch.deliveryId) : { projectId: row.project_id, deliveryId: row.delivery_id };
  ctx.db.run(
    'UPDATE test_campaigns SET name = ?, description = ?, version = ?, status = ?, project_id = ?, delivery_id = ?, starts_on = ?, ends_on = ?, updated_at = ? WHERE id = ?',
    patch.name ?? row.name,
    patch.description ?? row.description,
    patch.version ?? row.version,
    patch.status ?? row.status,
    link.projectId,
    link.deliveryId,
    patch.startsOn !== undefined ? patch.startsOn : row.starts_on,
    patch.endsOn !== undefined ? patch.endsOn : row.ends_on,
    nowIso(),
    row.id,
  );
  touchTestSpace(ctx.db, row.space_id);
  ctx.logger.debug('tests', `Campagne modifiée : ${patch.name ?? row.name}`, { campaignId: row.id }, actor.userId);
  ctx.testRooms.publishCampaigns(row.space_id);
  return getCampaign(ctx, user, row.id);
}

export function deleteCampaign(ctx: AppContext, actor: Actor, row: CampaignRow): void {
  ctx.db.run('DELETE FROM test_campaigns WHERE id = ?', row.id);
  touchTestSpace(ctx.db, row.space_id);
  ctx.logger.info('tests', `Campagne supprimée : ${row.name}`, { campaignId: row.id }, actor.userId);
  ctx.testRooms.publishCampaigns(row.space_id);
  ctx.testRooms.publishTree(row.space_id);
}

// --- Exécutions ------------------------------------------------------------------------------------------------------

function requireRunRow(db: Db, runId: number): RunRow {
  const row = db.get<RunRow>(`SELECT ${RUN_COLUMNS} FROM test_runs WHERE id = ?`, runId);
  if (!row) throw notFound('Exécution introuvable.');
  return row;
}

/** Exécution lisible par la personne ; `write` : elle peut y poser des résultats (éditrice, ou testeuse assignée). */
export function requireRun(ctx: AppContext, user: AuthUser, runId: number, write = false): { row: RunRow; role: TestRole } {
  const row = requireRunRow(ctx.db, runId);
  const role = requireTestSpace(ctx, user, row.space_id);
  if (write && !docRoleAtLeast(role, 'editor') && row.assignee_id !== user.id) throw forbidden();
  if (write && user.token?.scope === 'read') throw forbidden();
  return { row, role };
}

function checkAssignee(ctx: AppContext, spaceId: number, assigneeId: number | null): void {
  if (assigneeId === null) return;
  const account = getAuthUser(ctx.db, assigneeId);
  if (!account?.isActive) throw badRequest('Utilisateur introuvable ou désactivé.');
  if (!ctx.db.get('SELECT 1 FROM test_access WHERE space_id = ? AND user_id = ?', spaceId, assigneeId)) throw badRequest('Cette personne n’a pas accès à l’espace de tests.');
}

/** Ajoute à une campagne (ou sans campagne : `campaignId` nul) une exécution par procédure, copiée telle qu'elle est. */
export function addRuns(ctx: AppContext, actor: Actor, spaceId: number, campaignId: number | null, nodeIds: readonly number[], assigneeId: number | null, publish = true): TestRunDTO[] {
  checkAssignee(ctx, spaceId, assigneeId);
  if (campaignId !== null) {
    const existing = ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM test_runs WHERE campaign_id = ?', campaignId)?.n ?? 0;
    if (existing + nodeIds.length > TEST_LIMITS.runsPerCampaign) throw conflict(`Une campagne ne peut pas compter plus de ${TEST_LIMITS.runsPerCampaign} exécutions.`);
  }
  const now = nowIso();
  const ids: number[] = [];
  ctx.db.transaction(() => {
    let position = campaignId === null ? 0 : (ctx.db.get<{ p: number | null }>('SELECT MAX(position) AS p FROM test_runs WHERE campaign_id = ?', campaignId)?.p ?? -1) + 1;
    for (const nodeId of [...new Set(nodeIds)]) {
      const node = requireTestNode(ctx.db, nodeId);
      if (node.space_id !== spaceId || node.kind !== 'procedure' || node.deleted_at) throw badRequest('Procédure introuvable dans cet espace.');
      const procedure = readProcedure(ctx.db, node.id);
      const total = procedureItems(procedure).length;
      const counts = { ...emptyCounts(), untested: total };
      ids.push(
        ctx.db.run(
          'INSERT INTO test_runs (space_id, campaign_id, node_id, title, procedure, assignee_id, status, counts, total, position, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          spaceId,
          campaignId,
          node.id,
          testTitle(node.path),
          JSON.stringify(procedure),
          assigneeId,
          'todo',
          JSON.stringify(counts),
          total,
          position,
          actor.userId,
          now,
          now,
        ).lastInsertRowid,
      );
      position += 1;
    }
    if (campaignId !== null) ctx.db.run('UPDATE test_campaigns SET updated_at = ? WHERE id = ?', now, campaignId);
  });
  const runs = ids.map((id) => runDTO(requireRunRow(ctx.db, id)));
  if (publish) {
    for (const run of runs) ctx.testRooms.publishRun(spaceId, run);
    if (campaignId !== null) ctx.testRooms.publishCampaigns(spaceId);
  }
  return runs;
}

function readResults(db: Db, runId: number): TestResultDTO[] {
  return db.all<ResultRow>('SELECT * FROM test_results WHERE run_id = ?', runId).map(resultDTO);
}

export function runProcedure(db: Db, runId: number): TestProcedure {
  return parseProcedure(db.get<{ procedure: string }>('SELECT procedure FROM test_runs WHERE id = ?', runId)?.procedure);
}

export function getRun(ctx: AppContext, runId: number): TestRunDetailDTO {
  const row = requireRunRow(ctx.db, runId);
  return { run: runDTO(row), procedure: runProcedure(ctx.db, runId), results: readResults(ctx.db, runId) };
}

/** Exécutions d'une procédure (de la plus récente à la plus ancienne), toutes campagnes confondues. */
export function runsOfProcedure(db: Db, nodeId: number): TestRunDTO[] {
  return db.all<RunRow>(`SELECT ${RUN_COLUMNS} FROM test_runs WHERE node_id = ? ORDER BY updated_at DESC, id DESC LIMIT 100`, nodeId).map(runDTO);
}

/** Recalcule les comptes et l'état d'une exécution d'après ses résultats ; dates de début et de fin comprises. */
function refreshRun(db: Db, runId: number): RunRow {
  const row = requireRunRow(db, runId);
  const procedure = runProcedure(db, runId);
  const { counts, total } = countResults(procedure, readResults(db, runId));
  const status = runStatusOf(counts, total);
  const now = nowIso();
  const started = row.started_at ?? (counts.untested < total ? now : null);
  const finished = total > 0 && counts.untested === 0 ? (row.finished_at ?? now) : null;
  db.run('UPDATE test_runs SET status = ?, counts = ?, total = ?, started_at = ?, finished_at = ?, updated_at = ? WHERE id = ?', status, JSON.stringify(counts), total, started, finished, now, runId);
  if (row.campaign_id !== null) {
    db.run('UPDATE test_campaigns SET updated_at = ? WHERE id = ?', now, row.campaign_id);
    // Une campagne planifiée passe « En cours » au premier résultat.
    if (started) db.run("UPDATE test_campaigns SET status = 'running' WHERE id = ? AND status = 'planned'", row.campaign_id);
  }
  return requireRunRow(db, runId);
}

export interface ResultInput {
  status?: TestResultStatus;
  comment?: string;
  media?: unknown;
  ticketIds?: number[];
}

/** Pose (ou complète) le résultat d'un item ; l'exécution, sa campagne et les pages ouvertes suivent. */
export function setResult(ctx: AppContext, actor: Actor, row: RunRow, itemId: string, input: ResultInput): { run: TestRunDTO; result: TestResultDTO } {
  const procedure = runProcedure(ctx.db, row.id);
  if (!procedureItems(procedure).some((entry) => entry.item.id === itemId)) throw notFound('Cet item ne fait pas partie de l’exécution.');
  const current = ctx.db.get<ResultRow>('SELECT * FROM test_results WHERE run_id = ? AND item_id = ?', row.id, itemId);
  const media: TestMedia[] = input.media !== undefined ? sanitizeMediaList(input.media) : current ? sanitizeMediaList(parseList(current.media)) : [];
  const tickets = input.ticketIds !== undefined ? [...new Set(input.ticketIds)].slice(0, 50) : current ? parseList<number>(current.tickets) : [];
  // Réglage de l'espace : sans « Créer un ticket », un résultat ne prend pas de nouveau ticket.
  const linked = new Set(current ? parseList<number>(current.tickets) : []);
  if (tickets.some((id) => !linked.has(id)) && ctx.db.get<{ on: number }>('SELECT failure_tickets AS "on" FROM test_spaces WHERE id = ?', row.space_id)?.on === 0) {
    throw forbidden('La création de tickets depuis les exécutions est désactivée dans cet espace de tests.');
  }
  const now = nowIso();
  let next: RunRow | null = null;
  ctx.db.transaction(() => {
    ctx.db.run(
      `INSERT INTO test_results (run_id, item_id, status, comment, media, tickets, user_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (run_id, item_id) DO UPDATE SET status = excluded.status, comment = excluded.comment, media = excluded.media, tickets = excluded.tickets, user_id = excluded.user_id, updated_at = excluded.updated_at`,
      row.id,
      itemId,
      input.status ?? current?.status ?? 'untested',
      input.comment ?? current?.comment ?? '',
      JSON.stringify(media),
      JSON.stringify(tickets),
      actor.userId,
      now,
    );
    next = refreshRun(ctx.db, row.id);
    touchTestSpace(ctx.db, row.space_id);
  });
  const run = runDTO(next as unknown as RunRow);
  const result = resultDTO(ctx.db.get<ResultRow>('SELECT * FROM test_results WHERE run_id = ? AND item_id = ?', row.id, itemId)!);
  ctx.testRooms.publishRun(row.space_id, run, [result]);
  if (row.campaign_id !== null) ctx.testRooms.publishCampaigns(row.space_id);
  ctx.testRooms.publishTree(row.space_id);
  return { run, result };
}

export function updateRun(ctx: AppContext, actor: Actor, row: RunRow, patch: { assigneeId?: number | null; position?: number }): TestRunDTO {
  if (patch.assigneeId !== undefined) checkAssignee(ctx, row.space_id, patch.assigneeId);
  ctx.db.transaction(() => {
    if (patch.assigneeId !== undefined) ctx.db.run('UPDATE test_runs SET assignee_id = ?, updated_at = ? WHERE id = ?', patch.assigneeId, nowIso(), row.id);
    if (patch.position !== undefined && row.campaign_id !== null) {
      const ids = runsOf(ctx.db, row.campaign_id).map((run) => run.id).filter((id) => id !== row.id);
      ids.splice(Math.max(0, Math.min(ids.length, patch.position)), 0, row.id);
      ids.forEach((id, index) => ctx.db.run('UPDATE test_runs SET position = ? WHERE id = ?', index, id));
    }
  });
  const run = runDTO(requireRunRow(ctx.db, row.id));
  ctx.testRooms.publishRun(row.space_id, run);
  if (row.campaign_id !== null) ctx.testRooms.publishCampaigns(row.space_id);
  ctx.logger.debug('tests', 'Exécution modifiée', { runId: row.id }, actor.userId);
  return run;
}

/**
 * Reprend la dernière version de la procédure dans l'exécution : les résultats des items toujours présents sont gardés,
 * ceux des items retirés partent.
 */
export function refreshRunProcedure(ctx: AppContext, actor: Actor, row: RunRow): TestRunDetailDTO {
  if (row.node_id === null) throw conflict('La procédure de cette exécution a été supprimée.');
  const node = requireTestNode(ctx.db, row.node_id);
  if (node.deleted_at) throw conflict('La procédure de cette exécution est dans la corbeille.');
  const procedure = readProcedure(ctx.db, node.id);
  const kept = new Set(procedureItems(procedure).map((entry) => entry.item.id));
  ctx.db.transaction(() => {
    ctx.db.run('UPDATE test_runs SET procedure = ?, title = ? WHERE id = ?', JSON.stringify(procedure), testTitle(node.path), row.id);
    for (const result of readResults(ctx.db, row.id)) if (!kept.has(result.itemId)) ctx.db.run('DELETE FROM test_results WHERE run_id = ? AND item_id = ?', row.id, result.itemId);
    refreshRun(ctx.db, row.id);
  });
  const detail = getRun(ctx, row.id);
  ctx.testRooms.publishRun(row.space_id, detail.run, detail.results);
  if (row.campaign_id !== null) ctx.testRooms.publishCampaigns(row.space_id);
  ctx.logger.info('tests', 'Exécution mise à jour avec la dernière version de la procédure', { runId: row.id }, actor.userId);
  return detail;
}

export function deleteRun(ctx: AppContext, actor: Actor, row: RunRow): void {
  ctx.db.run('DELETE FROM test_runs WHERE id = ?', row.id);
  ctx.testRooms.publishRun(row.space_id, runDTO(row), undefined, true);
  if (row.campaign_id !== null) ctx.testRooms.publishCampaigns(row.space_id);
  ctx.testRooms.publishTree(row.space_id);
  ctx.logger.info('tests', 'Exécution supprimée', { runId: row.id }, actor.userId);
}

/** Exécutions assignées à la personne et pas finies (pour l'Accueil et la liste « Mes tests »). */
export function myOpenRuns(ctx: AppContext, user: AuthUser, limit = 50): TestRunDTO[] {
  return ctx.db
    .all<RunRow>(`SELECT ${RUN_COLUMNS} FROM test_runs WHERE assignee_id = ? AND finished_at IS NULL ORDER BY updated_at DESC LIMIT ?`, user.id, limit)
    .filter((row) => {
      try {
        requireTestSpace(ctx, user, row.space_id);
        return true;
      } catch {
        return false;
      }
    })
    .map(runDTO);
}
