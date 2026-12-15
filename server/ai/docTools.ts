import { numberLines, withoutLineNumbers } from '../../shared/ai.ts';
import { changedPassage } from '../../shared/docDiff.ts';
import { docTitle, DOC_LIMITS, normalizeDocPath, withMarkdownExtension, type DocRole } from '../../shared/docs.ts';
import { docOutline } from '../../shared/docOutline.ts';
import { countEmbeddedImages, elideEmbeddedImages, ELIDED_IMAGE } from '../../shared/embeddedImages.ts';
import { applyDocTemplate } from '../../shared/docTemplates.ts';
import { listComments } from '../docs/comments.ts';
import { authorNames, createNode, findNodeByPath, isTextNode, listNodes, listSpaces, listTemplates, readText, requireNode, requireSpace, writeContent, type NodeRow } from '../docs/store.ts';
import { badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { globalSearch } from '../services/search.ts';
import { clip, PROPOSED, record, type ToolContext, type ToolDefinition } from './toolKit.ts';

/** Outils de l'assistant sur la documentation : les droits sont ceux de la personne dans l'espace, revérifiés à chaque appel. */

/** Texte renvoyé en une lecture ; au-delà, l'assistant demande la suite. */
const READ_CHARS = 20_000;
/** Passage retenu pour annuler ou valider une modification : il voyage avec la conversation. */
const CHANGE_CHARS = 300_000;
const FILES_LISTED = 500;

export const NOTE_PROPERTIES = {
  note: { oneOf: [{ type: 'integer' }, { type: 'string' }], description: 'Identifiant de la note (ou d’un modèle), ou son chemin dans l’espace (avec spaceId).' },
  spaceId: { type: 'integer', description: 'Espace de la note, si elle est donnée par son chemin.' },
};

export function findNote(tool: ToolContext, args: Record<string, unknown>, minimum: DocRole = 'reader'): NodeRow {
  const { db } = tool.ctx;
  const ref = args.note;
  let node: NodeRow | undefined;
  if (typeof ref === 'number' || (typeof ref === 'string' && /^\d+$/.test(ref.trim()))) {
    node = requireNode(db, Number(ref));
  } else if (typeof ref === 'string' && args.spaceId) {
    const spaceId = Number(args.spaceId);
    requireSpace(tool.ctx, tool.user, spaceId);
    node = findNodeByPath(db, spaceId, withMarkdownExtension(ref.trim()));
  } else {
    throw badRequest('Indiquez l’identifiant de la note, ou son chemin avec spaceId.');
  }
  if (!node) throw notFound('Note introuvable.');
  requireSpace(tool.ctx, tool.user, node.space_id, minimum);
  if (node.deleted_at || !isTextNode(node)) throw notFound('Note introuvable.');
  return node;
}

export function requireWrite(tool: ToolContext): void {
  if (!tool.allowWrite) throw forbidden("Modifications désactivées : la personne doit cocher « Autoriser les modifications » dans le panneau de l'assistant.");
}

export const noteText = (tool: ToolContext, node: NodeRow): string => tool.ctx.docRooms.currentText(node.id) ?? readText(tool.ctx, node);

const ELIDED_REFUSED = 'Ce texte contient une image abrégée (« ⟦… image abrégée⟧ ») : appelez d’abord extract_doc_images pour ranger les images intégrées de la note, relisez-la, puis modifiez-la.';

/** Refuse d'écrire une image abrégée par read_doc à la place de son contenu. */
function refuseElided(...texts: string[]): void {
  if (texts.some((text) => ELIDED_IMAGE.test(text))) throw badRequest(ELIDED_REFUSED);
}

/** Modifie (ou propose de modifier) une note, en gardant le passage touché pour pouvoir annuler. */
function changeNote(tool: ToolContext, node: NodeRow, next: string) {
  const current = noteText(tool, node);
  if (next === current) return { unchanged: true };
  if (next.length > DOC_LIMITS.fileChars) throw badRequest(`Un fichier ne peut pas dépasser ${DOC_LIMITS.fileChars} caractères.`);
  const passage = changedPassage(current, next);
  if (passage.before.length + passage.after.length > CHANGE_CHARS) throw badRequest('Modification trop étendue : découpez-la en passages plus courts avec edit_doc.');
  const change = {
    label: `Modification de ${docTitle(node.path)}`,
    projectId: null,
    ticketKey: null,
    diff: [{ field: 'doc', from: clip(passage.before, 400), to: clip(passage.after, 400) }],
    action: { kind: 'doc.edit' as const, nodeId: node.id, before: passage.before, after: passage.after },
  };
  if (tool.propose) {
    record(tool, change);
    return { proposed: true, message: PROPOSED };
  }
  writeContent(tool.ctx, tool.actor, node, next, 'ai');
  record(tool, change);
  return { updated: node.path, chars: next.length };
}

export const DOC_TOOLS: ToolDefinition[] = [
  {
    name: 'list_doc_spaces',
    description: 'Liste les espaces de documentation accessibles à la personne, avec son rôle et leur nombre de notes.',
    parameters: { type: 'object', properties: {} },
    write: false,
    docs: true,
    label: () => 'Liste des espaces de documentation',
    run: (tool) => listSpaces(tool.ctx, tool.user).map((space) => ({ id: space.id, name: space.name, description: clip(space.description, 300), role: space.role, notes: space.fileCount })),
  },
  {
    name: 'list_doc_files',
    description: 'Arbre d’un espace de documentation : dossiers, notes et images, avec leur chemin et leur identifiant, et ses modèles de notes (templates).',
    parameters: { type: 'object', properties: { spaceId: { type: 'integer' } }, required: ['spaceId'] },
    write: false,
    docs: true,
    label: () => 'Arbre de l’espace',
    run: (tool, args) => {
      const spaceId = Number(args.spaceId);
      requireSpace(tool.ctx, tool.user, spaceId);
      const nodes = listNodes(tool.ctx.db, spaceId);
      const templates = listTemplates(tool.ctx.db, spaceId).map((node) => ({ id: node.id, name: docTitle(node.path), note: node.memo || undefined }));
      return { total: nodes.length, files: nodes.slice(0, FILES_LISTED).map((node) => ({ id: node.id, path: node.path, kind: node.kind, updatedAt: node.updatedAt, note: node.memo || undefined })), templates };
    },
  },
  {
    name: 'read_doc',
    description:
      'Lit une note Markdown : son plan, son texte (par tranches pour une longue note, voir nextOffset) et ses commentaires ouverts. Dans `content`, chaque ligne commence par son numéro et « │ » (pour citer des lignes) : ces numéros ne font pas partie du texte, ne les recopie pas dans edit_doc.',
    parameters: { type: 'object', properties: { ...NOTE_PROPERTIES, offset: { type: 'integer', minimum: 0, description: 'Position de départ, pour lire la suite.' } }, required: ['note'] },
    write: false,
    docs: true,
    label: (args) => `Lecture de ${String(args.note)}`,
    run: (tool, args) => {
      const node = findNote(tool, args);
      const full = noteText(tool, node);
      const embedded = countEmbeddedImages(full);
      // Le base64 des images intégrées (des centaines de milliers de caractères) est abrégé : il ne dit rien au modèle.
      const text = embedded ? elideEmbeddedImages(full) : full;
      const offset = Math.max(0, Number(args.offset) || 0);
      const end = offset + READ_CHARS;
      // Numéro de la première ligne lue : celles d'avant, plus une.
      const firstLine = text.slice(0, offset).split('\n').length;
      tool.cite({ kind: 'doc', id: node.id, label: docTitle(node.path), detail: node.path });
      return {
        id: node.id,
        spaceId: node.space_id,
        path: node.path,
        chars: text.length,
        updatedAt: node.updated_at,
        outline: docOutline(text).slice(0, 200).map((heading) => `${'#'.repeat(heading.level)} ${heading.title}`),
        firstLine,
        content: numberLines(text.slice(offset, end), firstLine),
        nextOffset: end < text.length ? end : undefined,
        comments: listComments(tool.ctx.db, node.id)
          .filter((comment) => !comment.resolvedAt)
          .slice(-20)
          .map((comment) => ({ quote: comment.quote || undefined, body: clip(comment.body, 500) })),
        ...(embedded
          ? {
              embeddedImages: embedded,
              hint: tool.allowWrite
                ? 'Images intégrées en base64 (abrégées ici) : « extract_doc_images » en fait de vraies images de l’espace. Fais-le avant de remanier la note.'
                : 'Images intégrées en base64 (abrégées ici) : pour les ranger comme de vraies images, il faut cocher « Autoriser les modifications ».',
            }
          : {}),
      };
    },
  },
  {
    name: 'search_docs',
    description: 'Cherche dans la documentation accessible, par titre ou par contenu. La recherche porte sur l’expression entière. Sans spaceId, cherche dans tous les espaces.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, spaceId: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 30 } }, required: ['query'] },
    write: false,
    docs: true,
    label: (args) => `Recherche « ${clip(String(args.query ?? ''), 40)} » dans la documentation`,
    run: (tool, args) => {
      const query = String(args.query ?? '').trim();
      if (!query) throw badRequest('Indiquez des mots à rechercher.');
      const limit = Math.min(30, Math.max(1, Number(args.limit) || 12));
      const spaceId = args.spaceId ? Number(args.spaceId) : null;
      const { docs } = globalSearch(tool.ctx, tool.user, query, { limit: spaceId ? 200 : limit, kinds: ['docs'] });
      const notes = docs.items.filter((note) => spaceId === null || note.spaceId === spaceId);
      return { total: spaceId ? notes.length : docs.total, notes: notes.slice(0, limit).map((note) => ({ id: note.id, spaceId: note.spaceId, space: note.spaceName, path: note.path, excerpt: note.excerpt || undefined })) };
    },
  },
  {
    name: 'create_doc',
    description: 'Crée une note Markdown dans un espace, avec son texte, ou d’après un modèle de l’espace (voir list_doc_files). Les dossiers du chemin sont créés au besoin.',
    parameters: {
      type: 'object',
      properties: {
        spaceId: { type: 'integer' },
        path: { type: 'string', description: 'Chemin dans l’espace, ex. « Guides/Installation ».' },
        content: { type: 'string', description: 'Texte en Markdown (avec template : ajouté après le texte du modèle).' },
        template: { type: 'integer', description: 'Modèle de l’espace dont partir : son texte, variables remplies.' },
      },
      required: ['spaceId', 'path'],
    },
    write: true,
    docs: true,
    label: (args) => `Création de « ${clip(String(args.path ?? ''), 40)} »`,
    run: (tool, args) => {
      requireWrite(tool);
      const spaceId = Number(args.spaceId);
      requireSpace(tool.ctx, tool.user, spaceId, 'editor');
      const path = normalizeDocPath(withMarkdownExtension(String(args.path ?? '').trim()));
      if (!path) throw badRequest('Nom invalide : évitez les caractères spéciaux et les noms commençant par un point.');
      if (findNodeByPath(tool.ctx.db, spaceId, path)) throw conflict('Un élément porte déjà ce nom.');
      let content = String(args.content ?? '');
      if (args.template !== undefined && args.template !== null) {
        const template = requireNode(tool.ctx.db, Number(args.template));
        if (template.space_id !== spaceId || template.kind !== 'template' || template.deleted_at) throw notFound('Modèle introuvable.');
        const base = applyDocTemplate(noteText(tool, template), { title: docTitle(path), author: authorNames(tool.ctx, tool.actor.userId)[0] ?? '' });
        content = content ? `${base.replace(/s*$/, '')}

${content}` : base;
      }
      if (content.length > CHANGE_CHARS) throw badRequest('Texte trop long pour être créé d’un coup.');
      const change = { label: `Création de ${docTitle(path)}`, projectId: null, ticketKey: null, diff: [{ field: 'docPath', from: null, to: path }] };
      if (tool.propose) {
        record(tool, { ...change, action: { kind: 'doc.create', spaceId, path, content, nodeId: null } });
        return { proposed: true, message: PROPOSED };
      }
      const node = createNode(tool.ctx, tool.actor, spaceId, { path, kind: 'markdown', content });
      record(tool, { ...change, action: { kind: 'doc.create', spaceId, path, content, nodeId: node.id } });
      return { created: { id: node.id, path: node.path } };
    },
  },
  {
    name: 'edit_doc',
    description: 'Remplace un passage exact d’une note. À préférer pour toute retouche : le reste du texte ne bouge pas. Le passage doit être recopié à l’identique et n’apparaître qu’une fois.',
    parameters: { type: 'object', properties: { ...NOTE_PROPERTIES, old: { type: 'string', description: 'Passage à remplacer, recopié de read_doc.' }, new: { type: 'string', description: 'Nouveau texte (vide pour retirer le passage).' } }, required: ['note', 'old', 'new'] },
    write: true,
    docs: true,
    label: (args) => `Modification de ${String(args.note)}`,
    run: (tool, args) => {
      requireWrite(tool);
      const node = findNote(tool, args, 'editor');
      const text = noteText(tool, node);
      // Des numéros de ligne recopiés de read_doc ne font pas partie du texte.
      const raw = String(args.old ?? '');
      refuseElided(raw, String(args.new ?? ''));
      const old = text.includes(raw) ? raw : withoutLineNumbers(raw);
      if (!old) throw badRequest('old est vide.');
      const index = text.indexOf(old);
      if (index < 0) throw badRequest('Passage introuvable : recopiez-le exactement depuis read_doc.');
      if (text.indexOf(old, index + 1) >= 0) throw badRequest('Passage présent plusieurs fois : ajoutez du contexte pour qu’il soit unique.');
      return changeNote(tool, node, `${text.slice(0, index)}${withoutLineNumbers(String(args.new ?? ''))}${text.slice(index + old.length)}`);
    },
  },
  {
    name: 'rewrite_doc',
    description: 'Remplace tout le texte d’une note. Réservé aux réécritures complètes : pour une retouche, utilisez edit_doc.',
    parameters: { type: 'object', properties: { ...NOTE_PROPERTIES, content: { type: 'string', description: 'Nouveau texte complet, en Markdown.' } }, required: ['note', 'content'] },
    write: true,
    docs: true,
    label: (args) => `Réécriture de ${String(args.note)}`,
    run: (tool, args) => {
      requireWrite(tool);
      const node = findNote(tool, args, 'editor');
      if (typeof args.content !== 'string') throw badRequest('content est obligatoire.');
      // Réécrire une note aux images intégrées les perdrait (le modèle n'en lit qu'une version abrégée).
      if (countEmbeddedImages(noteText(tool, node))) throw badRequest('Cette note contient des images intégrées en base64 : appelez d’abord extract_doc_images pour les ranger comme de vraies images, relisez-la, puis réécrivez-la.');
      refuseElided(args.content);
      return changeNote(tool, node, withoutLineNumbers(args.content));
    },
  },
];
