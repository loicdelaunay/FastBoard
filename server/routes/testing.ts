import express, { type Response, type Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { FILE_NAME_HEADER } from '../../shared/constants.ts';
import { applyOps, sanitizeOp, sanitizeProcedure, TEST_ASSET_LIMITS, TEST_EXPORT, TEST_LIMITS, testTitle, type TestOp, type TestRole } from '../../shared/testing.ts';
import { checkDocRequirements } from '../testing/docRequirements.ts';
import type { AppContext } from '../context.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { actorOf, csrfGuard, currentUser, requireAuth, sessionOnly } from '../http/middleware.ts';
import {
  reactionSchema,
  spaceGroupSchema,
  testCampaignSchema,
  testCampaignUpdateSchema,
  testCommentSchema,
  testCommentUpdateSchema,
  testDuplicateSchema,
  testMemberRoleSchema,
  testMemberSchema,
  testMoveSchema,
  testNodeSchema,
  testOpsSchema,
  testProcedureSchema,
  testResultSchema,
  testRunSchema,
  testRunsSchema,
  testRunUpdateSchema,
  testSearchSchema,
  testSettingsSchema,
  testSpaceSchema,
  testSpaceUpdateSchema,
  versionTagSchema,
  versionTagUpdateSchema,
} from '../http/schemas.ts';
import { idParam, parse } from '../http/validate.ts';
import { requireGlobal } from '../services/access.ts';
import { appInfo } from '../services/appSettings.ts';
import { contentDisposition } from '../services/attachments.ts';
import { listSpaceGroups } from '../services/groupRows.ts';
import { removeSpaceGroup, setSpaceGroup } from '../services/groups.ts';
import { readReactions, toggleReaction } from '../services/reactions.ts';
import { listTestAssets, storeTestAsset, testAssetByKey, testAssetFile } from '../testing/assets.ts';
import {
  addRuns,
  campaignsOfDelivery,
  createCampaign,
  deleteCampaign,
  deleteRun,
  getCampaign,
  getRun,
  listCampaigns,
  myOpenRuns,
  refreshRunProcedure,
  requireCampaign,
  requireRun,
  runsOfProcedure,
  setResult,
  updateCampaign,
  updateRun,
} from '../testing/campaigns.ts';
import { testLinks } from '../testing/links.ts';
import { buildTestProcedureExport, buildTestSpaceExport, importTestArchive, readTestArchive, zipTestExport } from '../testing/transfer.ts';
import { createTestComment, deleteTestComment, editTestComment, listTestComments, resolveTestComment, testCommentNode } from '../testing/comments.ts';
import {
  applyProcedureOps,
  createTestNode,
  createTestSpace,
  deleteTestNode,
  deleteTestSpace,
  duplicateProcedure,
  getTestSpace,
  listTestMembers,
  listTestNodes,
  listTestSpaces,
  listTestTrash,
  moveTestNode,
  readProcedure,
  removeTestMember,
  replaceProcedure,
  requireProcedure,
  requireTestNode,
  requireTestsEnabled,
  requireTestSpace,
  restoreTestNode,
  restoreTestVersion,
  searchTests,
  setTestMember,
  setTestsEnabled,
  tagTestVersion,
  testHistory,
  testNodeDTO,
  testsEnabled,
  testVersion,
  updateTestSpace,
} from '../testing/store.ts';

function decodedName(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Module Tests : espaces, membres, arbre, procédures (opérations, historique), commentaires, campagnes et exécutions. */
export function testingRouter(ctx: AppContext): Router {
  const router = express.Router();

  const spaceAccess = (res: Response, spaceId: number, minimum: TestRole = 'reader') => requireTestSpace(ctx, currentUser(res), spaceId, minimum);
  const nodeAccess = (res: Response, nodeId: number, minimum: TestRole = 'reader') => {
    const node = requireTestNode(ctx.db, nodeId);
    const role = requireTestSpace(ctx, currentUser(res), node.space_id, minimum);
    return { node, role };
  };

  // --- Administration ------------------------------------------------------------------------------------------------

  router.get('/admin/tests', sessionOnly(), (_req, res) => {
    requireGlobal(currentUser(res), 'tests.manage');
    const stats = ctx.db.get<{ spaces: number; procedures: number; campaigns: number }>(
      "SELECT (SELECT COUNT(*) FROM test_spaces) AS spaces, (SELECT COUNT(*) FROM test_nodes WHERE kind = 'procedure' AND deleted_at IS NULL) AS procedures, (SELECT COUNT(*) FROM test_campaigns) AS campaigns",
    );
    res.json({ enabled: testsEnabled(ctx.db), spaces: stats?.spaces ?? 0, procedures: stats?.procedures ?? 0, campaigns: stats?.campaigns ?? 0 });
  });

  router.put('/admin/tests', sessionOnly(), (req, res) => {
    const user = currentUser(res);
    requireGlobal(user, 'tests.manage');
    const { enabled } = parse(testSettingsSchema, req.body);
    setTestsEnabled(ctx.db, enabled);
    if (!enabled) ctx.testRooms.closeAllSpaces();
    ctx.logger.info('admin', `Module Tests ${enabled ? 'activé' : 'désactivé'}`, undefined, user.id, res.locals.requestId as string);
    const app = appInfo(ctx.db);
    ctx.hub.broadcast({ t: 'app', app });
    res.json({ enabled, app });
  });

  // --- Espaces -------------------------------------------------------------------------------------------------------

  router.get('/tests/spaces', (_req, res) => {
    requireTestsEnabled(ctx.db);
    res.json({ spaces: listTestSpaces(ctx, currentUser(res)) });
  });

  router.post('/tests/spaces', (req, res) => {
    requireTestsEnabled(ctx.db);
    const user = currentUser(res);
    requireGlobal(user, 'tests.create');
    res.status(201).json({ space: createTestSpace(ctx, user, parse(testSpaceSchema, req.body)) });
  });

  router.get('/tests/spaces/:id', (req, res) => {
    const spaceId = idParam(req.params.id);
    const role = spaceAccess(res, spaceId);
    res.json({ space: getTestSpace(ctx, currentUser(res), spaceId), role, nodes: listTestNodes(ctx.db, spaceId), members: listTestMembers(ctx.db, spaceId), groups: listSpaceGroups(ctx.db, 'test_space_groups', spaceId) });
  });

  router.patch('/tests/spaces/:id', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    res.json({ space: updateTestSpace(ctx, currentUser(res), spaceId, parse(testSpaceUpdateSchema, req.body)) });
  });

  router.delete('/tests/spaces/:id', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    deleteTestSpace(ctx, currentUser(res), spaceId);
    res.json({ ok: true });
  });

  // --- Membres et groupes --------------------------------------------------------------------------------------------

  router.get('/tests/spaces/:id/members', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ members: listTestMembers(ctx.db, spaceId) });
  });

  router.post('/tests/spaces/:id/members', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    const { userId, role } = parse(testMemberSchema, req.body);
    res.json({ members: setTestMember(ctx, spaceId, userId, role) });
  });

  router.put('/tests/spaces/:id/members/:userId', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    res.json({ members: setTestMember(ctx, spaceId, idParam(req.params.userId), parse(testMemberRoleSchema, req.body).role) });
  });

  router.delete('/tests/spaces/:id/members/:userId', (req, res) => {
    const spaceId = idParam(req.params.id);
    const userId = idParam(req.params.userId);
    // Chacun peut quitter un espace ; retirer quelqu'un d'autre est réservé aux propriétaires.
    spaceAccess(res, spaceId, userId === currentUser(res).id ? 'reader' : 'owner');
    res.json({ members: removeTestMember(ctx, spaceId, userId) });
  });

  router.put('/tests/spaces/:id/groups/:groupId', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    setSpaceGroup(ctx, actorOf(req, res), 'tests', spaceId, idParam(req.params.groupId), parse(spaceGroupSchema, req.body).role);
    res.json({ groups: listSpaceGroups(ctx.db, 'test_space_groups', spaceId) });
  });

  router.delete('/tests/spaces/:id/groups/:groupId', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    removeSpaceGroup(ctx, actorOf(req, res), 'tests', spaceId, idParam(req.params.groupId));
    res.json({ groups: listSpaceGroups(ctx.db, 'test_space_groups', spaceId) });
  });

  // --- Images de l'espace --------------------------------------------------------------------------------------------

  router.get('/tests/spaces/:id/assets', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ assets: listTestAssets(ctx.db, spaceId) });
  });

  // --- Arbre ---------------------------------------------------------------------------------------------------------

  router.post('/tests/spaces/:id/nodes', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'editor');
    const input = parse(testNodeSchema, req.body);
    let procedure: unknown = input.procedure;
    if (input.templateId !== undefined) {
      const template = requireTestNode(ctx.db, input.templateId);
      if (template.space_id !== spaceId || template.kind !== 'template' || template.deleted_at) throw badRequest('Modèle introuvable dans cet espace.');
      procedure = readProcedure(ctx.db, template.id);
    }
    res.status(201).json({ node: createTestNode(ctx, actorOf(req, res), spaceId, { path: input.path, kind: input.kind, ...(procedure !== undefined ? { procedure } : {}) }) });
  });

  router.get('/tests/spaces/:id/trash', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ nodes: listTestTrash(ctx.db, spaceId) });
  });

  router.patch('/tests/nodes/:id', (req, res) => {
    const nodeId = idParam(req.params.id);
    nodeAccess(res, nodeId, 'editor');
    res.json({ node: moveTestNode(ctx, actorOf(req, res), nodeId, parse(testMoveSchema, req.body).path) });
  });

  router.delete('/tests/nodes/:id', (req, res) => {
    const nodeId = idParam(req.params.id);
    nodeAccess(res, nodeId, 'editor');
    deleteTestNode(ctx, actorOf(req, res), nodeId);
    res.json({ ok: true });
  });

  router.post('/tests/nodes/:id/restore', (req, res) => {
    const nodeId = idParam(req.params.id);
    nodeAccess(res, nodeId, 'editor');
    res.json({ node: restoreTestNode(ctx, actorOf(req, res), nodeId) });
  });

  router.post('/tests/nodes/:id/duplicate', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const input = parse(testDuplicateSchema, req.body ?? {});
    res.status(201).json({ node: duplicateProcedure(ctx, actorOf(req, res), node, { ...(input.path ? { path: input.path } : {}), ...(input.kind ? { kind: input.kind } : {}) }) });
  });

  // --- Contenu -------------------------------------------------------------------------------------------------------

  router.get('/tests/search', (req, res) => {
    const { q, limit } = parse(testSearchSchema, req.query);
    res.json({ procedures: searchTests(ctx, currentUser(res), q, limit) });
  });

  router.get('/tests/nodes/:id', (req, res) => {
    const user = currentUser(res);
    const { node, role } = requireProcedure(ctx, user, idParam(req.params.id));
    const space = getTestSpace(ctx, user, node.space_id);
    res.json({ node: testNodeDTO(node), space: { id: space.id, name: space.name }, role, revision: node.revision, procedure: readProcedure(ctx.db, node.id) });
  });

  /** Opérations sur la procédure (chapitres, étapes, en-tête) : le reste, que d'autres modifient en même temps, est gardé. */
  router.post('/tests/nodes/:id/ops', (req, res) => {
    const user = currentUser(res);
    const { node } = requireProcedure(ctx, user, idParam(req.params.id), 'editor');
    const ops = parse(testOpsSchema, req.body).ops.map(sanitizeOp);
    if (ops.some((op) => op === null)) throw badRequest('Opération invalide.');
    // Exigences de documents posées ou changées : note lisible, version étiquetée (ou « latest » si l'espace le permet).
    if (ops.some((op) => op!.op === 'meta' && op!.patch.docRequirements !== undefined)) {
      const current = readProcedure(ctx.db, node.id);
      checkDocRequirements(ctx, user, node.space_id, current.docRequirements, applyOps(current, ops as TestOp[]).docRequirements);
    }
    const result = applyProcedureOps(ctx, actorOf(req, res), node, ops as TestOp[]);
    res.json({ revision: result.revision });
  });

  /** Remplace tout le contenu (script, import) : les pages ouvertes le relisent. */
  router.put('/tests/nodes/:id/procedure', (req, res) => {
    const user = currentUser(res);
    const { node } = requireProcedure(ctx, user, idParam(req.params.id), 'editor');
    const procedure = parse(testProcedureSchema, req.body).procedure;
    checkDocRequirements(ctx, user, node.space_id, readProcedure(ctx.db, node.id).docRequirements, sanitizeProcedure(procedure).docRequirements);
    res.json(replaceProcedure(ctx, actorOf(req, res), node, procedure));
  });

  // --- Historique et étiquettes ----------------------------------------------------------------------------------------

  router.get('/tests/nodes/:id/versions', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id));
    res.json(testHistory(ctx.db, node.id));
  });

  router.get('/tests/nodes/:id/versions/:versionId', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id));
    res.json(testVersion(ctx.db, node.id, idParam(req.params.versionId)));
  });

  router.post('/tests/nodes/:id/versions/:versionId/restore', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id), 'editor');
    res.json(restoreTestVersion(ctx, actorOf(req, res), node, idParam(req.params.versionId)));
  });

  router.post('/tests/nodes/:id/tags', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const input = parse(versionTagSchema, req.body);
    res.status(201).json({ version: tagTestVersion(ctx, actorOf(req, res), node, input.versionId ?? null, input.name) });
  });

  router.put('/tests/nodes/:id/versions/:versionId/tag', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id), 'editor');
    res.json({ version: tagTestVersion(ctx, actorOf(req, res), node, idParam(req.params.versionId), parse(versionTagUpdateSchema, req.body).name) });
  });

  // --- Commentaires et réactions ---------------------------------------------------------------------------------------

  router.get('/tests/nodes/:id/comments', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id));
    res.json({ comments: listTestComments(ctx.db, node.id) });
  });

  router.post('/tests/nodes/:id/comments', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id));
    const input = parse(testCommentSchema, req.body);
    res.status(201).json({ comment: createTestComment(ctx, actorOf(req, res), node, { body: input.body, target: input.target, ...(input.parentId !== undefined ? { parentId: input.parentId } : {}) }) });
  });

  router.patch('/tests/comments/:id', (req, res) => {
    const commentId = idParam(req.params.id);
    const node = testCommentNode(ctx.db, commentId);
    spaceAccess(res, node.space_id);
    const input = parse(testCommentUpdateSchema, req.body);
    const actor = actorOf(req, res);
    let comment = input.body !== undefined ? editTestComment(ctx, actor, commentId, input.body) : null;
    if (input.resolved !== undefined) comment = resolveTestComment(ctx, actor, commentId, input.resolved);
    if (!comment) throw badRequest('Rien à modifier.');
    res.json({ comment });
  });

  router.delete('/tests/comments/:id', (req, res) => {
    const commentId = idParam(req.params.id);
    const node = testCommentNode(ctx.db, commentId);
    const role = spaceAccess(res, node.space_id);
    deleteTestComment(ctx, actorOf(req, res), commentId, role);
    res.json({ ok: true });
  });

  router.get('/tests/comments/:id/reactions', (req, res) => {
    res.json({ reactions: readReactions(ctx, currentUser(res), 'testComment', idParam(req.params.id)) });
  });

  router.put('/tests/comments/:id/reactions', (req, res) => {
    res.json({ reactions: toggleReaction(ctx, actorOf(req, res), currentUser(res), 'testComment', idParam(req.params.id), parse(reactionSchema, req.body).emoji) });
  });

  /** Ce qui cite la procédure (notes, tickets, tableaux, procédures) et ce qu'elle cite (mentions, exigences). */
  // --- Export (.zip : JSON lisible, images, Markdown) ------------------------------------------------------------------

  const sendZip = (res: Response, name: string, zip: Buffer): void => {
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', contentDisposition(`${name}.zip`, false));
    res.setHeader('Cache-Control', 'no-store');
    res.send(zip);
  };

  router.get('/tests/spaces/:id/export', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    const bundle = buildTestSpaceExport(ctx, currentUser(res), spaceId);
    sendZip(res, bundle.content.space.name, zipTestExport(bundle));
  });

  router.get('/tests/nodes/:id/export', (req, res) => {
    const user = currentUser(res);
    const { node } = requireProcedure(ctx, user, idParam(req.params.id));
    sendZip(res, testTitle(node.path), zipTestExport(buildTestProcedureExport(ctx, user, node.id)));
  });

  router.get('/tests/nodes/:id/links', (req, res) => {
    const user = currentUser(res);
    const { node } = requireProcedure(ctx, user, idParam(req.params.id));
    res.json(testLinks(ctx, user, node));
  });

  router.get('/tests/nodes/:id/reactions', (req, res) => {
    res.json({ reactions: readReactions(ctx, currentUser(res), 'test', idParam(req.params.id)) });
  });

  router.put('/tests/nodes/:id/reactions', (req, res) => {
    res.json({ reactions: toggleReaction(ctx, actorOf(req, res), currentUser(res), 'test', idParam(req.params.id), parse(reactionSchema, req.body).emoji) });
  });

  // --- Campagnes -----------------------------------------------------------------------------------------------------

  router.get('/tests/spaces/:id/campaigns', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ campaigns: listCampaigns(ctx, currentUser(res), spaceId) });
  });

  router.post('/tests/spaces/:id/campaigns', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'editor');
    const input = parse(testCampaignSchema, req.body);
    res.status(201).json(createCampaign(ctx, actorOf(req, res), currentUser(res), spaceId, input));
  });

  router.get('/tests/campaigns/:id', (req, res) => {
    const campaignId = idParam(req.params.id);
    requireCampaign(ctx, currentUser(res), campaignId);
    res.json(getCampaign(ctx, currentUser(res), campaignId));
  });

  router.patch('/tests/campaigns/:id', (req, res) => {
    const { row } = requireCampaign(ctx, currentUser(res), idParam(req.params.id), 'editor');
    res.json(updateCampaign(ctx, actorOf(req, res), currentUser(res), row, parse(testCampaignUpdateSchema, req.body)));
  });

  router.delete('/tests/campaigns/:id', (req, res) => {
    const { row } = requireCampaign(ctx, currentUser(res), idParam(req.params.id), 'editor');
    deleteCampaign(ctx, actorOf(req, res), row);
    res.json({ ok: true });
  });

  router.post('/tests/campaigns/:id/runs', (req, res) => {
    const { row } = requireCampaign(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const input = parse(testRunsSchema, req.body);
    res.status(201).json({ runs: addRuns(ctx, actorOf(req, res), row.space_id, row.id, input.nodeIds, input.assigneeId ?? null) });
  });

  router.get('/tests/deliveries/:id/campaigns', (req, res) => {
    requireTestsEnabled(ctx.db);
    res.json({ campaigns: campaignsOfDelivery(ctx, currentUser(res), idParam(req.params.id)) });
  });

  // --- Exécutions ----------------------------------------------------------------------------------------------------

  router.get('/tests/my-runs', (_req, res) => {
    requireTestsEnabled(ctx.db);
    res.json({ runs: myOpenRuns(ctx, currentUser(res)) });
  });

  router.get('/tests/nodes/:id/runs', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id));
    res.json({ runs: runsOfProcedure(ctx.db, node.id) });
  });

  /** Exécution sans campagne : passer une procédure seule. */
  router.post('/tests/nodes/:id/runs', (req, res) => {
    const { node } = requireProcedure(ctx, currentUser(res), idParam(req.params.id), 'editor');
    if (node.kind !== 'procedure') throw badRequest('Un modèle ne se passe pas : créez d’abord une procédure.');
    const input = parse(testRunSchema, req.body ?? {});
    const [run] = addRuns(ctx, actorOf(req, res), node.space_id, null, [node.id], input.assigneeId ?? null);
    res.status(201).json({ run });
  });

  router.get('/tests/runs/:id', (req, res) => {
    const { row } = requireRun(ctx, currentUser(res), idParam(req.params.id));
    res.json(getRun(ctx, row.id));
  });

  router.patch('/tests/runs/:id', (req, res) => {
    const { row } = requireRun(ctx, currentUser(res), idParam(req.params.id));
    spaceAccess(res, row.space_id, 'editor');
    res.json({ run: updateRun(ctx, actorOf(req, res), row, parse(testRunUpdateSchema, req.body)) });
  });

  router.delete('/tests/runs/:id', (req, res) => {
    const { row } = requireRun(ctx, currentUser(res), idParam(req.params.id));
    spaceAccess(res, row.space_id, 'editor');
    deleteRun(ctx, actorOf(req, res), row);
    res.json({ ok: true });
  });

  router.post('/tests/runs/:id/refresh', (req, res) => {
    const { row } = requireRun(ctx, currentUser(res), idParam(req.params.id));
    spaceAccess(res, row.space_id, 'editor');
    res.json(refreshRunProcedure(ctx, actorOf(req, res), row));
  });

  /** Résultat d'un item : éditrice de l'espace, ou testeuse assignée à l'exécution. */
  router.put('/tests/runs/:id/results/:itemId', (req, res) => {
    const { row } = requireRun(ctx, currentUser(res), idParam(req.params.id), true);
    const itemId = String(req.params.itemId);
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(itemId)) throw badRequest('Item invalide.');
    const input = parse(testResultSchema, req.body);
    res.json(
      setResult(ctx, actorOf(req, res), row, itemId, {
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
        ...(input.media !== undefined ? { media: input.media } : {}),
        ...(input.ticketIds !== undefined ? { ticketIds: input.ticketIds } : {}),
      }),
    );
  });

  return router;
}

