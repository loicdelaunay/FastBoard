import { AI_LIMITS, aiImageRef, parseAiImageRef } from '../../shared/ai.ts';
import { isInlineImage, sniffImageMime } from '../../shared/attachments.ts';
import { imageUrl } from '../../shared/docLinks.ts';
import { docParent, docTitle, DOC_LIMITS } from '../../shared/docs.ts';
import { countEmbeddedImages } from '../../shared/embeddedImages.ts';
import { extractNoteImages, imageBaseName, IMAGE_EXTENSIONS } from '../docs/embedded.ts';
import { spaceImageFolder, storeImage, uniquePath } from '../docs/store.ts';
import { badRequest } from '../http/errors.ts';
import { findNote, NOTE_PROPERTIES, noteText, requireWrite } from './docTools.ts';
import { clip, PROPOSED, record, type ToolDefinition } from './toolKit.ts';
import { canRead } from './tools.ts';
import { imageInfo } from './vision.ts';

/**
 * Outils de l'assistant sur les images de la documentation (avec « Autoriser les modifications ») : ranger les images
 * intégrées d'une note (base64 d'un export Google Docs…) comme de vraies images, et créer une image à insérer dans une
 * note (schéma dessiné en SVG, ou copie d'une image lisible).
 */

const COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i;

/** Octets d'une image renvoyée par le panneau (`data:image/…;base64,…`). */
function decodeDataUrl(data: string): Buffer {
  const comma = data.indexOf(',');
  if (!data.startsWith('data:image/') || comma < 0) throw badRequest('Le panneau a renvoyé une image invalide.');
  return Buffer.from(data.slice(comma + 1), 'base64');
}

