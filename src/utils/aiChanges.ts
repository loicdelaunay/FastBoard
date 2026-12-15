import { aiImageUrl, type AiChangeAction } from '@shared/ai';
import type { BoardElement } from '@shared/boards';
import type { TestProcedure } from '@shared/testing';
import { changedPassage, replacePassage } from '@shared/docDiff';
import { api } from '@/api';
import { t } from '@/i18n';
import { drawSvg } from '@/utils/aiRender';

/** Conversation enregistrée avant la version 2 : ses sous-tâches n'existent plus. */
const OUTDATED = () => t('Cette modification date d’une version précédente : elle ne peut plus être rejouée.');

/** Remplace le passage dans le texte actuel : ce qui a été écrit ailleurs dans la note entre-temps est respecté. */
async function rewriteNote(nodeId: number, from: string, to: string): Promise<void> {
  const { content } = await api.docNode(nodeId);
  const next = replacePassage(content ?? '', from, to);
  if (next === null) throw new Error(t('Le passage a changé depuis : modifiez la note à la main.'));
  await api.docSetContent(nodeId, next);
}

/**
 * Applique ou annule une modification de l'assistant IA avec l'API habituelle (droits de la personne, diffusion en
 * temps réel). Retourne l'action mise à jour (identifiants du ticket, commentaire… créés).
 */
export async function performChange(action: AiChangeAction): Promise<AiChangeAction> {
  switch (action.kind) {
    case 'ticket.create': {
      const { ticket } = await api.createTicket(action.projectId, action.fields);
      return { ...action, ticketId: ticket.id };
    }
    case 'ticket.update':
      await api.updateTicket(action.ticketId, action.after);
      return action;
    case 'comment.create': {
      const { comment } = await api.addComment(action.ticketId, action.body, null);
      return { ...action, commentId: comment.id };
    }
    case 'part.create': {
      const { ticket } = await api.addPart(action.ticketId, { note: action.note, userId: action.userId });
      const created = ticket.parts.reduce<number | null>((max, part) => (part.note === action.note && (max === null || part.id > max) ? part.id : max), null);
      return { ...action, partId: created };
    }
    case 'part.update':
      await api.updatePart(action.partId, action.after);
      return action;
    case 'link.create': {
      const { ticket } = await api.addLink(action.ticketId, action.targetId, action.reason);
      const created = ticket.links.reduce<number | null>((max, link) => (link.targetId === action.targetId && (max === null || link.id > max) ? link.id : max), null);
      return { ...action, linkId: created };
    }
    case 'doc.create': {
      const { node } = await api.docCreateNode(action.spaceId, action.path, 'markdown', { content: action.content });
      return { ...action, nodeId: node.id };
    }
    case 'doc.edit':
      await rewriteNote(action.nodeId, action.before, action.after);
      return action;
    case 'board.elements':
      await patchBoard(action.boardId, action.before, action.after);
      return action;
    case 'board.create': {
      const { node } = await api.boardCreateNode(action.spaceId, action.path, 'board', action.elements);
      return { ...action, nodeId: node.id };
    }
    case 'test.create': {
      const { node } = await api.testCreateNode(action.spaceId, { path: action.path, kind: 'procedure', procedure: action.procedure });
      return { ...action, nodeId: node.id };
    }
    case 'test.edit':
      await swapProcedure(action.nodeId, action.before, action.after);
      return action;
    case 'campaign.create': {
      const { campaign } = await api.testCreateCampaign(action.spaceId, { ...action.input, nodeIds: action.nodeIds, assigneeId: action.assigneeId });
      return { ...action, campaignId: campaign.id };
    }
    case 'campaign.edit': {
      if (Object.keys(action.after).length) await api.testUpdateCampaign(action.campaignId, action.after);
      const runs = action.nodeIds.length ? (await api.testAddRuns(action.campaignId, action.nodeIds, action.assigneeId)).runs : [];
      return { ...action, runIds: runs.map((run) => run.id) };
    }
    case 'doc.images': {
      const result = await api.docExtractImages(action.nodeId);
      if (!result.images.length) throw new Error(t('Aucune image intégrée à ranger dans cette note.'));
      return { ...action, imageIds: result.images.map((image) => image.id), before: result.before, after: result.after };
    }
    case 'doc.image': {
      const { node } = await api.docUploadImage(action.spaceId, action.folder, await imageFile(action));
      return { ...action, nodeId: node.id, path: node.path };
    }
    default:
      throw new Error(OUTDATED());
  }
}

