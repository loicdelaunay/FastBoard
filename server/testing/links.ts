import type { BoardLinksDTO } from '../../shared/boards.ts';
import { docTitle, type DocLinkNoteDTO, type DocLinkTicketDTO } from '../../shared/docs.ts';
import { parseProcedure, procedureItems, testTitle, type DocCoverageDTO, type TestLinkDTO, type TestProcedureStatus } from '../../shared/testing.ts';
import { citingLines, visibleBoards } from '../boards/links.ts';
import { boardsEnabled, listBoardSpaces } from '../boards/store.ts';
import type { AppContext } from '../context.ts';
import { docsEnabled, listSpaces } from '../docs/store.ts';
import type { AuthUser } from '../services/access.ts';
import { visibleProjects } from '../services/search.ts';
import { listTestSpaces, readTestLinks, testsEnabled, type TestNodeRow } from './store.ts';

/**
 * Liens des procédures de test : celles qui citent une note, un ticket, un tableau ou une autre procédure (mentions de
 * leurs textes, et exigences couvertes pour un ticket), et ce que cite une procédure. Toujours limités à ce que la
 * personne peut voir.
 */

const LIST_MAX = 100;
const inList = (ids: Iterable<number>): string => [...ids].join(',') || 'NULL';

type Kind = 'docs' | 'tickets' | 'boards' | 'tests';
const MENTION_KIND: Record<Kind, string> = { docs: 'doc', tickets: 'ticket', boards: 'board', tests: 'test' };

interface Row {
  id: number;
  space_id: number;
  path: string;
  status: TestProcedureStatus;
  last_run: string | null;
}

const LAST_RUN = "(SELECT r.id || '|' || r.status || '|' || r.updated_at FROM test_runs r WHERE r.node_id = n.id AND r.status != 'todo' ORDER BY r.updated_at DESC, r.id DESC LIMIT 1)";

