import type { AiChangeDTO, AiTicketFields } from '../../shared/ai.ts';
import { LIMITS, isTicketStatus, statusMeta, type TicketStatus } from '../../shared/constants.ts';
import { childrenByParent, ticketProgress } from '../../shared/progress.ts';
import type { TicketDTO } from '../../shared/types.ts';
import { HttpError, badRequest, forbidden, notFound } from '../http/errors.ts';
import { requireProject, resolveProjectAccess, type ProjectAccess } from '../services/access.ts';
import { createComment, listComments } from '../services/comments.ts';
import { listHistory } from '../services/history.ts';
import { createLink } from '../services/links.ts';
import { buildSnapshot } from '../services/projects.ts';
import { visibleProjects } from '../services/search.ts';
import { createPart, requirePart, updatePart } from '../services/parts.ts';
import { createTicket, foldText, getTicketDTO, listTicketDTOs, moveTicket, requireTicket, ticketKeyOf, updateTicket } from '../services/tickets.ts';
import { BOARD_TOOLS } from './boardTools.ts';
import { DOC_TOOLS } from './docTools.ts';
import { DOC_IMAGE_TOOLS } from './docImageTools.ts';
import { TEST_TOOLS } from './testTools.ts';
import { TEST_EDIT_TOOLS } from './testEditTools.ts';
import { RAG_TOOLS } from './ragTools.ts';
import { VISION_TOOLS } from './visionTools.ts';
import { clip, PROPOSED, record, type ToolContext, type ToolDefinition } from './toolKit.ts';

export type { ToolContext } from './toolKit.ts';

const TICKET_REF = {
  oneOf: [{ type: 'integer' }, { type: 'string' }],
  description: 'Identifiant numérique du ticket ou sa clé lisible (ex. « APP-12 »).',
};

// --- Droits ------------------------------------------------------------------------------------------------------------

export function canRead(tool: ToolContext, projectId: number): ProjectAccess {
  const access = requireProject(tool.ctx, tool.user, projectId);
  if (!access.permissions.has('ai.read')) {
    throw forbidden("L'assistant IA n'a pas accès à ce projet (permission « Interroger l'IA sur le projet »).");
  }
  return access;
}

function canWrite(tool: ToolContext, projectId: number, permission: string): ProjectAccess {
  if (!tool.allowWrite) {
    throw forbidden("Modifications désactivées : la personne doit cocher « Autoriser les modifications » dans le panneau de l'assistant.");
  }
  const access = canRead(tool, projectId);
  if (!access.permissions.has('ai.write')) {
    throw forbidden("Dans ce projet, l'assistant n'est pas autorisé à modifier (permission « Laisser l'IA modifier le projet »).");
  }
  return requireProject(tool.ctx, tool.user, projectId, permission);
}

/** Projets que l'assistant peut lire pour cette personne. */
function readableProjects(tool: ToolContext) {
  return visibleProjects(tool.ctx.db, tool.user).filter((project) => resolveProjectAccess(tool.ctx.db, tool.user, project.id)?.permissions.has('ai.read'));
}

/** Retrouve un ticket par identifiant ou par clé « APP-12 » parmi les projets visibles. */
export function resolveTicket(tool: ToolContext, ref: unknown) {
  if (typeof ref === 'number' || (typeof ref === 'string' && /^\d+$/.test(ref.trim()))) {
    return requireTicket(tool.ctx.db, Number(ref));
  }
  const match = typeof ref === 'string' ? /^([A-Za-z0-9]+)-(\d+)$/.exec(ref.trim()) : null;
  if (!match) throw badRequest('Référence de ticket invalide : utilisez son identifiant ou sa clé (ex. APP-12).');
  const project = readableProjects(tool).find((entry) => entry.key.toUpperCase() === match[1]!.toUpperCase());
  const row = project ? tool.ctx.db.get<{ id: number }>('SELECT id FROM tickets WHERE project_id = ? AND number = ?', project.id, Number(match[2])) : undefined;
  if (!row) throw notFound(`Ticket ${ref} introuvable.`);
  return requireTicket(tool.ctx.db, row.id);
}

// --- Présentation compacte ----------------------------------------------------------------------------------------------

interface Names {
  key: string;
  users: Map<number, string>;
  columns: Map<TicketStatus, string>;
  categories: Map<number, string>;
  priorities: Map<number, string>;
  components: Map<number, string>;
  deliveries: Map<number, string>;
  complete: readonly TicketStatus[];
  /** Champs personnalisés du projet. */
  custom: Array<{ id: string; label: string; type: string }>;
  /** Sous-tickets de chaque parent (avancement des parents). */
  children: Map<number, TicketDTO[]>;
}

