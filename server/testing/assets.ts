import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeFileName, sniffImageMime, sniffVideoMime } from '../../shared/attachments.ts';
import { TEST_ASSET_LIMITS, type TestAssetDTO } from '../../shared/testing.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso, type Db } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../http/errors.ts';

/**
 * Images, GIF et courtes vidéos d'un espace de tests (captures d'une procédure ou d'un passage). Ils se lisent par leur
 * clé, longue et aléatoire, avec un accès en lecture à l'espace. Ils restent tant que l'espace existe : une version de
 * l'historique ou une exécution passée qui les montre les retrouve toujours.
 */

interface AssetRow {
  id: number;
  space_id: number;
  key: string;
  name: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  created_by: number | null;
  created_at: string;
}

const toDTO = (row: AssetRow): TestAssetDTO => ({
  id: row.id,
  spaceId: row.space_id,
  key: row.key,
  name: row.name,
  mime: row.mime,
  size: row.size,
  width: row.width,
  height: row.height,
  createdBy: row.created_by,
  createdAt: row.created_at,
});

const assetsDir = (ctx: AppContext): string => path.join(ctx.uploadsDir, 'test-assets');
export const testAssetFile = (ctx: AppContext, key: string): string => path.join(assetsDir(ctx), key);

export function testAssetByKey(db: Db, key: string): TestAssetDTO | null {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return null;
  const row = db.get<AssetRow>('SELECT * FROM test_assets WHERE key = ?', key);
  return row ? toDTO(row) : null;
}

export function listTestAssets(db: Db, spaceId: number): TestAssetDTO[] {
  return db.all<AssetRow>('SELECT * FROM test_assets WHERE space_id = ? ORDER BY created_at DESC, id DESC', spaceId).map(toDTO);
}

/** Dimensions annoncées par l'interface (`1280x720`), ou lues dans l'en-tête d'un PNG ou d'un GIF. */
function dimensions(data: Buffer, mime: string, announced: string | undefined): { width: number; height: number } {
  const match = /^(\d{1,6})x(\d{1,6})$/.exec(announced ?? '');
  if (match) return { width: Number(match[1]), height: Number(match[2]) };
  if (mime === 'image/png' && data.length >= 24) return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
  if (mime === 'image/gif' && data.length >= 10) return { width: data.readUInt16LE(6), height: data.readUInt16LE(8) };
  return { width: 0, height: 0 };
}

/** Un vrai PDF, reconnu à ses premiers octets. */
const isPdf = (head: Buffer): boolean => head.subarray(0, 5).toString('latin1') === '%PDF-';

/**
 * Range une image (PNG, JPEG, WebP, GIF) ou une vidéo (MP4, WebM, Ogg, QuickTime) dans l'espace ; avec `files`, tout
 * autre fichier aussi (pièce jointe d'une procédure : PDF, tableur, jeu de données…), servi en téléchargement.
 */
export function storeTestAsset(ctx: AppContext, actor: Actor, spaceId: number, rawName: string, data: Buffer, announcedSize?: string, options: { files?: boolean } = {}): TestAssetDTO {
  if (!data.length) throw badRequest('Fichier vide.');
  const count = ctx.db.get<{ count: number }>('SELECT COUNT(*) AS count FROM test_assets WHERE space_id = ?', spaceId)?.count ?? 0;
  if (count >= TEST_ASSET_LIMITS.perSpace) throw conflict(`Un espace ne peut pas garder plus de ${TEST_ASSET_LIMITS.perSpace} images.`);
  const head = data.subarray(0, 32);
  let mime: string | null = sniffImageMime(head) ?? sniffVideoMime(head);
  if (!mime && options.files) mime = isPdf(head) ? 'application/pdf' : 'application/octet-stream';
  if (!mime) throw badRequest('Format non pris en charge : envoyez une image (PNG, JPEG, WebP, GIF) ou une vidéo (MP4, WebM).');
  const key = randomBytes(18).toString('base64url');
  fs.mkdirSync(assetsDir(ctx), { recursive: true });
  fs.writeFileSync(testAssetFile(ctx, key), data);
  const name = sanitizeFileName(rawName || (options.files ? 'fichier' : 'image'), TEST_ASSET_LIMITS.nameMax);
  const { width, height } = dimensions(data, mime, announcedSize);
  const id = ctx.db.run(
    'INSERT INTO test_assets (space_id, key, name, mime, size, width, height, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    spaceId,
    key,
    name,
    mime,
    data.length,
    width,
    height,
    actor.userId,
    nowIso(),
  ).lastInsertRowid;
  const row = ctx.db.get<AssetRow>('SELECT * FROM test_assets WHERE id = ?', id);
  if (!row) throw notFound('Image introuvable.');
  return toDTO(row);
}

/** Avant de supprimer un espace : ses fichiers sur le disque (les lignes partent avec l'espace). */
export function removeTestSpaceAssets(ctx: AppContext, spaceId: number): void {
  for (const row of ctx.db.all<{ key: string }>('SELECT key FROM test_assets WHERE space_id = ?', spaceId)) {
    try {
      fs.rmSync(testAssetFile(ctx, row.key), { force: true });
    } catch (error) {
      ctx.logger.warn('storage', `Suppression impossible de l'image de test ${row.key}`, { error: String(error) });
    }
  }
}
