import { BOARD_VERSION_IMAGE, boardTitle, type BoardVersionDTO } from '../../shared/boards.ts';
import { sniffImageMime } from '../../shared/attachments.ts';
import { cleanTagName, VERSION_TAG_LIMITS, type VersionTagHitDTO } from '../../shared/versionTags.ts';
import type { Actor, AppContext } from '../context.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';
import type { AuthUser } from '../services/access.ts';
import { foldText } from '../services/tickets.ts';
import { boardsEnabled, listBoardSpaces, readBoardElements, type BoardNodeRow } from './store.ts';
import { checkRenderedSvg, freezeBoardFiles, looksLikeSvg, thawBoardFiles } from './assets.ts';
import { collectFrozen, freezeBytes, readFrozen } from '../services/frozenFiles.ts';
import { boardVersionById, currentBoardVersion, readBoardVersion, setBoardVersionTag } from './versions.ts';

/**
 * Étiquettes des versions d'un tableau blanc : comme pour les notes, une version nommée reste dans l'historique, se cite
 * avec `@[Architecture · v2](board:7#v:88)` et s'ouvre dans le mode Historique (lecture seule, copie possible).
 */
export function tagBoardVersion(ctx: AppContext, actor: Actor, node: BoardNodeRow, versionId: number | null, rawName: string | null): BoardVersionDTO {
  const name = rawName === null ? null : cleanTagName(rawName);
  if (versionId === null && name === null) throw badRequest('Donnez un nom à l’étiquette.');
  let id = versionId;
  if (id === null) {
    const elements = readBoardElements(ctx, node);
    id = currentBoardVersion(ctx.db, node.id, JSON.stringify(elements), elements.length, actor.userId);
  }
  const before = boardVersionById(ctx.db, node.id, id);
  if (!before) throw notFound('Version introuvable.');
  if (!setBoardVersionTag(ctx.db, node.id, id, name, actor.userId)) throw conflict('Une autre version porte déjà cette étiquette.');
  // Une version qui reçoit une étiquette fige ses images et ses icônes ajoutées ; sans étiquette, elle les rend.
  if (name !== null && before.tag === null) freezeBoardFiles(ctx, id, readBoardVersion(ctx.db, node.id, id)?.elements ?? []);
  else if (name === null && before.tag !== null) thawBoardFiles(ctx, id);
  ctx.logger.info('boards', name ? `Version étiquetée « ${name} » : ${node.path}` : `Étiquette retirée : ${node.path}`, { boardId: node.id, versionId: id }, actor.userId);
  return boardVersionById(ctx.db, node.id, id)!;
}

// --- Image d'une version étiquetée ---------------------------------------------------------------------------------------

/** La version étiquetée `versionId` du tableau, sinon une erreur claire. */
function requireTaggedVersion(ctx: AppContext, node: BoardNodeRow, versionId: number): BoardVersionDTO & { tag: string } {
  const version = boardVersionById(ctx.db, node.id, versionId);
  if (!version) throw notFound('Version introuvable.');
  if (!version.tag) throw badRequest('Seule une version étiquetée garde une image.');
  return version as BoardVersionDTO & { tag: string };
}

/** Type de l'image d'une version d'après son contenu : un WebP, ou un SVG sans rien d'exécutable. */
function versionImageMime(data: Buffer): string {
  if (sniffImageMime(data.subarray(0, 16)) === 'image/webp') return BOARD_VERSION_IMAGE.mimes.webp;
  const text = data.toString('utf8');
  if (!looksLikeSvg(text)) throw badRequest('L’image d’une version doit être un SVG ou un WebP.');
  checkRenderedSvg(text);
  return BOARD_VERSION_IMAGE.mimes.svg;
}

/**
 * Garde avec une version étiquetée son image, en SVG (par défaut, net à tout zoom) ou en WebP : le tableau tel qu'il était
 * dessiné, dessiné par l'interface (le serveur ne dessine pas), au cas où une version future de FastBoard ne le
 * dessinerait plus de la même façon. L'image est figée comme les autres fichiers de la version (`uploads/frozen`) et part
 * avec l'étiquette. Une nouvelle image remplace l'ancienne.
 */