/** Envoi d'une image, d'un GIF ou d'une vidéo dans un espace de tests : le corps EST le fichier (avant l'analyse JSON). */
export function testingUploadRouter(ctx: AppContext): Router {
  const router = express.Router();
  router.post('/tests/spaces/:id/assets', csrfGuard(ctx), requireAuth(ctx), express.raw({ type: () => true, limit: TEST_ASSET_LIMITS.bytes }), (req, res) => {
    const spaceId = idParam(req.params.id);
    const user = currentUser(res);
    // Un testeur assigné (lecteur) joint aussi ses captures : la lecture suffit, l'écriture se vérifie là où elles servent.
    // Une pièce jointe (`?kind=file`, tout type de fichier) est un ajout à une procédure : il faut pouvoir l'écrire.
    const files = req.query.kind === 'file';
    requireTestSpace(ctx, user, spaceId, files ? 'editor' : 'reader');
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest('Fichier vide.');
    res.status(201).json({ asset: storeTestAsset(ctx, actorOf(req, res), spaceId, decodedName(req.get(FILE_NAME_HEADER)), body, req.get('X-Media-Size'), { files }) });
  });

  const zipBody = express.raw({ type: () => true, limit: TEST_EXPORT.zipBytes });
  const archiveOf = (body: unknown): Buffer => {
    if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest('Fichier vide.');
    return body;
  };

  // Import d'une archive exportée (espace ou procédure) dans un espace existant, sous un dossier au choix.
  router.post('/tests/spaces/:id/import', csrfGuard(ctx), requireAuth(ctx), zipBody, (req, res) => {
    const spaceId = idParam(req.params.id);
    requireTestSpace(ctx, currentUser(res), spaceId, 'editor');
    const folder = typeof req.query.folder === 'string' ? req.query.folder : '';
    res.json(importTestArchive(ctx, actorOf(req, res), spaceId, archiveOf(req.body), folder));
  });

  // Nouvel espace tiré d'une archive : son nom et sa description viennent de l'export (ou du paramètre `name`).
  router.post('/tests/import', csrfGuard(ctx), requireAuth(ctx), zipBody, (req, res) => {
    requireTestsEnabled(ctx.db);
    const user = currentUser(res);
    requireGlobal(user, 'tests.create');
    const zip = archiveOf(req.body);
    const { content } = readTestArchive(zip);
    const asked = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    const name = (asked || String(content.space?.name ?? '').trim() || 'Espace importé').slice(0, TEST_LIMITS.nameMax);
    const description = String(content.space?.description ?? '').slice(0, TEST_LIMITS.descriptionMax);
    const space = createTestSpace(ctx, user, { name, description });
    const result = importTestArchive(ctx, actorOf(req, res), space.id, zip);
    res.status(201).json({ space: getTestSpace(ctx, user, space.id), ...result });
  });
  return router;
}

