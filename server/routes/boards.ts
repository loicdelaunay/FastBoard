import express, { type Response, type Router } from 'express';
import { boardPreviewSvg } from '../../shared/boardPreview.ts';
import type { DocRole } from '../../shared/docs.ts';
import type { AppContext } from '../context.ts';
import {
  boardHistory,
  boardNodeDTO,
  boardVersion,
  boardsEnabled,
  createBoardNode,
  createBoardSpace,
  deleteBoardNode,
  deleteBoardSpace,
  duplicateBoard,
  forkBoardVersion,
  getBoardSpace,
  listBoardMembers,
  listBoardNodes,
  listBoardSpaces,
  listBoardTrash,
  moveBoardNode,
  moveBoardNodesToSpace,
  patchBoardElements,
  readBoardElements,
  removeBoardMember,
  requireBoard,
  requireBoardNode,
  requireBoardSpace,
  requireBoardsEnabled,
  restoreBoardNode,
  restoreBoardVersion,
  searchBoards,
  setBoardMember,
  setBoardsEnabled,
  updateBoardSpace,
  writeBoardElements,
} from '../boards/store.ts';
import { addIcon, deleteAsset, deleteIcon, listAssets, listIcons, previewResources, requireAsset } from '../boards/assets.ts';
import { boardLinks } from '../boards/links.ts';
import { getBoardShare, removeBoardShare, saveBoardShare } from '../boards/shares.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { recordTemplateVersion, templateVersion } from '../boards/templateVersions.ts';
import { actorOf, currentUser, sessionOnly } from '../http/middleware.ts';
import {
  boardElementsPatchSchema,
  boardElementsSchema,
  boardForkSchema,
  boardIconSchema,
  boardMemberRoleSchema,
  boardMemberSchema,
  boardMoveSchema,
  boardNodeSchema,
  boardSearchSchema,
  boardSettingsSchema,
  boardShareSchema,
  boardSpaceSchema,
  boardSpaceUpdateSchema,
  spaceGroupSchema,
  spaceMoveSchema,
  tagSearchSchema,
  templateVersionQuerySchema,
  versionTagSchema,
  versionTagUpdateSchema,
  reactionSchema,
} from '../http/schemas.ts';
import { idParam, parse } from '../http/validate.ts';
import { requireGlobal } from '../services/access.ts';
import { listSpaceGroups } from '../services/groupRows.ts';
import { removeSpaceGroup, setSpaceGroup } from '../services/groups.ts';
import { appInfo } from '../services/appSettings.ts';
import { forgetRagSources, setRagScope } from '../rag/index.ts';
import { boardVersionImage, removeBoardVersionImage, searchBoardTags, tagBoardVersion } from '../boards/tags.ts';
import { contentDisposition } from '../services/attachments.ts';
import { readReactions, toggleReaction } from '../services/reactions.ts';
import { versionFromQuery } from '../../shared/citations.ts';

