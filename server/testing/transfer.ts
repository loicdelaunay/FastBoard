import fs from 'node:fs';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { APP_VERSION } from '../../shared/changelog.ts';
import { normalizeDocPath } from '../../shared/docs.ts';
import {
  itemNumbers,
  mapProcedureTexts,
  procedureAssets,
  procedureMarkdown,
  sanitizeProcedure,
  TEST_ASSET_LINK,
  TEST_EXPORT,
  TEST_NODE_KINDS,
  testAssetUrl,
  testTitle,
  type TestExportFile,
  type TestImportResultDTO,
  type TestMedia,
  type TestNodeDTO,
  type TestNodeKind,
  type TestProcedure,
} from '../../shared/testing.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso } from '../db/database.ts';
import { badRequest } from '../http/errors.ts';
import type { AuthUser } from '../services/access.ts';
import { testAssetByKey, testAssetFile, storeTestAsset } from './assets.ts';
import { getCampaign, getRun, listCampaigns } from './campaigns.ts';
import { createTestNode, freeTestPath, getTestSpace, listTestNodes, readProcedure, requireTestNode } from './store.ts';

/**
 * Export et import d'un espace de tests ou d'une procédure. L'archive .zip contient `fastboard-tests.json` (procédures,
 * dossiers, modèles et, pour un espace, ses campagnes), les images dans `images/`, et chaque procédure en Markdown dans
 * `procedures/`. L'import recrée les dossiers, procédures et modèles avec leurs images, sous de nouveaux noms en cas de
 * doublon ; les mentions vers d'autres éléments gardent leurs identifiants d'origine.
 */

/** Extension d'un fichier selon son type (le nom d'origine peut ne pas en avoir). */
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/ogg': 'ogv',
  'video/quicktime': 'mov',
  'application/pdf': 'pdf',
};

