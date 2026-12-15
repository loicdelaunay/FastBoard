import { boardTitle } from '../../shared/boards.ts';
import { testTitle } from '../../shared/testing.ts';
import type { TicketStatus } from '../../shared/constants.ts';
import { resolveDocLink, type DocLinkTargets } from '../../shared/docLinks.ts';
import { docTitle, type DocNodeDTO } from '../../shared/docs.ts';
import { GRAPH_LIMITS, graphNodeId, type GraphDTO, type GraphEdgeDTO, type GraphEdgeKind, type GraphNodeDTO, type GraphNodeKind, type GraphScope } from '../../shared/graph.ts';
import { boardsEnabled, listBoardSpaces, requireBoard, requireBoardSpace } from '../boards/store.ts';
import type { TestProcedureStatus } from '../../shared/testing.ts';
import { listTestSpaces, requireProcedure, requireTestSpace, testsEnabled } from '../testing/store.ts';
import type { AppContext } from '../context.ts';
import { docsEnabled, listNodes, listSpaces, requireNode, requireSpace } from '../docs/store.ts';
import { notFound } from '../http/errors.ts';
import { requireProject, type AuthUser } from './access.ts';
import { visibleProjects } from './search.ts';
import { requireTicket } from './tickets.ts';

/**
 * Vue en graphe : tout ce que la personne voit (notes, tickets, tableaux blancs, procédures de test) et leurs liens, puis
 * la partie demandée. Les liens viennent des mêmes sources que les rétroliens : liens et mentions des notes et des
 * procédures (index `links`), mentions des descriptions et commentaires des tickets, Fast Elements des tableaux,
 * dépendances et sous-tickets, exigences couvertes par les procédures.
 */

