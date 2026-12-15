import { isInlineImage, sniffImageMime } from '../../shared/attachments.ts';
import { imageUrl } from '../../shared/docLinks.ts';
import { docParent, docTitle, DOC_LIMITS, type DocNodeDTO, type DocVersionOrigin } from '../../shared/docs.ts';
import { base64Bytes, extractEmbeddedImages, hasEmbeddedImages, type EmbeddedImage } from '../../shared/embeddedImages.ts';
import type { Actor, AppContext } from '../context.ts';
import { nowIso } from '../db/database.ts';
import { authorNames, readText, storeImage, writeContent, type NodeRow } from './store.ts';

/**
 * Images intégrées aux notes (adresses `data:…;base64`, celles d'un export Markdown de Google Docs par exemple) : elles
 * deviennent de vraies images de l'espace, rangées dans son dossier d'images à côté de la note, et la note les montre
 * par leur chemin. Une note ainsi allégée se lit, se modifie et se remanie (assistant IA compris) comme les autres.
 */

export const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** Nom de fichier tiré d'un texte libre (légende, nom proposé) : sans caractères refusés ni extension ; vide s'il n'en reste rien. */
export function imageBaseName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f\u007f]/g, ' ')
    .replace(/\.(png|jpe?g|gif|webp|svg)$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 60)
    .trim();
}

/** Nom du fichier : la légende de l'image si elle en a une parlante, sinon le titre de la note et le rang de l'image. */
function imageName(notePath: string, image: EmbeddedImage): string {
  const alt = imageBaseName(image.alt);
  return !alt || /^(image|img|capture)\s*\d*$/i.test(alt) ? `${docTitle(notePath)} ${image.index}` : alt;
}

export interface EmbeddedResult {
  text: string;
  /** Images créées. */
  images: DocNodeDTO[];
  /** Images laissées dans le texte (format refusé, trop lourde, espace plein). */
  kept: number;
}

/**
 * Range les images intégrées d'un texte de note (`notePath`) dans le dossier des images de l'espace, à côté de la note,
 * et rend le texte qui les montre par leur chemin. Une image illisible, en SVG ou trop lourde reste dans le texte.
 */
export function storeEmbeddedImages(ctx: AppContext, actor: Actor, spaceId: number, notePath: string, text: string): EmbeddedResult {
  if (!hasEmbeddedImages(text)) return { text, images: [], kept: 0 };
  const images: DocNodeDTO[] = [];
  let failure: unknown = null;
  const result = extractEmbeddedImages(text, (image) => {
    if (base64Bytes(image.base64) > DOC_LIMITS.imageBytes) return null;
    const bytes = Buffer.from(image.base64, 'base64');
    const mime = sniffImageMime(bytes.subarray(0, 16));
    if (!mime || !isInlineImage(mime) || bytes.length > DOC_LIMITS.imageBytes) return null;
    try {
      const node = storeImage(ctx, actor, spaceId, docParent(notePath), `${imageName(notePath, image)}.${IMAGE_EXTENSIONS[mime]}`, bytes);
      images.push(node);
      return imageUrl(notePath, node.path);
    } catch (error) {
      // Espace plein, nom refusé… : l'image reste dans le texte ; l'erreur sert si aucune n'a pu être rangée.
      failure ??= error;
      return null;
    }
  });
  if (!images.length && failure) throw failure;
  return { text: result.text, images, kept: result.kept };
}

export interface NoteImagesResult {
  images: DocNodeDTO[];
  kept: number;
  /** Versions de la note avant et après : de quoi revenir en arrière (`null` : rien n'a changé). */
  before: number | null;
  after: number | null;
}

const lastVersion = (ctx: AppContext, nodeId: number, below = Number.MAX_SAFE_INTEGER): number | null =>
  ctx.db.get<{ id: number }>('SELECT id FROM doc_versions WHERE node_id = ? AND id < ? ORDER BY id DESC LIMIT 1', nodeId, below)?.id ?? null;

/** Transforme les images intégrées d'une note en images de l'espace et réécrit la note (en direct pour qui l'a ouverte). */
export function extractNoteImages(ctx: AppContext, actor: Actor, node: NodeRow, origin: DocVersionOrigin): NoteImagesResult {
  const open = ctx.docRooms.currentText(node.id);
  const previous = open ?? readText(ctx, node);
  const result = storeEmbeddedImages(ctx, actor, node.space_id, node.path, previous);
  if (!result.images.length) return { images: [], kept: result.kept, before: null, after: null };
  // Le texte d'avant doit être dans l'historique, pour revenir en arrière : une note ouverte y passe d'elle-même au
  // moment de la réécriture ; sinon, il y est ajouté s'il n'y est pas déjà (sans prévenir personne d'une mention).
  if (open === null) {
    const last = ctx.db.get<{ content: string }>('SELECT content FROM doc_versions WHERE node_id = ? ORDER BY id DESC LIMIT 1', node.id);
    if (last?.content !== previous) {
      ctx.db.run('INSERT INTO doc_versions (node_id, content, authors, origin, created_at) VALUES (?, ?, ?, ?, ?)', node.id, previous, JSON.stringify(authorNames(ctx, node.updated_by)), 'edit', nowIso());
    }
  }
  writeContent(ctx, actor, node, result.text, origin);
  const after = lastVersion(ctx, node.id);
  return { images: result.images, kept: result.kept, before: after === null ? null : lastVersion(ctx, node.id, after), after };
}