/** Une image, rien d'autre. */
const MEDIA_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'X-Content-Type-Options': 'nosniff',
};

/** Lecture des images et vidéos des espaces de tests : il faut voir l'espace. */
export function testingFilesRouter(ctx: AppContext): Router {
  const router = express.Router();
  router.get('/test-assets/:key', (req, res) => {
    const asset = testAssetByKey(ctx.db, String(req.params.key));
    if (!asset) throw notFound('Image introuvable.');
    requireTestSpace(ctx, currentUser(res), asset.spaceId);
    const file = testAssetFile(ctx, asset.key);
    if (!fs.existsSync(file)) throw notFound('Image introuvable.');
    const cache = 'private, max-age=31536000, immutable';
    if (asset.mime === 'application/pdf') {
      // Un PDF s'ouvre dans le lecteur du navigateur (qui ne marche pas dans un bac à sable).
      res.set({ 'Content-Type': 'application/pdf', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': cache, 'Content-Disposition': contentDisposition(asset.name, true) });
    } else if (asset.mime.startsWith('image/') || asset.mime.startsWith('video/')) {
      res.set({ ...MEDIA_HEADERS, 'Content-Type': asset.mime, 'Cache-Control': cache, 'Content-Disposition': contentDisposition(asset.name, true) });
    } else {
      // Toute autre pièce jointe se télécharge, sans jamais s'afficher dans la page.
      res.set({ ...MEDIA_HEADERS, 'Content-Type': 'application/octet-stream', 'Cache-Control': cache, 'Content-Disposition': contentDisposition(asset.name, false) });
    }
    res.sendFile(path.resolve(file));
  });
  return router;
}