function testSpaces(ctx: AppContext, user: AuthUser): Map<number, string> {
  return testsEnabled(ctx.db) ? new Map(listTestSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map();
}

function toLink(spaces: Map<number, string>, row: Row, extra: Partial<TestLinkDTO> = {}): TestLinkDTO {
  const [id, status, at] = (row.last_run ?? '').split('|');
  return {
    id: row.id,
    spaceId: row.space_id,
    spaceName: spaces.get(row.space_id) ?? '',
    path: row.path,
    title: testTitle(row.path),
    status: row.status,
    lastRun: row.last_run ? { id: Number(id), status: status as NonNullable<TestLinkDTO['lastRun']>['status'], at: at ?? '' } : null,
    ...extra,
  };
}

/** Items d'une procédure dont un texte cite l'objet (`(ticket:12)`, `(doc:5#L3)`…). */
function citingItems(content: string, kind: Kind, id: number): string[] {
  const pattern = new RegExp(`\\(${MENTION_KIND[kind]}:${id}(?:#[^)\\s]*)?\\)`);
  return procedureItems(parseProcedure(content))
    .filter(({ item }) => [item.action, item.expected, ...item.notes.map((note) => note.text)].some((text) => pattern.test(text)))
    .map(({ item }) => item.id)
    .slice(0, 20);
}

/** Exigences qu'une procédure couvre : des tickets, ou des notes (exigences de documents). */
const COVERS: Partial<Record<Kind, string>> = { tickets: 'requirements', docs: 'docRequirements' };

/** Procédures visibles qui citent cet objet ; pour un ticket ou une note, aussi celles qui le couvrent (exigence). */
export function testsCiting(ctx: AppContext, user: AuthUser, kind: Kind, id: number, except = 0): TestLinkDTO[] {
  const spaces = testSpaces(ctx, user);
  if (!spaces.size) return [];
  const covers = COVERS[kind];
  const rows = ctx.db.all<Row & { content: string; covers: number }>(
    `SELECT n.id, n.space_id, n.path, n.status, n.content, ${LAST_RUN} AS last_run,
            ${covers ? `EXISTS (SELECT 1 FROM json_each(n.links, '$.${covers}') r WHERE r.value = ?)` : '0'} AS covers
       FROM test_nodes n
      WHERE n.kind = 'procedure' AND n.deleted_at IS NULL AND n.id != ? AND n.space_id IN (${inList(spaces.keys())}) AND json_valid(n.links)
        AND (EXISTS (SELECT 1 FROM json_each(n.links, '$.${kind}') m WHERE m.value = ?) ${covers ? `OR EXISTS (SELECT 1 FROM json_each(n.links, '$.${covers}') r WHERE r.value = ?)` : ''})
      ORDER BY n.updated_at DESC LIMIT ?`,
    ...(covers ? [id, except, id, id, LIST_MAX] : [except, id, LIST_MAX]),
  );
  return rows.map((row) => {
    const items = citingItems(row.content, kind, id);
    return toLink(spaces, row, { ...(row.covers ? { covers: true } : {}), ...(items.length ? { items } : {}) });
  });
}

/**
 * Vue couverture d'une note : les procédures visibles qui la couvrent, avec leurs exigences sur elle (version
 * étiquetée ou dernière version, zones) et leur dernier passage.
 */
export function docCoverage(ctx: AppContext, user: AuthUser, nodeId: number): DocCoverageDTO[] {
  const spaces = testSpaces(ctx, user);
  if (!spaces.size) return [];
  const rows = ctx.db.all<Row & { content: string }>(
    `SELECT n.id, n.space_id, n.path, n.status, n.content, ${LAST_RUN} AS last_run
       FROM test_nodes n
      WHERE n.kind = 'procedure' AND n.deleted_at IS NULL AND n.space_id IN (${inList(spaces.keys())}) AND json_valid(n.links)
        AND EXISTS (SELECT 1 FROM json_each(n.links, '$.docRequirements') r WHERE r.value = ?)
      ORDER BY n.path LIMIT ?`,
    nodeId,
    LIST_MAX,
  );
  const tags = new Map<number, string | null>();
  const tagOf = (versionId: number): string | null => {
    if (!tags.has(versionId)) tags.set(versionId, ctx.db.get<{ tag: string | null }>('SELECT tag FROM doc_versions WHERE id = ? AND node_id = ?', versionId, nodeId)?.tag ?? null);
    return tags.get(versionId)!;
  };
  return rows.map((row) => ({
    ...toLink(spaces, row, { covers: true }),
    requirements: parseProcedure(row.content)
      .docRequirements.filter((requirement) => requirement.nodeId === nodeId)
      .map((requirement) => ({ versionId: requirement.versionId, tag: requirement.versionId === null ? null : tagOf(requirement.versionId), zones: requirement.zones })),
  }));
}

/** Les procédures de cette liste que la personne peut voir. */
export function visibleTests(ctx: AppContext, user: AuthUser, ids: readonly number[]): TestLinkDTO[] {
  if (!ids.length) return [];
  const spaces = testSpaces(ctx, user);
  if (!spaces.size) return [];
  return ctx.db
    .all<Row>(`SELECT n.id, n.space_id, n.path, n.status, ${LAST_RUN} AS last_run FROM test_nodes n WHERE n.kind = 'procedure' AND n.deleted_at IS NULL AND n.id IN (${inList(ids)}) AND n.space_id IN (${inList(spaces.keys())})`)
    .map((row) => toLink(spaces, row));
}

interface TicketRow {
  id: number;
  project_id: number;
  number: number;
  title: string;
}

interface PathRow {
  id: number;
  space_id: number;
  path: string;
}

/** Ce qui cite une procédure (notes, tickets, tableaux, autres procédures), et ce qu'elle cite elle-même. */
export function testLinks(ctx: AppContext, user: AuthUser, node: TestNodeRow): BoardLinksDTO {
  const projects = new Map(visibleProjects(ctx.db, user).map((project) => [project.id, project.key]));
  const docs = docsEnabled(ctx.db) ? new Map(listSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map<number, string>();
  const boardSpaces = boardsEnabled(ctx.db) ? new Map(listBoardSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map<number, string>();
  const toTicket = (row: TicketRow): DocLinkTicketDTO => ({ id: row.id, projectId: row.project_id, key: `${projects.get(row.project_id)}-${row.number}`, title: row.title });
  const toNote = (row: PathRow): DocLinkNoteDTO => ({ id: row.id, spaceId: row.space_id, spaceName: docs.get(row.space_id) ?? '', path: row.path, title: docTitle(row.path) });

  // Ce qui la cite : une mention `@[…](test:9)`, seule ou suivie d'un item cité (`test:9#i:…`).
  const mention = `%(test:${node.id})%`;
  const suffixed = `%(test:${node.id}#%`;
  const citingNotes = docs.size
    ? ctx.db.all<PathRow>(
        `SELECT id, space_id, path FROM doc_nodes WHERE kind = 'markdown' AND deleted_at IS NULL AND space_id IN (${inList(docs.keys())}) AND (search_text LIKE ? OR search_text LIKE ?) ORDER BY updated_at DESC LIMIT ?`,
        mention,
        suffixed,
        LIST_MAX,
      )
    : [];
  const citingTickets = projects.size
    ? ctx.db.all<TicketRow>(
        `SELECT t.id, t.project_id, t.number, t.title FROM tickets t
          WHERE t.project_id IN (${inList(projects.keys())})
            AND (t.description LIKE ? OR t.description LIKE ? OR EXISTS (SELECT 1 FROM ticket_comments c WHERE c.ticket_id = t.id AND c.deleted_at IS NULL AND (c.body LIKE ? OR c.body LIKE ?)))
          ORDER BY t.updated_at DESC LIMIT ?`,
        mention,
        suffixed,
        mention,
        suffixed,
        LIST_MAX,
      )
    : [];
  const citingBoards = boardSpaces.size
    ? ctx.db
        .all<PathRow>(
          `SELECT id, space_id, path FROM board_nodes WHERE kind = 'board' AND deleted_at IS NULL AND space_id IN (${inList(boardSpaces.keys())}) AND (search_text LIKE ? OR search_text LIKE ?) ORDER BY updated_at DESC LIMIT ?`,
          mention,
          suffixed,
          LIST_MAX,
        )
        .map((row) => ({ id: row.id, spaceId: row.space_id, spaceName: boardSpaces.get(row.space_id) ?? '', path: row.path, title: testTitle(row.path) }))
    : [];

  // Ce qu'elle cite : ses mentions, et les tickets qu'elle couvre.
  const links = readTestLinks(ctx.db, node.id);
  const ticketIds = [...new Set([...links.tickets, ...links.requirements])];
  const tickets = ticketIds.length && projects.size ? ctx.db.all<TicketRow>(`SELECT id, project_id, number, title FROM tickets WHERE id IN (${inList(ticketIds)}) AND project_id IN (${inList(projects.keys())})`).map(toTicket) : [];
  const noteIds = [...new Set([...links.docs, ...links.docRequirements])];
  const notes = noteIds.length && docs.size ? ctx.db.all<PathRow>(`SELECT id, space_id, path FROM doc_nodes WHERE id IN (${inList(noteIds)}) AND deleted_at IS NULL AND space_id IN (${inList(docs.keys())})`).map(toNote) : [];

  return {
    backlinks: {
      notes: citingNotes.map((row) => ({ ...toNote(row), lines: citingLines(ctx, row, (found) => Boolean(found.tests?.includes(node.id))) })),
      tickets: citingTickets.map(toTicket),
      boards: citingBoards,
      tests: testsCiting(ctx, user, 'tests', node.id, node.id),
    },
    outgoing: { notes, tickets, boards: visibleBoards(ctx, user, links.boards), tests: visibleTests(ctx, user, links.tests.filter((id) => id !== node.id)) },
  };
}