/** Tableaux blancs : espaces, membres, arbre de dossiers et de tableaux, éléments et aperçus. */
export function boardsRouter(ctx: AppContext): Router {
  const router = express.Router();

  const spaceAccess = (res: Response, spaceId: number, minimum: DocRole = 'reader') => requireBoardSpace(ctx, currentUser(res), spaceId, minimum);
  const nodeAccess = (res: Response, nodeId: number, minimum: DocRole = 'reader') => {
    const node = requireBoardNode(ctx.db, nodeId);
    const role = requireBoardSpace(ctx, currentUser(res), node.space_id, minimum);
    return { node, role };
  };

  // --- Images des espaces et icônes ------------------------------------------------------------------------------------

  router.get('/boards/spaces/:id/assets', (req, res) => {
    requireBoardsEnabled(ctx.db);
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ assets: listAssets(ctx.db, spaceId) });
  });

  router.delete('/boards/assets/:id', (req, res) => {
    const asset = requireAsset(ctx.db, idParam(req.params.id));
    spaceAccess(res, asset.spaceId, 'editor');
    deleteAsset(ctx, asset);
    res.json({ ok: true });
  });

  router.get('/boards/icons', (_req, res) => {
    requireBoardsEnabled(ctx.db);
    res.json({ icons: listIcons(ctx.db) });
  });

  router.post('/admin/board-icons', (req, res) => {
    requireGlobal(currentUser(res), 'boards.manage');
    const input = parse(boardIconSchema, req.body);
    res.status(201).json({ icon: addIcon(ctx, actorOf(req, res), input.name, input.svg) });
  });

  router.delete('/admin/board-icons/:id', (req, res) => {
    requireGlobal(currentUser(res), 'boards.manage');
    deleteIcon(ctx.db, idParam(req.params.id));
    res.json({ ok: true });
  });

  // --- Administration ------------------------------------------------------------------------------------------------

  router.get('/admin/boards', sessionOnly(), (_req, res) => {
    requireGlobal(currentUser(res), 'boards.manage');
    const stats = ctx.db.get<{ spaces: number; boards: number }>("SELECT (SELECT COUNT(*) FROM board_spaces) AS spaces, COUNT(*) AS boards FROM board_nodes WHERE kind = 'board' AND deleted_at IS NULL");
    res.json({ enabled: boardsEnabled(ctx.db), spaces: stats?.spaces ?? 0, boards: stats?.boards ?? 0 });
  });

  router.put('/admin/boards', sessionOnly(), (req, res) => {
    const user = currentUser(res);
    requireGlobal(user, 'boards.manage');
    const { enabled } = parse(boardSettingsSchema, req.body);
    setBoardsEnabled(ctx.db, enabled);
    if (!enabled) ctx.boardRooms.closeAllSpaces();
    ctx.logger.info('admin', `Tableaux blancs ${enabled ? 'activés' : 'désactivés'}`, undefined, user.id, res.locals.requestId as string);
    const app = appInfo(ctx.db);
    ctx.hub.broadcast({ t: 'app', app });
    res.json({ enabled, app });
  });

  // --- Espaces -------------------------------------------------------------------------------------------------------

  router.get('/boards/spaces', (_req, res) => {
    requireBoardsEnabled(ctx.db);
    res.json({ spaces: listBoardSpaces(ctx, currentUser(res)) });
  });

  router.post('/boards/spaces', (req, res) => {
    requireBoardsEnabled(ctx.db);
    const user = currentUser(res);
    requireGlobal(user, 'boards.create');
    res.status(201).json({ space: createBoardSpace(ctx, user, parse(boardSpaceSchema, req.body)) });
  });

  router.get('/boards/spaces/:id', (req, res) => {
    const spaceId = idParam(req.params.id);
    const role = spaceAccess(res, spaceId);
    res.json({ space: getBoardSpace(ctx, currentUser(res), spaceId), role, nodes: listBoardNodes(ctx.db, spaceId), members: listBoardMembers(ctx.db, spaceId), groups: listSpaceGroups(ctx.db, 'board_space_groups', spaceId) });
  });

  router.patch('/boards/spaces/:id', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    const input = parse(boardSpaceUpdateSchema, req.body);
    if (input.rag !== undefined) setRagScope(ctx, 'boards', spaceId, input.rag, currentUser(res).id);
    res.json({ space: updateBoardSpace(ctx, currentUser(res), spaceId, input) });
  });

  router.delete('/boards/spaces/:id', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    deleteBoardSpace(ctx, currentUser(res), spaceId);
    res.json({ ok: true });
  });

  // --- Membres -------------------------------------------------------------------------------------------------------

  router.get('/boards/spaces/:id/members', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ members: listBoardMembers(ctx.db, spaceId) });
  });

  router.post('/boards/spaces/:id/members', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    const { userId, role } = parse(boardMemberSchema, req.body);
    res.json({ members: setBoardMember(ctx, spaceId, userId, role) });
  });

  router.put('/boards/spaces/:id/members/:userId', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    res.json({ members: setBoardMember(ctx, spaceId, idParam(req.params.userId), parse(boardMemberRoleSchema, req.body).role) });
  });

  router.delete('/boards/spaces/:id/members/:userId', (req, res) => {
    const spaceId = idParam(req.params.id);
    const userId = idParam(req.params.userId);
    // Chacun peut quitter un espace ; retirer quelqu'un d'autre est réservé aux propriétaires.
    spaceAccess(res, spaceId, userId === currentUser(res).id ? 'reader' : 'owner');
    res.json({ members: removeBoardMember(ctx, spaceId, userId) });
  });

  // Groupes : leurs membres ont accès à l'espace avec le rôle du groupe (lecteur ou éditeur).
  router.put('/boards/spaces/:id/groups/:groupId', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    setSpaceGroup(ctx, actorOf(req, res), 'boards', spaceId, idParam(req.params.groupId), parse(spaceGroupSchema, req.body).role);
    res.json({ groups: listSpaceGroups(ctx.db, 'board_space_groups', spaceId) });
  });

  router.delete('/boards/spaces/:id/groups/:groupId', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'owner');
    removeSpaceGroup(ctx, actorOf(req, res), 'boards', spaceId, idParam(req.params.groupId));
    res.json({ groups: listSpaceGroups(ctx.db, 'board_space_groups', spaceId) });
  });

  // --- Arbre ---------------------------------------------------------------------------------------------------------

  router.post('/boards/spaces/:id/nodes', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId, 'editor');
    const input = parse(boardNodeSchema, req.body);
    res.status(201).json({ node: createBoardNode(ctx, actorOf(req, res), spaceId, input) });
  });

  router.get('/boards/spaces/:id/trash', (req, res) => {
    const spaceId = idParam(req.params.id);
    spaceAccess(res, spaceId);
    res.json({ nodes: listBoardTrash(ctx.db, spaceId) });
  });

  // Vers un autre espace : éditeur des deux côtés. Ce qui part quitte aussitôt l'index du RAG de l'ancien espace.
  router.post('/boards/nodes/move', (req, res) => {
    const input = parse(spaceMoveSchema, req.body);
    for (const nodeId of new Set(input.nodeIds)) nodeAccess(res, nodeId, 'editor');
    requireBoardSpace(ctx, currentUser(res), input.spaceId, 'editor');
    const { nodes, movedIds } = moveBoardNodesToSpace(ctx, actorOf(req, res), input.nodeIds, input.spaceId, input.folder);
    forgetRagSources(ctx, 'board', movedIds);
    res.json({ nodes });
  });

  router.patch('/boards/nodes/:id', (req, res) => {
    const nodeId = idParam(req.params.id);
    nodeAccess(res, nodeId, 'editor');
    res.json({ node: moveBoardNode(ctx, actorOf(req, res), nodeId, parse(boardMoveSchema, req.body).path) });
  });

  router.delete('/boards/nodes/:id', (req, res) => {
    const nodeId = idParam(req.params.id);
    nodeAccess(res, nodeId, 'editor');
    deleteBoardNode(ctx, actorOf(req, res), nodeId);
    res.json({ ok: true });
  });

  router.post('/boards/nodes/:id/restore', (req, res) => {
    const nodeId = idParam(req.params.id);
    nodeAccess(res, nodeId, 'editor');
    res.json({ node: restoreBoardNode(ctx, actorOf(req, res), nodeId) });
  });

  router.post('/boards/nodes/:id/duplicate', (req, res) => {
    const nodeId = idParam(req.params.id);
    const { node } = nodeAccess(res, nodeId, 'editor');
    if (node.kind !== 'board' || node.deleted_at) throw badRequest('Seul un tableau se duplique.');
    res.status(201).json({ node: duplicateBoard(ctx, actorOf(req, res), nodeId) });
  });

  // --- Contenu -------------------------------------------------------------------------------------------------------

  router.get('/boards/search', (req, res) => {
    const { q, limit } = parse(boardSearchSchema, req.query);
    res.json({ boards: searchBoards(ctx, currentUser(res), q, limit) });
  });

  router.get('/boards/nodes/:id', (req, res) => {
    const found = requireBoard(ctx, currentUser(res), idParam(req.params.id));
    let { node } = found;
    // Un modèle se lit pour en poser des copies, qui retiennent sa version : ce qui est en cours d'édition s'enregistre
    // d'abord (la version dit alors exactement ce contenu), et le contenu remis sous cette version est noté.
    if (node.kind === 'template') {
      ctx.boardRooms.save(node.id);
      node = requireBoardNode(ctx.db, node.id);
    }
    const elements = readBoardElements(ctx, node);
    if (node.kind === 'template') recordTemplateVersion(ctx.db, node.id, node.updated_at, elements);
    const space = getBoardSpace(ctx, currentUser(res), node.space_id);
    res.json({ node: boardNodeDTO(node), space: { id: space.id, name: space.name }, role: found.role, elements });
  });

  router.get('/boards/nodes/:id/template-base', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id));
    if (node.kind !== 'template') throw badRequest('Ce tableau n’est pas un modèle.');
    const found = templateVersion(ctx.db, node.id, parse(templateVersionQuerySchema, req.query).v);
    if (!found) throw notFound('Cette version du modèle n’est plus connue.');
    res.json(found);
  });

  router.put('/boards/nodes/:id/elements', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const elements = writeBoardElements(ctx, actorOf(req, res), node, parse(boardElementsSchema, req.body).elements);
    res.json({ count: elements.length });
  });

  // --- Historique d'un tableau ---------------------------------------------------------------------------------------

  router.get('/boards/nodes/:id/versions', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id));
    res.json(boardHistory(ctx, node));
  });

  router.get('/boards/nodes/:id/versions/:versionId', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id));
    res.json(boardVersion(ctx, node, idParam(req.params.versionId)));
  });

  router.post('/boards/nodes/:id/versions/:versionId/restore', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const elements = restoreBoardVersion(ctx, actorOf(req, res), node, idParam(req.params.versionId));
    res.json({ count: elements.length });
  });

  // --- Étiquettes de versions ------------------------------------------------------------------------------------------

  router.post('/boards/nodes/:id/tags', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const input = parse(versionTagSchema, req.body);
    res.status(201).json({ version: tagBoardVersion(ctx, actorOf(req, res), node, input.versionId ?? null, input.name) });
  });

  router.put('/boards/nodes/:id/versions/:versionId/tag', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    res.json({ version: tagBoardVersion(ctx, actorOf(req, res), node, idParam(req.params.versionId), parse(versionTagUpdateSchema, req.body).name) });
  });

  // Image (SVG ou WebP) gardée avec une version étiquetée (envoyée par `PUT …/image`, voir `boardUploadRouter`).
  router.get('/boards/nodes/:id/versions/:versionId/image', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id));
    const image = boardVersionImage(ctx, node, idParam(req.params.versionId));
    if (!image) throw notFound('Cette version n’a pas d’image.');
    res.set({
      'Content-Type': image.mime,
      // Un SVG ouvert seul n'exécute rien et ne charge que ce qu'il intègre (images et polices en `data:`).
      'Content-Security-Policy': "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-cache',
      'Content-Disposition': contentDisposition(image.name, req.query.download === undefined),
    });
    res.send(image.data);
  });

  router.delete('/boards/nodes/:id/versions/:versionId/image', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    res.json({ version: removeBoardVersionImage(ctx, actorOf(req, res), node, idParam(req.params.versionId)) });
  });

  router.get('/boards/tags', (req, res) => {
    requireBoardsEnabled(ctx.db);
    res.json({ tags: searchBoardTags(ctx, currentUser(res), parse(tagSearchSchema, req.query).q) });
  });

  router.post('/boards/nodes/:id/versions/:versionId/fork', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    res.status(201).json({ node: forkBoardVersion(ctx, actorOf(req, res), node, idParam(req.params.versionId), parse(boardForkSchema, req.body ?? {}).name) });
  });

  // --- Partage d'un tableau (propriétaires de l'espace) -------------------------------------------------------------

  /** Un modèle ne se partage pas : on partage les tableaux qui l'utilisent. */
  const shareable = (node: { kind: string }) => {
    if (node.kind !== 'board') throw badRequest('Seul un tableau se partage.');
  };

  router.get('/boards/nodes/:id/share', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'owner');
    shareable(node);
    res.json({ share: getBoardShare(ctx.db, node.id) });
  });

  router.put('/boards/nodes/:id/share', async (req, res) => {
    const user = currentUser(res);
    const { node } = requireBoard(ctx, user, idParam(req.params.id), 'owner');
    shareable(node);
    res.json({ share: await saveBoardShare(ctx, user.id, node.id, parse(boardShareSchema, req.body)) });
    ctx.boardRooms.publishTree(node.space_id);
  });

  router.delete('/boards/nodes/:id/share', (req, res) => {
    const user = currentUser(res);
    const { node } = requireBoard(ctx, user, idParam(req.params.id), 'owner');
    removeBoardShare(ctx, user.id, node.id);
    ctx.boardRooms.publishTree(node.space_id);
    res.json({ ok: true });
  });

  /** Ajoute, remplace ou retire des éléments sans toucher aux autres. */
  router.patch('/boards/nodes/:id/elements', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id), 'editor');
    const input = parse(boardElementsPatchSchema, req.body);
    res.json({ count: patchBoardElements(ctx, actorOf(req, res), node, input.upsert, input.remove).length });
  });

  /** Ce qui cite le tableau, et ce qu'il montre. */
  router.get('/boards/nodes/:id/links', (req, res) => {
    const user = currentUser(res);
    const { node } = requireBoard(ctx, user, idParam(req.params.id));
    res.json(boardLinks(ctx, user, node));
  });

  router.get('/boards/nodes/:id/reactions', (req, res) => {
    res.json({ reactions: readReactions(ctx, currentUser(res), 'board', idParam(req.params.id)) });
  });

  router.put('/boards/nodes/:id/reactions', (req, res) => {
    res.json({ reactions: toggleReaction(ctx, actorOf(req, res), currentUser(res), 'board', idParam(req.params.id), parse(reactionSchema, req.body).emoji) });
  });

  router.get('/boards/nodes/:id/preview', (req, res) => {
    const { node } = requireBoard(ctx, currentUser(res), idParam(req.params.id));
    // Une version de l'historique (mention d'une version étiquetée), sinon l'état actuel.
    const version = versionFromQuery(req.query.version);
    const elements = version === null ? readBoardElements(ctx, node) : boardVersion(ctx, node, version).elements;
    const width = Math.min(2048, Math.max(120, Number(req.query.width) || 640));
    // Une zone du tableau (x, y, w, h dans ses coordonnées) : ce que l'assistant regarde de près.
    const [x, y, w, h] = ['x', 'y', 'w', 'h'].map((key) => Number(req.query[key]));
    const region = [x, y, w, h].every((value) => Number.isFinite(value)) && w! > 0 && h! > 0 && w! <= 100_000 && h! <= 100_000 ? { x: x!, y: y!, w: w!, h: h! } : undefined;
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    // Une image, rien d'autre : pas de script, pas de ressource externe.
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.send(boardPreviewSvg(elements, { maxWidth: width, dark: req.query.theme === 'dark', ...(region ? { region } : {}), ...previewResources(ctx) }));
  });

  return router;
}