function namesOf(tool: ToolContext, access: ProjectAccess): Names {
  const snapshot = buildSnapshot(tool.ctx.db, access);
  return {
    key: snapshot.project.key,
    users: new Map(snapshot.users.map((user) => [user.id, user.name])),
    columns: new Map(snapshot.project.settings.columns.map((column) => [column.status, column.label])),
    categories: new Map(snapshot.categories.map((entry) => [entry.id, entry.name])),
    priorities: new Map(snapshot.priorities.map((entry) => [entry.id, entry.name])),
    components: new Map(snapshot.components.map((entry) => [entry.id, entry.name])),
    deliveries: new Map(snapshot.deliveries.map((entry) => [entry.id, entry.name])),
    complete: snapshot.project.settings.completeStatuses,
    custom: snapshot.project.settings.customFields,
    children: childrenByParent(snapshot.tickets),
  };
}

function ticketLine(ticket: TicketDTO, names: Names) {
  return {
    id: ticket.id,
    key: `${names.key}-${ticket.number}`,
    title: ticket.title,
    status: `${ticket.status} (${names.columns.get(ticket.status) ?? statusMeta(ticket.status).label})`,
    priority: ticket.priorityId ? (names.priorities.get(ticket.priorityId) ?? null) : null,
    assignees: ticket.assignees.map((assignee) => names.users.get(assignee.userId) ?? `#${assignee.userId}`),
    progress: ticketProgress(ticket, names.complete, names.children.get(ticket.id)),
    endDate: ticket.endDate,
    delivery: ticket.deliveryId ? (names.deliveries.get(ticket.deliveryId) ?? null) : null,
  };
}

function ticketDetail(tool: ToolContext, ticket: TicketDTO, names: Names) {
  const keyOf = (id: number) => {
    const other = tool.ctx.db.get<{ project_id: number; number: number }>('SELECT project_id, number FROM tickets WHERE id = ?', id);
    return other ? ticketKeyOf(tool.ctx.db, other) : `#${id}`;
  };
  return {
    ...ticketLine(ticket, names),
    projectId: ticket.projectId,
    description: clip(ticket.description, 6_000),
    category: ticket.categoryId ? (names.categories.get(ticket.categoryId) ?? null) : null,
    components: ticket.componentIds.map((id) => names.components.get(id) ?? `#${id}`),
    startDate: ticket.startDate,
    parts: ticket.parts.map((part) => ({ id: part.id, assignee: part.userId ? names.users.get(part.userId) : undefined, done: part.done, progress: part.progress, note: part.note || undefined })),
    dependencies: ticket.links.map((link) => ({ reason: link.reason, target: keyOf(link.targetId) })),
    parent: ticket.parentId ? keyOf(ticket.parentId) : undefined,
    customFields: Object.fromEntries(
      names.custom.flatMap((field) => {
        const value = ticket.customFields[field.id];
        if (value === undefined) return [];
        return [[field.label, field.type === 'user' ? (names.users.get(Number(value)) ?? `#${String(value)}`) : value]];
      }),
    ),
    subTickets: tool.ctx.db.all<{ id: number }>('SELECT id FROM tickets WHERE parent_id = ? ORDER BY number', ticket.id).map((child) => keyOf(child.id)),
    comments: listComments(tool.ctx.db, ticket.id)
      .filter((comment) => !comment.deleted)
      .slice(-20)
      .map((comment) => ({ author: comment.userId ? names.users.get(comment.userId) : null, at: comment.createdAt, body: clip(comment.body, 800) })),
    recentHistory: listHistory(tool.ctx.db, ticket.id)
      .slice(0, 15)
      .map((entry) => ({ at: entry.createdAt, by: entry.userId ? names.users.get(entry.userId) : null, via: entry.via ?? undefined, change: entry.data })),
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    completedAt: ticket.completedAt,
  };
}

/** Accepte un identifiant ou un nom (casse et accents ignorés) pour une liste du projet. */
function pickByName(map: Map<number, string>, value: unknown, what: string): number | null {
  if (value === null || value === '' || value === undefined) return null;
  if (typeof value === 'number' && map.has(value)) return value;
  const wanted = foldText(String(value));
  for (const [id, name] of map) {
    if (foldText(name) === wanted) return id;
  }
  throw badRequest(`${what} inconnu(e) : « ${String(value)} ». Valeurs possibles : ${[...map.values()].join(', ') || 'aucune'}.`);
}

function pickUsers(names: Names, value: unknown): number[] {
  if (!Array.isArray(value)) throw badRequest('assignees doit être une liste de personnes.');
  return value.map((entry) => pickByName(names.users, entry, 'Personne')!).filter((id) => id !== null);
}