/** Mentions d'un texte : `@[libellé](ticket:12)`, `(doc:5#L3-4)`, `(board:7#image)`, `(test:3#i:…)`. */
const MENTION = /@\[[^\]\n]{1,80}\]\((ticket|doc|board|test):(\d+)(?:#[^)\s]*)?\)/g;
const HAS_MENTION = (column: string): string => `(instr(${column}, '](ticket:') > 0 OR instr(${column}, '](doc:') > 0 OR instr(${column}, '](board:') > 0 OR instr(${column}, '](test:') > 0)`;
const FAST_KINDS: Record<string, GraphNodeKind | undefined> = { note: 'doc', ticket: 'ticket', board: 'board' };

const inList = (ids: Iterable<number>): string => [...ids].join(',') || 'NULL';

interface Universe {
  nodes: Map<string, GraphNodeDTO>;
  edges: GraphEdgeDTO[];
}

/** Tout ce que la personne voit, et les liens entre ces éléments (ceux vers l'invisible sont écartés). */
function universe(ctx: AppContext, user: AuthUser): Universe {
  const { db } = ctx;
  const nodes = new Map<string, GraphNodeDTO>();
  const raw: GraphEdgeDTO[] = [];
  const link = (source: string, target: string, kind: GraphEdgeKind): void => {
    if (source !== target) raw.push({ source, target, kind });
  };

  // Tickets des projets visibles : sous-tickets, dépendances et mentions de la description et des commentaires.
  const projects = new Map(visibleProjects(db, user).map((project) => [project.id, project]));
  if (projects.size) {
    const ids = inList(projects.keys());
    const tickets = db.all<{ id: number; project_id: number; number: number; title: string; status: TicketStatus; parent_id: number | null }>(
      `SELECT id, project_id, number, title, status, parent_id FROM tickets WHERE project_id IN (${ids})`,
    );
    for (const row of tickets) {
      const project = projects.get(row.project_id)!;
      const id = graphNodeId('ticket', row.id);
      nodes.set(id, { id, kind: 'ticket', refId: row.id, title: row.title, group: project.name, groupId: `project:${row.project_id}`, key: `${project.key}-${row.number}`, status: row.status, inScope: true });
      if (row.parent_id !== null) link(id, graphNodeId('ticket', row.parent_id), 'parent');
    }
    const texts = db.all<{ id: number; text: string }>(
      `SELECT id, description AS text FROM tickets WHERE project_id IN (${ids}) AND ${HAS_MENTION('description')}
       UNION ALL
       SELECT c.ticket_id AS id, c.body AS text FROM ticket_comments c JOIN tickets t ON t.id = c.ticket_id
        WHERE t.project_id IN (${ids}) AND c.deleted_at IS NULL AND ${HAS_MENTION('c.body')}`,
    );
    for (const row of texts) {
      for (const match of row.text.matchAll(MENTION)) link(graphNodeId('ticket', row.id), graphNodeId(match[1] as GraphNodeKind, Number(match[2])), 'mention');
    }
    const dependencies = db.all<{ ticket_id: number; target_id: number }>(`SELECT l.ticket_id, l.target_id FROM ticket_links l JOIN tickets t ON t.id = l.ticket_id WHERE t.project_id IN (${ids})`);
    for (const row of dependencies) link(graphNodeId('ticket', row.ticket_id), graphNodeId('ticket', row.target_id), 'dependency');
  }

  // Notes des espaces de documentation visibles : leurs liens (résolus dans leur espace) et leurs mentions.
  const docSpaces = docsEnabled(db) ? new Map(listSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map<number, string>();
  if (docSpaces.size) {
    const trees = new Map<number, DocNodeDTO[]>();
    const tree = (spaceId: number): DocNodeDTO[] => {
      if (!trees.has(spaceId)) trees.set(spaceId, listNodes(db, spaceId));
      return trees.get(spaceId)!;
    };
    const notes = db.all<{ id: number; space_id: number; path: string; links: string | null }>(
      `SELECT id, space_id, path, links FROM doc_nodes WHERE kind = 'markdown' AND deleted_at IS NULL AND space_id IN (${inList(docSpaces.keys())})`,
    );
    for (const row of notes) {
      const id = graphNodeId('doc', row.id);
      nodes.set(id, { id, kind: 'doc', refId: row.id, title: docTitle(row.path), group: docSpaces.get(row.space_id) ?? '', groupId: `docSpace:${row.space_id}`, inScope: true });
    }
    for (const row of notes) {
      if (!row.links) continue;
      let targets: DocLinkTargets;
      try {
        targets = JSON.parse(row.links) as DocLinkTargets;
      } catch {
        continue;
      }
      const from = graphNodeId('doc', row.id);
      for (const target of targets.paths ?? []) {
        const hit = resolveDocLink(tree(row.space_id), row.path, target);
        if (hit?.kind === 'markdown') link(from, graphNodeId('doc', hit.id), 'link');
      }
      for (const doc of targets.docs ?? []) link(from, graphNodeId('doc', doc), 'mention');
      for (const ticket of targets.tickets ?? []) link(from, graphNodeId('ticket', ticket), 'mention');
      for (const board of targets.boards ?? []) link(from, graphNodeId('board', board), 'mention');
      for (const test of targets.tests ?? []) link(from, graphNodeId('test', test), 'mention');
    }
  }

  // Procédures de test des espaces visibles : leurs mentions et les exigences (tickets) qu'elles couvrent.
  const testSpaces = testsEnabled(db) ? new Map(listTestSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map<number, string>();
  if (testSpaces.size) {
    const procedures = db.all<{ id: number; space_id: number; path: string; status: TestProcedureStatus; links: string | null }>(
      `SELECT id, space_id, path, status, links FROM test_nodes WHERE kind = 'procedure' AND deleted_at IS NULL AND space_id IN (${inList(testSpaces.keys())})`,
    );
    for (const row of procedures) {
      const id = graphNodeId('test', row.id);
      nodes.set(id, { id, kind: 'test', refId: row.id, title: testTitle(row.path), group: testSpaces.get(row.space_id) ?? '', groupId: `testSpace:${row.space_id}`, testStatus: row.status, inScope: true });
      let targets: { docs?: number[]; tickets?: number[]; boards?: number[]; tests?: number[]; requirements?: number[]; docRequirements?: number[] };
      try {
        targets = JSON.parse(row.links ?? '{}') as typeof targets;
      } catch {
        continue;
      }
      for (const doc of targets.docs ?? []) link(id, graphNodeId('doc', doc), 'mention');
      for (const ticket of targets.tickets ?? []) link(id, graphNodeId('ticket', ticket), 'mention');
      for (const board of targets.boards ?? []) link(id, graphNodeId('board', board), 'mention');
      for (const test of targets.tests ?? []) link(id, graphNodeId('test', test), 'mention');
      for (const ticket of targets.requirements ?? []) link(id, graphNodeId('ticket', ticket), 'covers');
      for (const note of targets.docRequirements ?? []) link(id, graphNodeId('doc', note), 'covers');
    }
  }

  // Tableaux blancs des espaces visibles : ce que montrent leurs Fast Elements.
  const boardSpaces = boardsEnabled(db) ? new Map(listBoardSpaces(ctx, user).map((space) => [space.id, space.name])) : new Map<number, string>();
  if (boardSpaces.size) {
    const ids = inList(boardSpaces.keys());
    for (const row of db.all<{ id: number; space_id: number; path: string }>(`SELECT id, space_id, path FROM board_nodes WHERE kind = 'board' AND deleted_at IS NULL AND space_id IN (${ids})`)) {
      const id = graphNodeId('board', row.id);
      nodes.set(id, { id, kind: 'board', refId: row.id, title: boardTitle(row.path), group: boardSpaces.get(row.space_id) ?? '', groupId: `boardSpace:${row.space_id}`, inScope: true });
    }
    const refs = db.all<{ id: number; kind: string | null; ref: number | null }>(
      `SELECT b.id AS id, json_extract(e.value, '$.ref.kind') AS kind, json_extract(e.value, '$.ref.id') AS ref
         FROM board_nodes b, json_each(b.elements) e
        WHERE b.kind = 'board' AND b.deleted_at IS NULL AND b.space_id IN (${ids}) AND json_valid(b.elements) AND json_extract(e.value, '$.type') = 'fast'`,
    );
    for (const row of refs) {
      const kind = row.kind ? FAST_KINDS[row.kind] : undefined;
      if (kind && typeof row.ref === 'number') link(graphNodeId('board', row.id), graphNodeId(kind, row.ref), 'embed');
    }
  }

  // Un seul trait par paire et par nature ; rien vers ce que la personne ne voit pas.
  const seen = new Set<string>();
  const edges = raw.filter((edge) => {
    const key = `${edge.source}>${edge.target}>${edge.kind}`;
    if (seen.has(key) || !nodes.has(edge.source) || !nodes.has(edge.target)) return false;
    seen.add(key);
    return true;
  });
  return { nodes, edges };
}

/** Vérifie l'accès à ce qui est demandé ; rend son nom, et son point de départ ou son espace. */
function target(ctx: AppContext, user: AuthUser, scope: GraphScope, id: number): { title: string; root: string | null; group: string | null } {
  switch (scope) {
    case 'doc': {
      const node = requireNode(ctx.db, id);
      requireSpace(ctx, user, node.space_id, 'reader');
      if (node.deleted_at || node.kind !== 'markdown') throw notFound('Fichier introuvable.');
      return { title: docTitle(node.path), root: graphNodeId('doc', id), group: null };
    }
    case 'ticket': {
      const ticket = requireTicket(ctx.db, id);
      const { project } = requireProject(ctx, user, ticket.project_id);
      return { title: `${project.key}-${ticket.number} ${ticket.title}`, root: graphNodeId('ticket', id), group: null };
    }
    case 'board': {
      const { node } = requireBoard(ctx, user, id, 'reader');
      if (node.kind !== 'board') throw notFound('Tableau introuvable.');
      return { title: boardTitle(node.path), root: graphNodeId('board', id), group: null };
    }
    case 'test': {
      const { node } = requireProcedure(ctx, user, id);
      return { title: testTitle(node.path), root: graphNodeId('test', id), group: null };
    }
    case 'docSpace': {
      requireSpace(ctx, user, id, 'reader');
      return { title: listSpaces(ctx, user).find((space) => space.id === id)?.name ?? '', root: null, group: `docSpace:${id}` };
    }
    case 'boardSpace': {
      requireBoardSpace(ctx, user, id, 'reader');
      return { title: listBoardSpaces(ctx, user).find((space) => space.id === id)?.name ?? '', root: null, group: `boardSpace:${id}` };
    }
    case 'testSpace': {
      requireTestSpace(ctx, user, id, 'reader');
      return { title: listTestSpaces(ctx, user).find((space) => space.id === id)?.name ?? '', root: null, group: `testSpace:${id}` };
    }
    case 'project': {
      const { project } = requireProject(ctx, user, id);
      return { title: project.name, root: null, group: `project:${id}` };
    }
  }
}

/**
 * Graphe local d'un élément (ses voisins jusqu'à `depth` pas, dans les deux sens), ou graphe d'un espace (tout ce qu'il
 * contient, et ce qui le relie à l'extérieur, marqué `inScope: false`).
 */
export function buildGraph(ctx: AppContext, user: AuthUser, scope: GraphScope, id: number, depth = 1): GraphDTO {
  const { title, root, group } = target(ctx, user, scope, id);
  const all = universe(ctx, user);
  const around = new Map<string, Set<string>>();
  for (const edge of all.edges) {
    if (!around.has(edge.source)) around.set(edge.source, new Set());
    if (!around.has(edge.target)) around.set(edge.target, new Set());
    around.get(edge.source)!.add(edge.target);
    around.get(edge.target)!.add(edge.source);
  }

  // Distance de chaque point retenu à son point de départ (ou à l'espace).
  const distance = new Map<string, number>();
  if (root !== null) {
    if (!all.nodes.has(root)) {
      // Élément tout juste créé, pas encore dans l'index : il est seul.
      return { scope, rootId: root, title, nodes: [], edges: [], truncated: false };
    }
    distance.set(root, 0);
    let frontier = [root];
    for (let step = 1; step <= Math.min(Math.max(depth, 1), GRAPH_LIMITS.maxDepth) && frontier.length; step++) {
      const next: string[] = [];
      for (const current of frontier) {
        for (const neighbor of around.get(current) ?? []) {
          if (!distance.has(neighbor)) {
            distance.set(neighbor, step);
            next.push(neighbor);
          }
        }
      }
      frontier = next;
    }
  } else {
    for (const node of all.nodes.values()) if (node.groupId === group) distance.set(node.id, 0);
    for (const member of [...distance.keys()]) {
      for (const neighbor of around.get(member) ?? []) if (!distance.has(neighbor)) distance.set(neighbor, 1);
    }
  }

  // Trop de points : on garde les plus proches, puis les plus reliés.
  let kept = [...distance.keys()];
  const truncated = kept.length > GRAPH_LIMITS.nodes;
  if (truncated) {
    const degree = (node: string): number => around.get(node)?.size ?? 0;
    kept = kept.sort((a, b) => distance.get(a)! - distance.get(b)! || degree(b) - degree(a)).slice(0, GRAPH_LIMITS.nodes);
  }
  const keep = new Set(kept);
  return {
    scope,
    rootId: root,
    title,
    nodes: kept.map((node) => ({ ...all.nodes.get(node)!, inScope: root !== null || distance.get(node) === 0 })),
    edges: all.edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target)),
    truncated,
  };
}