export const DOC_IMAGE_TOOLS: ToolDefinition[] = [
  {
    name: 'extract_doc_images',
    description:
      'Range les images intégrées d’une note (adresses `data:image/…;base64`, abrégées « ⟦… image abrégée⟧ » par read_doc ; typique d’un export Markdown de Google Docs ou de Word) comme de vraies images de l’espace, dans son dossier d’images à côté de la note, et remplace leurs références par des liens `![](chemin)`. À faire avant de remanier une telle note. Une image SVG ou de plus de 10 Mo reste dans le texte.',
    parameters: { type: 'object', properties: { ...NOTE_PROPERTIES }, required: ['note'] },
    write: true,
    docs: true,
    label: (args) => `Images intégrées de ${String(args.note)}`,
    run: (tool, args) => {
      requireWrite(tool);
      const node = findNote(tool, args, 'editor');
      const count = countEmbeddedImages(noteText(tool, node));
      if (!count) return { extracted: 0, message: 'Cette note ne contient pas d’image intégrée.' };
      const folder = [docParent(node.path), spaceImageFolder(tool.ctx.db, node.space_id)].filter(Boolean).join('/');
      const change = { label: `Images intégrées de ${docTitle(node.path)}`, projectId: null, ticketKey: null, diff: [{ field: 'docImages', from: String(count), to: folder }] };
      if (tool.propose) {
        record(tool, { ...change, action: { kind: 'doc.images', nodeId: node.id, imageIds: [], before: null, after: null } });
        return { proposed: true, images: count, folder, message: PROPOSED };
      }
      const result = extractNoteImages(tool.ctx, tool.actor, node, 'ai');
      if (!result.images.length) return { extracted: 0, kept: result.kept, message: 'Aucune image n’a pu être rangée (format SVG, image illisible ou trop lourde).' };
      record(tool, { ...change, action: { kind: 'doc.images', nodeId: node.id, imageIds: result.images.map((image) => image.id), before: result.before, after: result.after } });
      return {
        extracted: result.images.length,
        kept: result.kept || undefined,
        images: result.images.map((image) => ({ id: image.id, path: image.path })),
        hint: 'La note montre désormais ces images par leur chemin : relis-la avant de la remanier, et garde ces liens.',
      };
    },
  },
  {
    name: 'create_doc_image',
    description:
      'Crée une image dans un espace de documentation, rangée dans le dossier des images à côté d’une note : dessinée d’après un SVG que tu écris (`svg` : schéma, diagramme, illustration simple, avec viewBox ; texte assez grand pour être lu), ou copiée d’une image lisible (`source` : référence donnée par list_images, ex. attachment:7, doc:12, asset:…). Rend son chemin et le lien Markdown à insérer dans la note avec edit_doc, à l’endroit voulu.',
    parameters: {
      type: 'object',
      properties: {
        ...NOTE_PROPERTIES,
        name: { type: 'string', description: 'Nom du fichier, sans extension (ex. « Schéma du réseau »).' },
        svg: { type: 'string', description: `Image à dessiner, en SVG (balise <svg> complète, ${AI_LIMITS.svgChars} caractères au plus).` },
        source: { type: 'string', description: 'Ou : référence d’une image à copier.' },
        width: { type: 'integer', minimum: 200, maximum: AI_LIMITS.drawWidthMax, description: `Largeur du dessin en pixels (${AI_LIMITS.drawWidth} par défaut).` },
        background: { type: 'string', description: 'Couleur de fond du dessin (ex. #ffffff) ; sans : transparent.' },
      },
      required: ['note', 'name'],
    },
    write: true,
    docs: true,
    label: (args) => `Création de l’image « ${clip(String(args.name ?? ''), 40)} »`,
    run: async (tool, args) => {
      requireWrite(tool);
      const note = findNote(tool, args, 'editor');
      const svg = typeof args.svg === 'string' && args.svg.trim() ? args.svg.trim() : null;
      const rawSource = typeof args.source === 'string' && args.source.trim() ? args.source.trim() : null;
      if (Boolean(svg) === Boolean(rawSource)) throw badRequest('Donnez soit un SVG à dessiner (svg), soit une image à copier (source).');
      const source = rawSource ? parseAiImageRef(rawSource) : null;
      if (rawSource && !source) throw badRequest('Référence d’image invalide : utilisez celle donnée par list_images (ex. doc:12).');
      if (svg) {
        if (svg.length > AI_LIMITS.svgChars) throw badRequest(`SVG trop long : ${AI_LIMITS.svgChars} caractères au plus.`);
        if (!/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) throw badRequest('Le SVG doit être une balise <svg> complète.');
        if (!tool.draw) throw badRequest('Le panneau ne peut pas dessiner d’image ici : copiez plutôt une image existante (source).');
      }
      const name = imageBaseName(String(args.name ?? '')) || docTitle(note.path);
      const width = Math.min(AI_LIMITS.drawWidthMax, Math.max(200, Math.round(Number(args.width) || AI_LIMITS.drawWidth)));
      const background = typeof args.background === 'string' && COLOR.test(args.background.trim()) ? args.background.trim() : null;
      const folder = docParent(note.path);
      // Image copiée : droits vérifiés sur sa source (espace, tableau ou ticket).
      const info = source ? imageInfo(tool, source, (projectId) => void canRead(tool, projectId)) : null;
      if (info && (!isInlineImage(info.mime) || info.size > DOC_LIMITS.imageBytes)) throw badRequest('Seule une image PNG, JPEG, WebP ou GIF de 10 Mo au plus se copie.');
      const extension = info ? IMAGE_EXTENSIONS[info.mime]! : 'png';
      const base = { label: `Image « ${name} »`, projectId: null, ticketKey: null };
      const action = { kind: 'doc.image' as const, spaceId: note.space_id, folder, name, svg, width, background, source };
      if (tool.propose) {
        const path = uniquePath(tool.ctx.db, note.space_id, [folder, spaceImageFolder(tool.ctx.db, note.space_id), `${name}.${extension}`].filter(Boolean).join('/'));
        record(tool, { ...base, diff: [{ field: 'docImage', from: null, to: path }], action: { ...action, nodeId: null, path: null } });
        return { proposed: true, path, markdown: `![${name}](${imageUrl(note.path, path)})`, message: PROPOSED };
      }
      const data = info ? info.read() : decodeDataUrl(await tool.draw!({ kind: 'svg', svg: svg!, width, background }));
      const mime = sniffImageMime(data.subarray(0, 16));
      if (!mime || !isInlineImage(mime) || data.length > DOC_LIMITS.imageBytes) throw badRequest('Image invalide ou trop lourde (10 Mo au plus).');
      const node = storeImage(tool.ctx, tool.actor, note.space_id, folder, `${name}.${IMAGE_EXTENSIONS[mime]}`, data);
      record(tool, { ...base, diff: [{ field: 'docImage', from: null, to: node.path }], action: { ...action, nodeId: node.id, path: node.path } });
      return {
        created: { id: node.id, path: node.path, image: aiImageRef({ kind: 'doc', id: node.id }) },
        markdown: `![${name}](${imageUrl(note.path, node.path)})`,
        hint: 'Insère ce lien dans la note avec edit_doc, à l’endroit voulu.',
      };
    },
  },
];