/** Statut d'une colonne du projet : sa clé (`todo`, `col-…`) ou son nom affiché. */
function pickStatus(names: Names, value: unknown): TicketStatus {
  if (isTicketStatus(value) && names.columns.has(value)) return value;
  const wanted = foldText(String(value ?? ''));
  for (const [status, label] of names.columns) {
    if (foldText(label) === wanted) return status;
  }
  throw badRequest(`Statut inconnu : utilisez ${[...names.columns].map(([status, label]) => `${status} (${label})`).join(', ')}.`);
}

function isoDate(value: unknown, field: string): string | null {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  throw badRequest(`${field} doit être une date AAAA-MM-JJ (ou null).`);
}

function ticketFields(tool: ToolContext, names: Names, args: Record<string, unknown>): AiTicketFields {
  const input: AiTicketFields = {};
  if (typeof args.title === 'string') input.title = args.title.trim().slice(0, 200);
  if (typeof args.description === 'string') input.description = args.description.slice(0, 20_000);
  if ('status' in args && args.status !== undefined) input.status = pickStatus(names, args.status);
  if ('priority' in args) input.priorityId = pickByName(names.priorities, args.priority, 'Priorité');
  if ('category' in args) input.categoryId = pickByName(names.categories, args.category, 'Catégorie');
  if ('delivery' in args) input.deliveryId = pickByName(names.deliveries, args.delivery, 'Livraison');
  if ('components' in args && Array.isArray(args.components)) input.componentIds = args.components.map((entry) => pickByName(names.components, entry, 'Composant')!).filter((id) => id !== null);
  if ('assignees' in args && args.assignees !== undefined) input.assigneeIds = pickUsers(names, args.assignees);
  if ('startDate' in args) input.startDate = isoDate(args.startDate, 'startDate');
  if ('endDate' in args) input.endDate = isoDate(args.endDate, 'endDate');
  if (typeof args.progress === 'number') input.progress = Math.max(0, Math.min(100, Math.round(args.progress)));
  if ('parent' in args) input.parentId = args.parent === null || args.parent === '' ? null : resolveTicket(tool, args.parent).id;
  return input;
}

const STATUS_HELP = 'Colonne du Kanban : backlog, todo, in_progress, blocked, review, done, ou une colonne ajoutée au projet (clé col-… ou nom affiché, voir get_project).';

const FIELD_PROPERTIES = {
  title: { type: 'string' },
  description: { type: 'string', description: 'Markdown. Mentions : @[Nom](user:ID) ou @[CLÉ-12](ticket:ID).' },
  status: { type: 'string', description: STATUS_HELP },
  priority: { type: ['string', 'null'], description: 'Nom de la priorité du projet (ou null).' },
  category: { type: ['string', 'null'], description: 'Nom de la catégorie (ou null).' },
  delivery: { type: ['string', 'null'], description: 'Nom de la livraison (ou null).' },
  components: { type: 'array', items: { type: 'string' }, description: 'Noms des composants (remplace la liste).' },
  assignees: { type: 'array', items: { type: 'string' }, description: 'Noms des membres assignés (remplace la liste).' },
  startDate: { type: ['string', 'null'], description: 'AAAA-MM-JJ' },
  endDate: { type: ['string', 'null'], description: 'AAAA-MM-JJ' },
  progress: { type: 'integer', minimum: 0, maximum: 100, description: 'Avancement manuel (tickets sans assigné).' },
  parent: { oneOf: [{ type: 'integer' }, { type: 'string' }, { type: 'null' }], description: 'Ticket parent (clé ou identifiant, même projet) : fait de ce ticket un sous-ticket ; null pour le détacher.' },
};

// --- Modifications (faites ou proposées) ---------------------------------------------------------------------------------

/** Valeurs actuelles des champs qui vont changer (pour pouvoir annuler). */
function currentFields(ticket: TicketDTO, keys: Array<keyof AiTicketFields>): AiTicketFields {
  const all: Required<AiTicketFields> = {
    title: ticket.title,
    description: ticket.description,
    status: ticket.status,
    priorityId: ticket.priorityId,
    categoryId: ticket.categoryId,
    deliveryId: ticket.deliveryId,
    componentIds: ticket.componentIds,
    assigneeIds: ticket.assignees.map((assignee) => assignee.userId),
    startDate: ticket.startDate,
    endDate: ticket.endDate,
    progress: ticket.progress,
    parentId: ticket.parentId,
  };
  return Object.fromEntries(keys.map((key) => [key, all[key]])) as AiTicketFields;
}