/** Nom de fichier sûr pour l'archive (Markdown) : les segments du chemin, sans caractère interdit. */
const safeSegment = (segment: string): string => segment.replace(/[<>:"\\|?*\u0000-\u001f]/g, '_').slice(0, 120) || '_';

/** Images et vidéos citées, lues sur le disque : leur description pour le JSON et leurs octets par chemin d'archive. */
function collectAssets(ctx: AppContext, keys: Iterable<string>): { list: TestExportFile['assets']; data: Map<string, Uint8Array> } {
  const list: TestExportFile['assets'] = [];
  const data = new Map<string, Uint8Array>();
  for (const key of new Set(keys)) {
    const asset = testAssetByKey(ctx.db, key);
    if (!asset) continue;
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(testAssetFile(ctx, key));
    } catch {
      continue;
    }
    // Une pièce jointe garde son extension d'origine (.xlsx, .csv…).
    const extension = EXTENSIONS[asset.mime] ?? /\.([A-Za-z0-9]{1,8})$/.exec(asset.name)?.[1]?.toLowerCase() ?? 'bin';
    const file = `${asset.mime.startsWith('image/') || asset.mime.startsWith('video/') ? 'images' : 'files'}/${key}.${extension}`;
    data.set(file, new Uint8Array(bytes));
    list.push({ key, file, name: asset.name, mime: asset.mime, width: asset.width, height: asset.height, size: asset.size });
  }
  return { list, data };
}

/** Export prêt à écrire : le JSON et les octets des images, par chemin dans l'archive. */
export interface TestExportBundle {
  content: TestExportFile;
  files: Map<string, Uint8Array>;
}

/**
 * Entrées de l'archive : `fastboard-tests.json`, les images (rangées telles quelles : déjà compressées) et chaque
 * procédure en Markdown, pour la lire sans FastBoard.
 */
export function testExportEntries(content: TestExportFile, files: ReadonlyMap<string, Uint8Array>, mtime?: Date): Zippable {
  const entries: Zippable = {};
  entries[TEST_EXPORT.file] = [strToU8(JSON.stringify(content, null, 2)), { level: 6, ...(mtime ? { mtime } : {}) }];
  for (const asset of content.assets) {
    const data = files.get(asset.file);
    if (data) entries[asset.file] = [data, { level: 0, ...(mtime ? { mtime } : {}) }];
  }
  for (const node of content.nodes) {
    if (node.kind !== 'procedure' || !node.procedure) continue;
    entries[`procedures/${node.path.split('/').map(safeSegment).join('/')}.md`] = [strToU8(procedureMarkdown(testTitle(node.path), node.procedure, true)), { level: 6, ...(mtime ? { mtime } : {}) }];
  }
  return entries;
}

export const zipTestExport = (bundle: TestExportBundle): Buffer => Buffer.from(zipSync(testExportEntries(bundle.content, bundle.files)));

const header = (scope: TestExportFile['scope'], space: { name: string; description: string }): Omit<TestExportFile, 'nodes' | 'assets'> => ({
  format: TEST_EXPORT.format,
  version: TEST_EXPORT.version,
  app: APP_VERSION,
  exportedAt: nowIso(),
  scope,
  space,
});

/** Une procédure (ou un modèle) et ses images. */
export function buildTestProcedureExport(ctx: AppContext, user: AuthUser, nodeId: number): TestExportBundle {
  const node = requireTestNode(ctx.db, nodeId);
  const space = getTestSpace(ctx, user, node.space_id);
  const doc = readProcedure(ctx.db, nodeId);
  const assets = collectAssets(ctx, procedureAssets(doc));
  return {
    content: { ...header('procedure', { name: space.name, description: space.description }), nodes: [{ path: node.path, kind: node.kind, updatedAt: node.updated_at, procedure: doc }], assets: assets.list },
    files: assets.data,
  };
}

/** Tout un espace : dossiers, procédures, modèles, images, et ses campagnes avec leurs résultats (pour mémoire). */
export function buildTestSpaceExport(ctx: AppContext, user: AuthUser, spaceId: number): TestExportBundle {
  const space = getTestSpace(ctx, user, spaceId);
  const nodes = listTestNodes(ctx.db, spaceId);
  const docs = new Map(nodes.filter((node) => node.kind !== 'folder').map((node) => [node.id, readProcedure(ctx.db, node.id)]));
  const names = new Map(ctx.db.all<{ id: number; name: string }>('SELECT id, name FROM users').map((row) => [row.id, row.name]));
  const nameOf = (id: number | null): string | null => (id === null ? null : (names.get(id) ?? null));
  const keys = [...docs.values()].flatMap(procedureAssets);

  const campaigns: NonNullable<TestExportFile['campaigns']> = listCampaigns(ctx, user, spaceId).map((campaign) => {
    const { runs } = getCampaign(ctx, user, campaign.id);
    return {
      name: campaign.name,
      description: campaign.description,
      version: campaign.version,
      status: campaign.status,
      delivery: campaign.delivery?.name ?? null,
      startsOn: campaign.startsOn,
      endsOn: campaign.endsOn,
      runs: runs.map((run) => {
        const detail = getRun(ctx, run.id);
        const numbers = itemNumbers(detail.procedure);
        return {
          procedure: run.title,
          assignee: nameOf(run.assigneeId),
          status: run.status,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          results: detail.results.map((result) => {
            keys.push(...result.media.map((media) => media.asset));
            return { item: numbers.get(result.itemId) ?? '', itemId: result.itemId, status: result.status, comment: result.comment, by: nameOf(result.userId), at: result.updatedAt, media: result.media.map((media) => media.asset) };
          }),
        };
      }),
    };
  });

  const assets = collectAssets(ctx, keys);
  return {
    content: {
      ...header('space', { name: space.name, description: space.description }),
      nodes: nodes.map((node) => ({ path: node.path, kind: node.kind, updatedAt: node.updatedAt, ...(docs.has(node.id) ? { procedure: docs.get(node.id)! } : {}) })),
      assets: assets.list,
      campaigns,
    },
    files: assets.data,
  };
}

/** Lit une archive exportée : le JSON (à la racine ou dans un seul dossier englobant) et les fichiers. */
export function readTestArchive(zip: Buffer): { content: TestExportFile; file: (path: string) => Uint8Array | undefined } {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(zip.buffer, zip.byteOffset, zip.byteLength));
  } catch {
    throw badRequest('Archive illisible : choisissez un fichier .zip exporté depuis FastBoard.');
  }
  const jsonPath = Object.keys(entries).find((name) => name === TEST_EXPORT.file || name.endsWith(`/${TEST_EXPORT.file}`));
  if (!jsonPath) throw badRequest(`Archive sans ${TEST_EXPORT.file} : ce n’est pas un export de tests FastBoard.`);
  const prefix = jsonPath.slice(0, jsonPath.length - TEST_EXPORT.file.length);
  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(entries[jsonPath]!));
  } catch {
    throw badRequest(`${TEST_EXPORT.file} n’est pas un JSON valide.`);
  }
  const content = parsed as Partial<TestExportFile> | null;
  if (!content || content.format !== TEST_EXPORT.format || !Array.isArray(content.nodes)) throw badRequest('Ce JSON n’est pas un export de tests FastBoard.');
  if (typeof content.version === 'number' && content.version > TEST_EXPORT.version) throw badRequest('Cet export vient d’une version plus récente de FastBoard : mettez-la à jour pour l’importer.');
  return { content: content as TestExportFile, file: (path) => entries[`${prefix}${path}`] };
}