/** Passe une procédure de `from` à `to`, si personne n'y a touché entre-temps (sinon, rien n'est écrasé). */
async function swapProcedure(nodeId: number, from: TestProcedure, to: TestProcedure): Promise<void> {
  const { procedure } = await api.testProcedure(nodeId);
  if (JSON.stringify(procedure) !== JSON.stringify(from)) throw new Error(t('La procédure a changé depuis : modifiez-la à la main, ou rétablissez une version depuis son historique.'));
  await api.testReplace(nodeId, to);
}

/** L'image d'une modification `doc.image` : le SVG de l'assistant dessiné à nouveau, ou l'image copiée. */
async function imageFile(action: Extract<AiChangeAction, { kind: 'doc.image' }>): Promise<File> {
  let blob: Blob;
  if (action.svg) {
    blob = await (await fetch(await drawSvg(action.svg, action.width, action.background))).blob();
  } else if (action.source) {
    const response = await fetch(aiImageUrl(action.source), { credentials: 'same-origin' });
    if (!response.ok) throw new Error(t('Image inaccessible ({status}).', { status: response.status }));
    blob = await response.blob();
  } else {
    throw new Error(OUTDATED());
  }
  const extension = blob.type === 'image/jpeg' ? 'jpg' : (blob.type.split('/')[1] ?? 'png');
  return new File([blob], `${action.name}.${extension}`, { type: blob.type });
}

/** Remet le texte d'avant le rangement des images intégrées, si la note n'a pas changé à cet endroit depuis. */
async function restoreEmbedded(action: Extract<AiChangeAction, { kind: 'doc.images' }>): Promise<void> {
  if (action.before === null || action.after === null) return;
  const [{ content }, before, after] = await Promise.all([api.docNode(action.nodeId), api.docVersion(action.before), api.docVersion(action.after)]);
  const passage = changedPassage(after.content, before.content);
  const next = replacePassage(content ?? '', passage.before, passage.after);
  if (next === null) throw new Error(t('La note a changé depuis : rétablissez la version précédente depuis son historique.'));
  await api.docSetContent(action.nodeId, next);
}

/** Passe un tableau de `from` à `to` sans toucher à ses autres éléments. */
async function patchBoard(boardId: number, from: BoardElement[], to: BoardElement[]): Promise<void> {
  const kept = new Set(to.map((element) => element.id));
  await api.boardPatchElements(boardId, to, from.filter((element) => !kept.has(element.id)).map((element) => element.id));
}

export async function undoChange(action: AiChangeAction): Promise<AiChangeAction> {
  switch (action.kind) {
    case 'ticket.create':
      if (action.ticketId) await api.deleteTicket(action.ticketId);
      return { ...action, ticketId: null };
    case 'ticket.update':
      await api.updateTicket(action.ticketId, action.before);
      return action;
    case 'comment.create':
      if (action.commentId) await api.deleteComment(action.commentId);
      return { ...action, commentId: null };
    case 'part.create':
      if (action.partId) await api.deletePart(action.partId);
      return { ...action, partId: null };
    case 'part.update':
      await api.updatePart(action.partId, action.before);
      return action;
    case 'link.create':
      if (action.linkId) await api.deleteLink(action.linkId);
      return { ...action, linkId: null };
    case 'doc.create':
      if (action.nodeId) await api.docDeleteNode(action.nodeId);
      return { ...action, nodeId: null };
    case 'doc.edit':
      await rewriteNote(action.nodeId, action.after, action.before);
      return action;
    case 'board.elements':
      await patchBoard(action.boardId, action.after, action.before);
      return action;
    case 'board.create':
      if (action.nodeId) await api.boardDeleteNode(action.nodeId);
      return { ...action, nodeId: null };
    case 'test.create':
      if (action.nodeId) await api.testDeleteNode(action.nodeId);
      return { ...action, nodeId: null };
    case 'test.edit':
      await swapProcedure(action.nodeId, action.after, action.before);
      return action;
    case 'campaign.create':
      if (action.campaignId) await api.testDeleteCampaign(action.campaignId);
      return { ...action, campaignId: null };
    case 'campaign.edit':
      if (Object.keys(action.before).length) await api.testUpdateCampaign(action.campaignId, action.before);
      for (const runId of action.runIds) await api.testDeleteRun(runId);
      return { ...action, runIds: [] };
    case 'doc.images':
      await restoreEmbedded(action);
      // Les images créées partent dans la corbeille : la note ne les montre plus.
      for (const id of action.imageIds) await api.docDeleteNode(id).catch(() => undefined);
      return { ...action, imageIds: [], before: null, after: null };
    case 'doc.image':
      if (action.nodeId) await api.docDeleteNode(action.nodeId);
      return { ...action, nodeId: null, path: null };
    default:
      throw new Error(OUTDATED());
  }
}