/** Différences lisibles entre deux états d'un ticket (noms plutôt qu'identifiants). */
function describeFields(tool: ToolContext, names: Names, before: AiTicketFields, after: AiTicketFields): AiChangeDTO['diff'] {
  const show = (key: keyof AiTicketFields, value: unknown): string | null => {
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return null;
    switch (key) {
      case 'status':
        return names.columns.get(value as TicketStatus) ?? String(value);
      case 'priorityId':
        return names.priorities.get(value as number) ?? `#${String(value)}`;
      case 'categoryId':
        return names.categories.get(value as number) ?? `#${String(value)}`;
      case 'deliveryId':
        return names.deliveries.get(value as number) ?? `#${String(value)}`;
      case 'componentIds':
        return (value as number[]).map((id) => names.components.get(id) ?? `#${id}`).join(', ');
      case 'assigneeIds':
        return (value as number[]).map((id) => names.users.get(id) ?? `#${id}`).join(', ');
      case 'progress':
        return `${String(value)} %`;
      case 'description':
        return clip(String(value), 400);
      case 'parentId': {
        const parent = tool.ctx.db.get<{ project_id: number; number: number; title: string }>('SELECT project_id, number, title FROM tickets WHERE id = ?', value as number);
        return parent ? `${ticketKeyOf(tool.ctx.db, parent)} — ${clip(parent.title, 60)}` : `#${String(value)}`;
      }
      default:
        return String(value);
    }
  };
  return (Object.keys(after) as Array<keyof AiTicketFields>)
    .map((key) => ({ field: key, from: show(key, before[key]), to: show(key, after[key]) }))
    .filter((entry) => entry.from !== entry.to);
}

/** Modifie (ou propose de modifier) un ticket, en gardant l'état d'avant pour pouvoir annuler. */
function changeTicket(tool: ToolContext, names: Names, ticketId: number, fields: AiTicketFields, apply: (fields: AiTicketFields) => TicketDTO) {
  const current = getTicketDTO(tool.ctx.db, ticketId);
  const before = currentFields(current, Object.keys(fields) as Array<keyof AiTicketFields>);
  const diff = describeFields(tool, names, before, fields);
  if (!diff.length) return { unchanged: true, ticket: ticketLine(current, names) };
  const key = `${names.key}-${current.number}`;
  const change = { label: fields.status && Object.keys(fields).length === 1 ? `Déplacement de ${key}` : `Modification de ${key}`, projectId: current.projectId, ticketKey: key, diff, action: { kind: 'ticket.update' as const, ticketId, before, after: fields } };
  if (tool.propose) {
    record(tool, change);
    return { proposed: true, message: PROPOSED, fields: Object.keys(fields) };
  }
  const ticket = apply(fields);
  record(tool, change);
  return { updated: ticketLine(ticket, names), fields: Object.keys(fields) };
}

// --- Recherche ---------------------------------------------------------------------------------------------------------

function searchTickets(tool: ToolContext, query: string, projectId: number | null, limit: number) {
  const tokens = foldText(query).split(/\s+/).filter(Boolean);
  if (!tokens.length) throw badRequest('Indiquez des mots à rechercher.');
  const projects = readableProjects(tool).filter((project) => projectId === null || project.id === projectId);
  const results: Array<{ score: number; hit: Record<string, unknown> }> = [];
  for (const project of projects) {
    const access = canRead(tool, project.id);
    const names = namesOf(tool, access);
    for (const ticket of listTicketDTOs(tool.ctx.db, project.id)) {
      const key = `${project.key}-${ticket.number}`;
      const comments = listComments(tool.ctx.db, ticket.id).filter((comment) => !comment.deleted).map((comment) => comment.body);
      const fields: Record<string, string> = {
        key,
        title: ticket.title,
        description: ticket.description,
        status: `${ticket.status} ${names.columns.get(ticket.status) ?? ''}`,
        priority: ticket.priorityId ? (names.priorities.get(ticket.priorityId) ?? '') : '',
        category: ticket.categoryId ? (names.categories.get(ticket.categoryId) ?? '') : '',
        components: ticket.componentIds.map((id) => names.components.get(id) ?? '').join(' '),
        delivery: ticket.deliveryId ? (names.deliveries.get(ticket.deliveryId) ?? '') : '',
        assignees: ticket.assignees.map((assignee) => names.users.get(assignee.userId) ?? '').join(' '),
        parts: ticket.parts.map((part) => part.note).join(' · '),
        dependencies: ticket.links.map((link) => link.reason).join(' '),
        comments: comments.join(' · '),
      };
      const folded = Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, foldText(value)]));
      const all = Object.values(folded).join(' \n ');
      if (!tokens.every((token) => all.includes(token))) continue;
      const matched = Object.keys(folded).filter((name) => tokens.some((token) => folded[name]!.includes(token)));
      const score = (folded.key === tokens.join(' ') ? 100 : 0) + (matched.includes('title') ? 10 : 0) + matched.length;
      const where = matched.find((name) => !['key', 'title'].includes(name));
      const snippetSource = where ? fields[where]! : '';
      const index = where ? foldText(snippetSource).indexOf(tokens.find((token) => folded[where]!.includes(token))!) : -1;
      results.push({
        score,
        hit: { ...ticketLine(ticket, names), project: project.name, matchedIn: matched, snippet: index >= 0 ? clip(snippetSource.slice(Math.max(0, index - 60), index + 160), 240) : undefined },
      });
    }
  }
  results.sort((a, b) => b.score - a.score);
  return { total: results.length, tickets: results.slice(0, limit).map((entry) => entry.hit) };
}