/** Reprend une archive dans un espace, sous `folder` (vide : à la racine). Les modèles restent à la racine des modèles. */
export function importTestArchive(ctx: AppContext, actor: Actor, spaceId: number, zip: Buffer, rawFolder = ''): TestImportResultDTO {
  const { content, file } = readTestArchive(zip);
  return importTestContent(ctx, actor, spaceId, content, file, rawFolder);
}

/** Reprend un export déjà lu (archive, étiquette d'espace) : `file` rend les octets d'une image par son chemin d'archive. */
export function importTestContent(ctx: AppContext, actor: Actor, spaceId: number, content: TestExportFile, file: (path: string) => Uint8Array | undefined, rawFolder = ''): TestImportResultDTO {
  const folder = rawFolder ? normalizeDocPath(rawFolder) : '';
  let skipped = 0;

  // Les procédures d'abord nettoyées, pour savoir quelles images reprendre.
  const entries: Array<{ path: string; kind: TestNodeKind; doc: TestProcedure | null }> = [];
  for (const raw of content.nodes) {
    const kind = raw && TEST_NODE_KINDS.includes(raw.kind) ? raw.kind : null;
    const path = typeof raw?.path === 'string' ? normalizeDocPath(raw.path) : '';
    if (!kind || !path) {
      skipped += 1;
      continue;
    }
    entries.push({ path, kind, doc: kind === 'folder' ? null : sanitizeProcedure(raw.procedure ?? {}) });
  }
  const wanted = new Set(entries.flatMap((entry) => (entry.doc ? procedureAssets(entry.doc) : [])));

  // Images : rangées dans l'espace sous une nouvelle clé.
  const keys = new Map<string, { key: string; mime: string; width: number; height: number }>();
  for (const asset of Array.isArray(content.assets) ? content.assets : []) {
    if (!asset || typeof asset.key !== 'string' || !wanted.has(asset.key) || typeof asset.file !== 'string' || keys.has(asset.key)) continue;
    const data = file(asset.file);
    if (!data?.length) continue;
    const size = asset.width > 0 && asset.height > 0 ? `${Math.round(asset.width)}x${Math.round(asset.height)}` : undefined;
    try {
      const stored = storeTestAsset(ctx, actor, spaceId, typeof asset.name === 'string' ? asset.name : 'image', Buffer.from(data), size, { files: true });
      keys.set(asset.key, { key: stored.key, mime: stored.mime, width: stored.width, height: stored.height });
    } catch {
      // Format refusé : l'image manquera, la procédure est reprise quand même.
    }
  }
  const remap = (media: TestMedia[]): TestMedia[] =>
    media.flatMap((entry) => {
      const stored = keys.get(entry.asset);
      return stored ? [{ ...entry, asset: stored.key, mime: stored.mime, width: entry.width || stored.width, height: entry.height || stored.height }] : [];
    });

  const created: TestNodeDTO[] = [];
  // Dossiers d'abord (ceux qui existent déjà servent tels quels), puis procédures et modèles sous un nom libre.
  const ordered = [...entries].sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.path.split('/').length - b.path.split('/').length);
  const existing = new Set(listTestNodes(ctx.db, spaceId).filter((node) => node.kind === 'folder').map((node) => node.path.toLowerCase()));
  for (const entry of ordered) {
    const template = entry.kind === 'template';
    const target = template ? testTitle(entry.path) : folder ? `${folder}/${entry.path}` : entry.path;
    try {
      if (entry.kind === 'folder') {
        if (existing.has(target.toLowerCase())) continue;
        created.push(createTestNode(ctx, actor, spaceId, { path: target, kind: 'folder' }));
        existing.add(target.toLowerCase());
        continue;
      }
      // Les liens des textes vers les pièces jointes suivent leurs nouvelles clés.
      const doc = mapProcedureTexts(entry.doc!, (value) => value.replace(TEST_ASSET_LINK, (link, key: string) => (keys.has(key) ? testAssetUrl(keys.get(key)!.key) : link)));
      doc.attachments = doc.attachments.flatMap((attachment) => {
        const stored = keys.get(attachment.asset);
        return stored ? [{ ...attachment, asset: stored.key }] : [];
      });
      for (const chapter of doc.chapters) {
        for (const step of chapter.steps) {
          if (step.type !== 'item') continue;
          step.media = remap(step.media);
          step.expectedMedia = remap(step.expectedMedia);
        }
      }
      created.push(createTestNode(ctx, actor, spaceId, { path: freeTestPath(ctx.db, spaceId, target, template), kind: entry.kind, procedure: doc }));
    } catch {
      skipped += 1;
    }
  }
  ctx.logger.info('tests', `Import de ${created.length} élément(s) dans l'espace de tests ${spaceId}`, { spaceId, skipped }, actor.userId);
  return { nodes: created, assets: keys.size, skipped };
}