export function setBoardVersionImage(ctx: AppContext, actor: Actor, node: BoardNodeRow, versionId: number, data: Buffer): BoardVersionDTO {
  const version = requireTaggedVersion(ctx, node, versionId);
  if (data.length === 0) throw badRequest('Fichier vide.');
  const hash = freezeBytes(ctx, data, versionImageMime(data));
  const replaced = ctx.db.get<{ hash: string }>('SELECT hash FROM board_version_files WHERE version_id = ? AND ref = ?', versionId, BOARD_VERSION_IMAGE.ref);
  ctx.db.run(
    'INSERT INTO board_version_files (version_id, ref, name, hash) VALUES (?, ?, ?, ?) ON CONFLICT (version_id, ref) DO UPDATE SET hash = excluded.hash',
    versionId,
    BOARD_VERSION_IMAGE.ref,
    '',
    hash,
  );
  if (replaced && replaced.hash !== hash) collectFrozen(ctx);
  ctx.logger.info('boards', `Image gardée avec l’étiquette « ${version.tag} » : ${node.path}`, { boardId: node.id, versionId, bytes: data.length }, actor.userId);
  return boardVersionById(ctx.db, node.id, versionId)!;
}

/** Retire l'image d'une version étiquetée (l'étiquette et l'état restent). */
export function removeBoardVersionImage(ctx: AppContext, actor: Actor, node: BoardNodeRow, versionId: number): BoardVersionDTO {
  const version = requireTaggedVersion(ctx, node, versionId);
  if (ctx.db.run('DELETE FROM board_version_files WHERE version_id = ? AND ref = ?', versionId, BOARD_VERSION_IMAGE.ref).changes) {
    collectFrozen(ctx);
    ctx.logger.info('boards', `Image retirée de l’étiquette « ${version.tag} » : ${node.path}`, { boardId: node.id, versionId }, actor.userId);
  }
  return boardVersionById(ctx.db, node.id, versionId)!;
}

/** L'image d'une version étiquetée, son type et son nom de fichier (« Tableau · v2.svg »), ou `null` s'il n'y en a pas. */
export function boardVersionImage(ctx: AppContext, node: BoardNodeRow, versionId: number): { data: Buffer; mime: string; name: string } | null {
  const version = boardVersionById(ctx.db, node.id, versionId);
  if (!version?.tag || !version.image) return null;
  const row = ctx.db.get<{ hash: string }>('SELECT hash FROM board_version_files WHERE version_id = ? AND ref = ?', versionId, BOARD_VERSION_IMAGE.ref);
  const frozen = row ? readFrozen(ctx, row.hash) : null;
  if (!frozen) return null;
  const name = `${boardTitle(node.path)} · ${version.tag}.${version.image.format}`.replace(/[\\/:*?"<>|]+/g, ' ');
  return { data: frozen.data, mime: frozen.mime, name };
}

/** Étiquettes des tableaux des espaces de la personne, par leur nom ou celui du tableau (`@`). */
export function searchBoardTags(ctx: AppContext, user: AuthUser, query: string): VersionTagHitDTO[] {
  if (!boardsEnabled(ctx.db)) return [];
  const spaces = new Map(listBoardSpaces(ctx, user).map((space) => [space.id, space.name]));
  if (!spaces.size) return [];
  const words = foldText(query).split(/\s+/).filter(Boolean);
  const rows = ctx.db.all<{ id: number; board_id: number; tag: string; created_at: string; path: string; space_id: number }>(
    `SELECT v.id, v.board_id, v.tag, v.created_at, n.path, n.space_id FROM board_versions v JOIN board_nodes n ON n.id = v.board_id
      WHERE v.tag IS NOT NULL AND n.deleted_at IS NULL ORDER BY v.tagged_at DESC`,
  );
  const hits: VersionTagHitDTO[] = [];
  for (const row of rows) {
    const spaceName = spaces.get(row.space_id);
    if (spaceName === undefined) continue;
    const title = boardTitle(row.path);
    if (!words.every((word) => foldText(`${row.tag} ${title}`).includes(word))) continue;
    hits.push({ kind: 'board', id: row.board_id, versionId: row.id, tag: row.tag, title, spaceName, createdAt: row.created_at });
    if (hits.length >= VERSION_TAG_LIMITS.searchResults) break;
  }
  return hits;
}