// --- Catalogue d'outils ------------------------------------------------------------------------------------------------

export const TOOLS: ToolDefinition[] = [
  {
    name: 'list_projects',
    description: "Liste les projets que l'assistant peut lire, avec leur nombre de tickets.",
    parameters: { type: 'object', properties: {} },
    write: false,
    label: () => 'Liste des projets',
    run: (tool) =>
      readableProjects(tool).map((project) => ({
        id: project.id,
        key: project.key,
        name: project.name,
        archived: project.archived === 1,
        tickets: tool.ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tickets WHERE project_id = ?', project.id)?.n ?? 0,
      })),
  },
  {
    name: 'get_project',
    description: 'Configuration et état d’un projet : colonnes, priorités, catégories, composants, livraisons, membres, tickets par colonne.',
    parameters: { type: 'object', properties: { projectId: { type: 'integer' } }, required: ['projectId'] },
    write: false,
    label: () => 'Lecture du projet',
    run: (tool, args) => {
      const access = canRead(tool, Number(args.projectId));
      const snapshot = buildSnapshot(tool.ctx.db, access);
      tool.cite({ kind: 'project', id: snapshot.project.id, label: snapshot.project.name, detail: snapshot.project.key });
      const byStatus = Object.fromEntries(snapshot.project.settings.columns.map((column) => [column.status, { label: column.label, count: snapshot.tickets.filter((ticket) => ticket.status === column.status).length }]));
      return {
        id: snapshot.project.id,
        key: snapshot.project.key,
        name: snapshot.project.name,
        description: clip(snapshot.project.description),
        archived: snapshot.project.archived,
        columns: byStatus,
        completeStatuses: snapshot.project.settings.completeStatuses,
        priorities: snapshot.priorities.map((entry) => entry.name),
        categories: snapshot.categories.map((entry) => entry.name),
        components: snapshot.components.map((entry) => entry.name),
        deliveries: snapshot.deliveries.map((entry) => ({ name: entry.name, startDate: entry.startDate, endDate: entry.endDate })),
        members: snapshot.users.map((user) => ({ id: user.id, name: user.name })),
        yourPermissions: [...access.permissions],
      };
    },
  },
  {
    name: 'list_tickets',
    description: 'Tickets d’un projet, filtrables par colonne, personne assignée, priorité ou texte. Retourne des lignes compactes.',
    parameters: {
      type: 'object',
      properties: {
        projectId: { type: 'integer' },
        status: { type: 'array', items: { type: 'string' }, description: STATUS_HELP },
        assignee: { type: 'string', description: 'Nom d’un membre, ou « none » pour les tickets sans assigné.' },
        priority: { type: 'string' },
        text: { type: 'string', description: 'Mots à trouver dans le titre ou la description.' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['projectId'],
    },
    write: false,
    label: () => 'Liste des tickets',
    run: (tool, args) => {
      const access = canRead(tool, Number(args.projectId));
      const names = namesOf(tool, access);
      const statuses = Array.isArray(args.status) ? args.status.map((entry) => pickStatus(names, entry)) : [];
      const assignee = typeof args.assignee === 'string' && args.assignee !== 'none' ? pickByName(names.users, args.assignee, 'Personne') : null;
      const priority = typeof args.priority === 'string' ? pickByName(names.priorities, args.priority, 'Priorité') : null;
      const text = typeof args.text === 'string' ? foldText(args.text) : '';
      const tickets = listTicketDTOs(tool.ctx.db, access.project.id)
        .filter((ticket) => !statuses.length || statuses.includes(ticket.status))
        .filter((ticket) => (args.assignee === 'none' ? ticket.assignees.length === 0 : assignee === null || ticket.assignees.some((entry) => entry.userId === assignee)))
        .filter((ticket) => priority === null || ticket.priorityId === priority)
        .filter((ticket) => !text || foldText(`${ticket.title} ${ticket.description}`).includes(text))
        .sort((a, b) => a.number - b.number);
      const limit = Math.min(200, Math.max(1, Number(args.limit) || 60));
      return { total: tickets.length, tickets: tickets.slice(0, limit).map((ticket) => ticketLine(ticket, names)) };
    },
  },
  {
    name: 'get_ticket',
    description: 'Détail complet d’un ticket : description, parts, sous-tâches, sous-tickets et parent, dépendances, commentaires récents et historique.',
    parameters: { type: 'object', properties: { ticket: TICKET_REF }, required: ['ticket'] },
    write: false,
    label: (args) => `Lecture de ${String(args.ticket)}`,
    run: (tool, args) => {
      const row = resolveTicket(tool, args.ticket);
      const access = canRead(tool, row.project_id);
      const ticket = getTicketDTO(tool.ctx.db, row.id);
      tool.cite({ kind: 'ticket', id: ticket.id, label: `${ticketKeyOf(tool.ctx.db, row)} — ${clip(ticket.title, 80)}`, detail: access.project.name, projectId: row.project_id });
      return ticketDetail(tool, ticket, namesOf(tool, access));
    },
  },
  {
    name: 'search',
    description:
      'Recherche dans les tickets sur tous les champs (clé, titre, description, commentaires, sous-tâches, assignés et leurs missions, priorité, catégorie, composants, livraison, dépendances). Tous les mots doivent apparaître. Sans projectId, cherche dans tous les projets lisibles.',
    parameters: { type: 'object', properties: { query: { type: 'string' }, projectId: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'] },
    write: false,
    label: (args) => `Recherche « ${clip(String(args.query ?? ''), 40)} »`,
    run: (tool, args) => searchTickets(tool, String(args.query ?? ''), args.projectId ? Number(args.projectId) : null, Math.min(50, Math.max(1, Number(args.limit) || 15))),
  },
  {
    name: 'create_ticket',
    description: 'Crée un ticket dans un projet (avec `parent`, un sous-ticket).',
    parameters: { type: 'object', properties: { projectId: { type: 'integer' }, ...FIELD_PROPERTIES }, required: ['projectId', 'title'] },
    write: true,
    label: (args) => `Création de « ${clip(String(args.title ?? ''), 40)} »`,
    run: (tool, args) => {
      const access = canWrite(tool, Number(args.projectId), 'ticket.create');
      const names = namesOf(tool, access);
      const fields = ticketFields(tool, names, args);
      if (!fields.title) throw badRequest('title est obligatoire.');
      const input = { ...fields, title: fields.title };
      const diff = describeFields(tool, names, {}, input);
      if (tool.propose) {
        record(tool, { label: `Création de « ${clip(input.title, 60)} »`, projectId: access.project.id, ticketKey: null, diff, action: { kind: 'ticket.create', projectId: access.project.id, fields: input, ticketId: null } });
        return { proposed: true, message: PROPOSED };
      }
      const ticket = createTicket(tool.ctx, tool.actor, access.project.id, input);
      const key = `${names.key}-${ticket.number}`;
      record(tool, { label: `Création de ${key}`, projectId: access.project.id, ticketKey: key, diff, action: { kind: 'ticket.create', projectId: access.project.id, fields: input, ticketId: ticket.id } });
      return { created: ticketLine(ticket, names) };
    },
  },
  {
    name: 'update_ticket',
    description: 'Modifie les champs d’un ticket (seuls les champs fournis changent). Pour changer de colonne, préférez move_ticket.',
    parameters: { type: 'object', properties: { ticket: TICKET_REF, ...FIELD_PROPERTIES }, required: ['ticket'] },
    write: true,
    label: (args) => `Modification de ${String(args.ticket)}`,
    run: (tool, args) => {
      const row = resolveTicket(tool, args.ticket);
      const access = canWrite(tool, row.project_id, 'ticket.edit');
      const names = namesOf(tool, access);
      const fields = ticketFields(tool, names, args);
      if (!Object.keys(fields).length) throw badRequest('Aucun champ à modifier.');
      return changeTicket(tool, names, row.id, fields, (after) => updateTicket(tool.ctx, tool.actor, row.id, after));
    },
  },
  {
    name: 'move_ticket',
    description: 'Déplace un ticket dans une autre colonne du Kanban (en fin de colonne).',
    parameters: { type: 'object', properties: { ticket: TICKET_REF, status: { type: 'string', description: STATUS_HELP } }, required: ['ticket', 'status'] },
    write: true,
    label: (args) => `Déplacement de ${String(args.ticket)}`,
    run: (tool, args) => {
      const row = resolveTicket(tool, args.ticket);
      const access = canWrite(tool, row.project_id, 'ticket.edit');
      const status = pickStatus(namesOf(tool, access), args.status);
      return changeTicket(tool, namesOf(tool, access), row.id, { status }, () => moveTicket(tool.ctx, tool.actor, row.id, { status, beforeId: null }));
    },
  },
  {
    name: 'add_comment',
    description: 'Ajoute un commentaire sur un ticket (Markdown léger, mentions @[Nom](user:ID)).',
    parameters: { type: 'object', properties: { ticket: TICKET_REF, body: { type: 'string' } }, required: ['ticket', 'body'] },
    write: true,
    label: (args) => `Commentaire sur ${String(args.ticket)}`,
    run: (tool, args) => {
      const row = resolveTicket(tool, args.ticket);
      canWrite(tool, row.project_id, 'comment.create');
      const body = String(args.body ?? '').trim().slice(0, 5_000);
      if (!body) throw badRequest('body est vide.');
      const key = ticketKeyOf(tool.ctx.db, row);
      const base = { label: `Commentaire sur ${key}`, projectId: row.project_id, ticketKey: key, diff: [{ field: 'comment', from: null, to: clip(body, 400) }] };
      if (tool.propose) {
        record(tool, { ...base, action: { kind: 'comment.create', ticketId: row.id, body, commentId: null } });
        return { proposed: true, message: PROPOSED };
      }
      const comment = createComment(tool.ctx, tool.actor, row.id, { body });
      record(tool, { ...base, action: { kind: 'comment.create', ticketId: row.id, body, commentId: comment.id } });
      return { commentId: comment.id };
    },
  },
  {
    name: 'add_part',
    description: 'Ajoute une ligne d’avancement à un ticket. Pour un vrai ticket enfant, utilisez create_ticket avec `parent`.',
    parameters: { type: 'object', properties: { ticket: TICKET_REF, note: { type: 'string', description: 'Ce qu’il y a à faire.' }, assignee: { type: 'string', description: 'Nom d’un membre (facultatif).' } }, required: ['ticket', 'note'] },
    write: true,
    label: (args) => `Ligne d’avancement sur ${String(args.ticket)}`,
    run: (tool, args) => {
      const row = resolveTicket(tool, args.ticket);
      const access = canWrite(tool, row.project_id, 'ticket.edit');
      const names = namesOf(tool, access);
      const note = String(args.note ?? '').trim().slice(0, LIMITS.partNoteMax);
      if (!note) throw badRequest('note est vide.');
      const userId = typeof args.assignee === 'string' ? pickByName(names.users, args.assignee, 'Personne') : null;
      const key = ticketKeyOf(tool.ctx.db, row);
      const base = { label: `Ligne d’avancement sur ${key}`, projectId: row.project_id, ticketKey: key, diff: [{ field: 'part', from: null, to: userId ? `${note} (${names.users.get(userId)})` : note }] };
      if (tool.propose) {
        record(tool, { ...base, action: { kind: 'part.create', ticketId: row.id, note, userId, partId: null } });
        return { proposed: true, message: PROPOSED };
      }
      const known = new Set(getTicketDTO(tool.ctx.db, row.id).parts.map((part) => part.id));
      const ticket = createPart(tool.ctx, tool.actor, row.id, { note, userId });
      const created = ticket.parts.find((part) => !known.has(part.id));
      record(tool, { ...base, action: { kind: 'part.create', ticketId: row.id, note, userId, partId: created?.id ?? null } });
      return { parts: ticket.parts.map((part) => ({ id: part.id, note: part.note, done: part.done })) };
    },
  },
  {
    name: 'set_part',
    description: 'Termine, rouvre ou réécrit une ligne d’avancement (identifiant donné par get_ticket).',
    parameters: { type: 'object', properties: { partId: { type: 'integer' }, done: { type: 'boolean' }, note: { type: 'string' } }, required: ['partId'] },
    write: true,
    label: () => 'Mise à jour d’une ligne d’avancement',
    run: (tool, args) => {
      const part = requirePart(tool.ctx.db, Number(args.partId));
      const row = requireTicket(tool.ctx.db, part.ticket_id);
      canWrite(tool, row.project_id, 'ticket.edit');
      const after = {
        ...(typeof args.done === 'boolean' && args.done !== (part.done === 1) ? { done: args.done } : {}),
        ...(typeof args.note === 'string' && args.note.trim() && args.note.trim() !== part.note ? { note: args.note.trim().slice(0, LIMITS.partNoteMax) } : {}),
      };
      if (!Object.keys(after).length) return { unchanged: true };
      const before = { ...('done' in after ? { done: part.done === 1 } : {}), ...('note' in after ? { note: part.note } : {}) };
      const key = ticketKeyOf(tool.ctx.db, row);
      const yesNo = (value: boolean | undefined) => (value === undefined ? null : value ? 'terminée' : 'à faire');
      const diff = [
        ...('note' in after ? [{ field: 'part', from: before.note ?? null, to: after.note ?? null }] : []),
        ...('done' in after ? [{ field: 'partDone', from: yesNo(before.done), to: yesNo(after.done) }] : []),
      ];
      const change = { label: `Ligne « ${clip(part.note, 40)} » (${key})`, projectId: row.project_id, ticketKey: key, diff, action: { kind: 'part.update' as const, ticketId: row.id, partId: part.id, before, after } };
      if (tool.propose) {
        record(tool, change);
        return { proposed: true, message: PROPOSED };
      }
      const ticket = updatePart(tool.ctx, tool.actor, part.id, after);
      record(tool, change);
      return { parts: ticket.parts.map((entry) => ({ id: entry.id, note: entry.note, done: entry.done })) };
    },
  },
  {
    name: 'add_dependency',
    description: 'Ajoute une dépendance entre deux tickets du même projet (raison : « Bloqué par », « Bloque », « Dépend de », « Lié à », « Duplique »… ou texte libre).',
    parameters: { type: 'object', properties: { ticket: TICKET_REF, target: TICKET_REF, reason: { type: 'string' } }, required: ['ticket', 'target', 'reason'] },
    write: true,
    label: (args) => `Dépendance ${String(args.ticket)} → ${String(args.target)}`,
    run: (tool, args) => {
      const row = resolveTicket(tool, args.ticket);
      const target = resolveTicket(tool, args.target);
      canWrite(tool, row.project_id, 'ticket.edit');
      const reason = String(args.reason ?? 'Lié à').trim().slice(0, 60) || 'Lié à';
      const key = ticketKeyOf(tool.ctx.db, row);
      const base = { label: `Dépendance ${key} → ${ticketKeyOf(tool.ctx.db, target)}`, projectId: row.project_id, ticketKey: key, diff: [{ field: 'link', from: null, to: `${reason} ${ticketKeyOf(tool.ctx.db, target)}` }] };
      if (tool.propose) {
        record(tool, { ...base, action: { kind: 'link.create', ticketId: row.id, targetId: target.id, reason, linkId: null } });
        return { proposed: true, message: PROPOSED };
      }
      const known = new Set(getTicketDTO(tool.ctx.db, row.id).links.map((link) => link.id));
      const ticket = createLink(tool.ctx, tool.actor, row.id, { targetId: target.id, reason });
      const created = ticket.links.find((link) => !known.has(link.id));
      record(tool, { ...base, action: { kind: 'link.create', ticketId: row.id, targetId: target.id, reason, linkId: created?.id ?? null } });
      return { dependencies: ticket.links.length };
    },
  },
  ...DOC_TOOLS,
  ...DOC_IMAGE_TOOLS,
  ...RAG_TOOLS,
  ...BOARD_TOOLS,
  ...TEST_TOOLS,
  ...TEST_EDIT_TOOLS,
  ...VISION_TOOLS,
];

/** Outils proposés au modèle : l'écriture si la personne l'a autorisée, la documentation, les tableaux et les tests s'ils sont activés. */
export function availableTools(allowWrite: boolean, docs: boolean, boards = false, vision = false, render = false, rag = false, tests = false): ToolDefinition[] {
  return TOOLS.filter((tool) => (allowWrite || !tool.write) && (docs || !tool.docs) && (boards || !tool.boards) && (tests || !tool.tests) && (vision || !tool.vision) && (render || !tool.render) && (rag || !tool.rag));
}

/** Exécute un outil ; une erreur devient un message pour le modèle, pas un échec de la discussion. */
export async function runTool(tool: ToolContext, name: string, rawArgs: string): Promise<{ ok: boolean; result: unknown }> {
  const definition = TOOLS.find((entry) => entry.name === name);
  if (!definition) return { ok: false, result: { error: `Outil inconnu : ${name}` } };
  let args: Record<string, unknown>;
  try {
    args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
  } catch {
    return { ok: false, result: { error: 'Arguments JSON invalides.' } };
  }
  try {
    return { ok: true, result: await definition.run(tool, args) };
  } catch (error) {
    const message = error instanceof HttpError ? error.message : error instanceof Error ? error.message : String(error);
    return { ok: false, result: { error: message } };
  }
}

export function toolLabel(name: string, rawArgs: string): string {
  const definition = TOOLS.find((entry) => entry.name === name);
  try {
    return definition ? definition.label(rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {}) : name;
  } catch {
    return definition?.label({}) ?? name;
  }
}
