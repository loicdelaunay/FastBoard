import type { BoardLinksDTO } from '../../shared/boards.ts';
import { docTitle, type DocLinkNoteDTO, type DocLinkTicketDTO } from '../../shared/docs.ts';
import { boardsCiting, citingLines, visibleBoards } from '../boards/links.ts';
import type { AppContext } from '../context.ts';
import { docsEnabled, listSpaces } from '../docs/store.ts';
import type { AuthUser } from './access.ts';
import { visibleProjects } from './search.ts';
import { testsCiting, visibleTests } from '../testing/links.ts';

/**
 * Liens d'un ticket, comme ceux d'une note : ce qui le cite (notes, autres tickets par une mention `@[…](ticket:12)`,
 * tableaux blancs par un Fast Element) et ce qu'il cite lui-même (mentions de sa description et de ses commentaires).
 * Toujours limités à ce que la personne peut voir.
 */

/** Au-delà, un ticket cité de partout ne gagne rien à tout lister. */
const LIST_MAX = 100;

const inList = (ids: Iterable<number>): string => [...ids].join(',') || 'NULL';

/** Mentions d'un texte : `@[libellé](ticket:12)`, `(doc:5#L3-4)`, `(board:7#v:2)`. */
const MENTION = /@\[[^\]\n]{1,80}\]\((ticket|doc|board|test):(\d+)(?:#[^)\s]*)?\)/g;

interface PathRow {
  id: number;
  space_id: number;
  path: string;
}

interface TicketRow {
  id: number;
  project_id: number;
  number: number;
  title: string;
}

export function ticketLinks(ctx: AppContext, user: AuthUser, ticketId: number): BoardLinksDTO {
  const projects = new Map(visibleProjects(ctx.db, user).map((project) => [project.id, project.key]));
  const docs = docsEnabled(ctx.db) ? new Map(listSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map<number, string>();
  const toTicket = (row: TicketRow): DocLinkTicketDTO => ({ id: row.id, projectId: row.project_id, key: `${projects.get(row.project_id)}-${row.number}`, title: row.title });
  const toNote = (row: PathRow): DocLinkNoteDTO => ({ id: row.id, spaceId: row.space_id, spaceName: docs.get(row.space_id) ?? '', path: row.path, title: docTitle(row.path) });

  // Ce qui le cite. Le texte indexé des notes est en minuscules ; la mention s'y retrouve seule ou suivie d'un suffixe.
  const mention = `%(ticket:${ticketId})%`;
  const suffixed = `%(ticket:${ticketId}#%`;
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
          WHERE t.id != ? AND t.project_id IN (${inList(projects.keys())})
            AND (t.description LIKE ? OR t.description LIKE ? OR EXISTS (SELECT 1 FROM ticket_comments c WHERE c.ticket_id = t.id AND c.deleted_at IS NULL AND (c.body LIKE ? OR c.body LIKE ?)))
          ORDER BY t.updated_at DESC LIMIT ?`,
        ticketId,
        mention,
        suffixed,
        mention,
        suffixed,
        LIST_MAX,
      )
    : [];

  // Ce qu'il cite : les mentions de sa description et de ses commentaires.
  const own = ctx.db.get<{ description: string }>('SELECT description FROM tickets WHERE id = ?', ticketId);
  const bodies = ctx.db.all<{ body: string }>('SELECT body FROM ticket_comments WHERE ticket_id = ? AND deleted_at IS NULL', ticketId);
  const cited = { ticket: new Set<number>(), doc: new Set<number>(), board: new Set<number>(), test: new Set<number>() };
  for (const text of [own?.description ?? '', ...bodies.map((row) => row.body)]) {
    for (const match of text.matchAll(MENTION)) cited[match[1] as keyof typeof cited].add(Number(match[2]));
  }
  cited.ticket.delete(ticketId);
  const notes =
    cited.doc.size && docs.size
      ? ctx.db.all<PathRow>(`SELECT id, space_id, path FROM doc_nodes WHERE id IN (${inList(cited.doc)}) AND deleted_at IS NULL AND space_id IN (${inList(docs.keys())})`).map(toNote)
      : [];
  const tickets =
    cited.ticket.size && projects.size
      ? ctx.db.all<TicketRow>(`SELECT id, project_id, number, title FROM tickets WHERE id IN (${inList(cited.ticket)}) AND project_id IN (${inList(projects.keys())})`).map(toTicket)
      : [];

  return {
    backlinks: {
      notes: citingNotes.map((row) => ({ ...toNote(row), lines: citingLines(ctx, row, (links) => links.tickets.includes(ticketId)) })),
      tickets: citingTickets.map(toTicket),
      boards: boardsCiting(ctx, user, 'ticket', ticketId),
      // Procédures qui le citent ou le couvrent (exigence), avec leur dernier passage.
      tests: testsCiting(ctx, user, 'tickets', ticketId),
    },
    outgoing: { notes, tickets, boards: visibleBoards(ctx, user, [...cited.board]), tests: visibleTests(ctx, user, [...cited.test]) },
  };
}
