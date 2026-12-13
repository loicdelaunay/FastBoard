import type { TestLinkDTO } from '@shared/testing';
import type { RouteLocationRaw } from 'vue-router';
import { citedElementsOf, citedLinesFromQuery, citedLinesOf, linesLabel, linesParam, type LineRange } from '@shared/citations';
import { useBoardsStore } from '@/stores/boards';
import { useDocsStore } from '@/stores/docs';

/**
 * Ouvrir un élément cité : une note sur ses lignes citées (`?lines=12-18`), un tableau blanc sur ses éléments cités
 * (`?elements=a,b`). Déjà dans l'espace de l'élément, on y reste (pas de rechargement de l'espace).
 */

/** Adresse d'une note, ses lignes citées surlignées, ou une de ses versions étiquetées (lecture seule). */
export function docCitationRoute(nodeId: number, ranges: readonly LineRange[] | null, version: number | null = null): RouteLocationRaw {
  const lines = { ...(ranges?.length ? { lines: linesParam(ranges) } : {}), ...(version ? { version: String(version) } : {}) };
  const docs = useDocsStore();
  const node = docs.space ? docs.nodes.find((entry) => entry.id === nodeId) : undefined;
  return node && docs.space ? { name: 'doc-space', params: { spaceId: docs.space.id }, query: { file: String(nodeId), ...lines } } : { name: 'doc-file', params: { nodeId }, query: lines };
}

/** Adresse d'un tableau blanc, ses éléments cités sélectionnés et cadrés, ou une de ses versions (mode Historique). */
export function boardCitationRoute(boardId: number, elements: readonly string[] | null, version: number | null = null): RouteLocationRaw {
  const focus = { ...(elements?.length ? { elements: elements.join(',') } : {}), ...(version ? { version: String(version) } : {}) };
  const boards = useBoardsStore();
  const node = boards.space ? boards.nodes.find((entry) => entry.id === boardId) : undefined;
  return node && boards.space ? { name: 'board-space', params: { spaceId: boards.space.id }, query: { board: String(boardId), ...focus } } : { name: 'board-file', params: { boardId }, query: focus };
}

/** Note d'une liste de liens : un rétrolien s'ouvre sur les lignes où la note cite l'objet, surlignées. */
export function linkedNoteRoute(note: { id: number; lines?: number[] }): RouteLocationRaw {
  return docCitationRoute(note.id, note.lines?.length ? citedLinesFromQuery(note.lines.join(',')) : null);
}

/** Tableau d'une liste de liens : un rétrolien s'ouvre sur les éléments qui montrent l'objet, sélectionnés et cadrés. */
export function linkedBoardRoute(board: { id: number; elements?: string[] }): RouteLocationRaw {
  return boardCitationRoute(board.id, board.elements?.length ? board.elements : null);
}

/** « l. 12, 30–31 » : où une note cite l'objet, à montrer dans une liste de rétroliens. */
export function linkedLinesHint(lines: readonly number[] | undefined): string {
  const ranges = lines?.length ? citedLinesFromQuery(lines.join(',')) : null;
  return ranges ? `l. ${linesLabel(ranges)}` : '';
}

/** Où mène un lien de mention rendu (`a.md-mention`) : note, tableau blanc ou projet ; `null` sinon. */
export function citationRoute(link: HTMLElement): RouteLocationRaw | null {
  const version = link.dataset.version ? Number(link.dataset.version) : null;
  if (link.dataset.doc) return docCitationRoute(Number(link.dataset.doc), citedLinesOf(link.dataset.lines ? `L${link.dataset.lines}` : null), version);
  if (link.dataset.board) return boardCitationRoute(Number(link.dataset.board), citedElementsOf(link.dataset.elements ? `el:${link.dataset.elements}` : null), version);
  if (link.dataset.project) return { name: 'project', params: { projectId: link.dataset.project } };
  if (link.dataset.testNode) return { name: 'test-file', params: { nodeId: link.dataset.testNode }, query: link.dataset.item ? { item: link.dataset.item } : {} };
  return null;
}

/** Procédure liée : sur le premier item qui cite l'objet, s'il y en a un. */
export function linkedTestRoute(test: Pick<TestLinkDTO, 'id' | 'items'>): RouteLocationRaw {
  const item = test.items?.[0];
  return { name: 'test-file', params: { nodeId: test.id }, query: item ? { item } : {} };
}
