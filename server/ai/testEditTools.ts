import type { AiCampaignFields } from '../../shared/ai.ts';
import { docTitle } from '../../shared/docs.ts';
import { parseDocTarget, type TestDocRequirement } from '../../shared/testDocTargets.ts';
import {
  applyOps,
  itemNumbers,
  newChapter,
  newItem,
  newNote,
  sanitizeProcedure,
  TEST_CAMPAIGN_STATUSES,
  TEST_NOTE_KINDS,
  TEST_PRIORITIES,
  TEST_PROCEDURE_STATUSES,
  testId,
  testTitle,
  type TestChapter,
  type TestOp,
  type TestProcedure,
  type TestStep,
} from '../../shared/testing.ts';
import { listSpaces } from '../docs/store.ts';
import { badRequest } from '../http/errors.ts';
import { addRuns, createCampaign, getCampaign, requireCampaign, updateCampaign } from '../testing/campaigns.ts';
import { checkDocRequirements } from '../testing/docRequirements.ts';
import { applyProcedureOps, readProcedure, requireProcedure, requireTestSpace } from '../testing/store.ts';
import { clip, PROPOSED, record, type ToolContext, type ToolDefinition } from './toolKit.ts';
import { canRead, resolveTicket } from './tools.ts';

/**
 * Outils d'écriture de l'assistant sur les tests (avec « Autoriser les modifications ») : modifier une procédure par
 * petites opérations (les images des items et ce que d'autres modifient en même temps restent en place), créer et
 * modifier des campagnes. Chaque modification s'annule depuis le panneau.
 */

const MAX_CHANGES = 60;

type Raw = Record<string, unknown>;
const asRaw = (value: unknown): Raw => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {});
const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** Chapitre désigné par son identifiant, ou par son numéro (« 2 »). */
function chapterOf(doc: TestProcedure, ref: unknown): TestChapter {
  const text = String(ref ?? '').trim();
  const chapter = /^\d+$/.test(text) ? doc.chapters[Number(text) - 1] : doc.chapters.find((entry) => entry.id === text);
  if (!chapter) throw badRequest(`Chapitre introuvable : « ${text} » (identifiant ou numéro donnés par read_test).`);
  return chapter;
}

/** Étape désignée par son identifiant, ou un item par son numéro (« 2.3 »). */
function stepOf(doc: TestProcedure, ref: unknown): { chapter: TestChapter; index: number; step: TestStep } {
  const text = String(ref ?? '').trim();
  const byNumber = /^\d+\.\d+$/.test(text) ? [...itemNumbers(doc)].find(([, number]) => number === text)?.[0] : undefined;
  const id = byNumber ?? text;
  for (const chapter of doc.chapters) {
    const index = chapter.steps.findIndex((step) => step.id === id);
    if (index >= 0) return { chapter, index, step: chapter.steps[index]! };
  }
  throw badRequest(`Item introuvable : « ${text} » (identifiant ou numéro donnés par read_test).`);
}

/** Items écrits par le modèle : `{ action, expected }`, ou un encart `{ note, kind }`. */
function stepsOf(raw: unknown): TestStep[] {
  return (Array.isArray(raw) ? raw : []).slice(0, 100).map((entry) => {
    const source = asRaw(entry);
    if (typeof source.note === 'string') {
      const kind = TEST_NOTE_KINDS.includes(source.kind as never) ? (source.kind as (typeof TEST_NOTE_KINDS)[number]) : 'info';
      return { ...newNote(kind), text: source.note };
    }
    return { ...newItem(), action: textOf(source.action) ?? '', expected: textOf(source.expected) ?? '' };
  });
}

/** Note de la documentation désignée par une cible `nom:étiquette[:zones]`, lisible par la personne. */
function docRequirementOf(tool: ToolContext, target: string): TestDocRequirement {
  const parsed = parseDocTarget(target);
  if ('error' in parsed) throw badRequest(`Cible de document illisible : « ${target} » (nom:étiquette, puis au besoin :l10-15,#Titre,<id>).`);
  const spaces = listSpaces(tool.ctx, tool.user).map((space) => space.id);
  const notes = spaces.length
    ? tool.ctx.db.all<{ id: number; path: string }>(`SELECT id, path FROM doc_nodes WHERE kind = 'markdown' AND deleted_at IS NULL AND space_id IN (${spaces.join(',')}) ORDER BY updated_at DESC`)
    : [];
  const wanted = parsed.name.toLowerCase();
  const note = /^\d+$/.test(parsed.name) ? notes.find((entry) => entry.id === Number(parsed.name)) : notes.find((entry) => docTitle(entry.path).toLowerCase() === wanted || entry.path.toLowerCase() === `${wanted}.md`);
  if (!note) throw badRequest(`Aucune note « ${parsed.name} » dans la documentation accessible.`);
  let versionId: number | null = null;
  if (parsed.tag.toLowerCase() !== 'latest') {
    const version = tool.ctx.db.get<{ id: number }>('SELECT id FROM doc_versions WHERE node_id = ? AND tag = ? COLLATE NOCASE', note.id, parsed.tag);
    if (!version) throw badRequest(`« ${docTitle(note.path)} » n’a pas d’étiquette « ${parsed.tag} ».`);
    versionId = version.id;
  }
  return { id: testId(), nodeId: note.id, versionId, zones: parsed.zones };
}

/** Opérations d'une modification demandée par le modèle, sur la procédure telle qu'elle est à ce moment. */
function opsOf(tool: ToolContext, doc: TestProcedure, change: Raw): { ops: TestOp[]; summary: string } {
  switch (change.type) {
    case 'set': {
      const field = String(change.field ?? '');
      const value = change.value;
      if (field === 'description' || field === 'prerequisites') return { ops: [{ op: 'meta', patch: { [field]: String(value ?? '') } }], summary: field === 'description' ? 'objectif' : 'prérequis' };
      if (field === 'status' && TEST_PROCEDURE_STATUSES.includes(value as never)) return { ops: [{ op: 'meta', patch: { status: value as TestProcedure['status'] } }], summary: 'état' };
      if (field === 'priority' && TEST_PRIORITIES.includes(value as never)) return { ops: [{ op: 'meta', patch: { priority: value as TestProcedure['priority'] } }], summary: 'importance' };
      throw badRequest('set : field vaut description, prerequisites, status (draft, review, approved, obsolete) ou priority (low, medium, high, critical).');
    }
    case 'add_chapter': {
      const chapter = { ...newChapter(String(change.title ?? '')), intro: textOf(change.intro) ?? '', steps: stepsOf(change.items) };
      const after = change.after === undefined || change.after === null ? null : String(change.after);
      const index = after === null ? doc.chapters.length : after === 'start' ? 0 : doc.chapters.indexOf(chapterOf(doc, after)) + 1;
      return { ops: [{ op: 'chapter.add', index, chapter }], summary: `chapitre « ${clip(chapter.title, 40)} » ajouté` };
    }
    case 'update_chapter': {
      const chapter = chapterOf(doc, change.chapter);
      const patch = { ...(textOf(change.title) !== undefined ? { title: textOf(change.title)! } : {}), ...(textOf(change.intro) !== undefined ? { intro: textOf(change.intro)! } : {}) };
      return { ops: [{ op: 'chapter.update', id: chapter.id, patch }], summary: `chapitre « ${clip(chapter.title, 40)} » modifié` };
    }
    case 'remove_chapter': {
      const chapter = chapterOf(doc, change.chapter);
      return { ops: [{ op: 'chapter.remove', id: chapter.id }], summary: `chapitre « ${clip(chapter.title, 40)} » retiré` };
    }
    case 'add_items': {
      const chapter = chapterOf(doc, change.chapter);
      const steps = stepsOf(change.items);
      if (!steps.length) throw badRequest('add_items : items est vide.');
      const after = change.after === undefined || change.after === null ? null : String(change.after);
      const start = after === null ? chapter.steps.length : after === 'start' ? 0 : stepOf(doc, after).index + 1;
      return { ops: steps.map((step, offset) => ({ op: 'step.add', chapterId: chapter.id, index: start + offset, step })), summary: `${steps.length} item(s) ajouté(s)` };
    }
    case 'update_item': {
      const { step } = stepOf(doc, change.item);
      if (step.type === 'note') return { ops: [{ op: 'step.update', id: step.id, patch: { text: textOf(change.text) ?? textOf(change.action) ?? step.text } }], summary: 'encart modifié' };
      const patch = { ...(textOf(change.action) !== undefined ? { action: textOf(change.action)! } : {}), ...(textOf(change.expected) !== undefined ? { expected: textOf(change.expected)! } : {}) };
      return { ops: [{ op: 'step.update', id: step.id, patch }], summary: 'item modifié' };
    }
    case 'remove_item': {
      const { step } = stepOf(doc, change.item);
      return { ops: [{ op: 'step.remove', id: step.id }], summary: step.type === 'note' ? 'encart retiré' : 'item retiré' };
    }
    case 'move_item': {
      const { step } = stepOf(doc, change.item);
      const chapter = chapterOf(doc, change.chapter);
      const after = change.after === undefined || change.after === null ? null : String(change.after);
      const index = after === null ? chapter.steps.length : after === 'start' ? 0 : stepOf(doc, after).index + 1;
      return { ops: [{ op: 'step.move', id: step.id, chapterId: chapter.id, index }], summary: 'item déplacé' };
    }
    case 'requirements': {
      const patch: Extract<TestOp, { op: 'meta' }>['patch'] = {};
      if (Array.isArray(change.tickets)) {
        patch.requirements = change.tickets.map((ref) => {
          const ticket = resolveTicket(tool, ref);
          canRead(tool, ticket.project_id);
          return ticket.id;
        });
      }
      if (Array.isArray(change.documents)) patch.docRequirements = change.documents.map((target) => docRequirementOf(tool, String(target)));
      return { ops: [{ op: 'meta', patch }], summary: 'exigences' };
    }
    default:
      throw badRequest('Modification inconnue : type vaut set, add_chapter, update_chapter, remove_chapter, add_items, update_item, remove_item, move_item ou requirements.');
  }
}

const CAMPAIGN_PROPERTIES = {
  name: { type: 'string' },
  description: { type: 'string' },
  version: { type: 'string', description: 'Version testée (« 2.3.0-rc1 »).' },
  status: { type: 'string', enum: [...TEST_CAMPAIGN_STATUSES] },
  startsOn: { type: 'string', description: 'Début, AAAA-MM-JJ.' },
  endsOn: { type: 'string', description: 'Fin, AAAA-MM-JJ.' },
  procedures: { type: 'array', items: { type: 'integer' }, description: 'Procédures à passer (identifiants) : une exécution chacune.' },
  assignee: { type: 'integer', description: 'Testeur des exécutions créées (identifiant de la personne).' },
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Champs d'une campagne écrits par le modèle. */
function campaignFields(args: Raw): AiCampaignFields {
  const fields: AiCampaignFields = {};
  if (typeof args.name === 'string' && args.name.trim()) fields.name = args.name.trim().slice(0, 120);
  if (typeof args.description === 'string') fields.description = args.description.slice(0, 2000);
  if (typeof args.version === 'string') fields.version = args.version.slice(0, 80);
  if (TEST_CAMPAIGN_STATUSES.includes(args.status as never)) fields.status = args.status as AiCampaignFields['status'];
  for (const key of ['startsOn', 'endsOn'] as const) {
    if (args[key] === null) fields[key] = null;
    else if (typeof args[key] === 'string') {
      if (!DAY.test(args[key] as string)) throw badRequest(`${key} : date au format AAAA-MM-JJ.`);
      fields[key] = args[key] as string;
    }
  }
  return fields;
}

const procedureIds = (raw: unknown): number[] => [...new Set((Array.isArray(raw) ? raw : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];

export const TEST_EDIT_TOOLS: ToolDefinition[] = [
  {
    name: 'edit_test',
    description:
      'Modifie une procédure de test, par petites modifications appliquées dans l’ordre (lis-la d’abord avec read_test : identifiants et numéros des chapitres et des items). Les images des items restent en place. `changes` : `{ type: "set", field: "description"|"prerequisites"|"status"|"priority", value }`, `{ type: "add_chapter", title, intro?, items?, after? }`, `{ type: "update_chapter", chapter, title?, intro? }`, `{ type: "remove_chapter", chapter }`, `{ type: "add_items", chapter, items, after? }`, `{ type: "update_item", item, action?, expected? }` (pour un encart : `text`), `{ type: "remove_item", item }`, `{ type: "move_item", item, chapter, after? }`, `{ type: "requirements", tickets?: ["APP-12"], documents?: ["spec:v1:l10-15,#Titre,<id>"] }` (remplace la liste donnée). `items` : `{ action, expected }` ou un encart `{ note, kind: info|tip|warning|editor }`. `after` : un chapitre ou un item (identifiant ou numéro), ou "start" ; absent : à la fin.',
    parameters: {
      type: 'object',
      properties: {
        procedure: { type: 'integer', description: 'Identifiant de la procédure.' },
        changes: { type: 'array', items: { type: 'object', properties: { type: { type: 'string' } }, required: ['type'] }, description: 'Modifications, dans l’ordre.' },
      },
      required: ['procedure', 'changes'],
    },
    write: true,
    tests: true,
    label: () => 'Modification d’une procédure de test',
    run: (tool, args) => {
      if (!tool.allowWrite) throw badRequest("Modifications désactivées : la personne doit cocher « Autoriser les modifications ».");
      const { node } = requireProcedure(tool.ctx, tool.user, Number(args.procedure), 'editor');
      const changes = Array.isArray(args.changes) ? args.changes.slice(0, MAX_CHANGES) : [];
      if (!changes.length) throw badRequest('changes est vide.');
      const before = readProcedure(tool.ctx.db, node.id);
      let current = before;
      const ops: TestOp[] = [];
      const summary: string[] = [];
      for (const change of changes) {
        const built = opsOf(tool, current, asRaw(change));
        current = applyOps(current, built.ops);
        ops.push(...built.ops);
        summary.push(built.summary);
      }
      const after = sanitizeProcedure(current);
      checkDocRequirements(tool.ctx, tool.user, node.space_id, before.docRequirements, after.docRequirements);
      const change = {
        label: `Modification de la procédure « ${clip(testTitle(node.path), 60)} »`,
        projectId: null,
        ticketKey: null,
        diff: [
          { field: 'Procédure', from: null, to: node.path },
          { field: 'Modifications', from: null, to: clip([...new Set(summary)].join(', '), 400) },
        ],
        action: { kind: 'test.edit' as const, nodeId: node.id, before, after },
      };
      tool.cite({ kind: 'test', id: node.id, label: testTitle(node.path), detail: node.path });
      if (tool.propose) {
        record(tool, change);
        return { proposed: true, message: PROPOSED };
      }
      applyProcedureOps(tool.ctx, tool.actor, node, ops);
      const stored = readProcedure(tool.ctx.db, node.id);
      record(tool, { ...change, action: { ...change.action, after: stored } });
      return { updated: node.path, changes: summary.length, items: itemNumbers(stored).size, chapters: stored.chapters.length };
    },
  },
  {
    name: 'create_test_campaign',
    description: 'Crée une campagne de test dans un espace : nom, version testée, dates, et les procédures à passer (une exécution chacune, confiée au besoin à un testeur).',
    parameters: { type: 'object', properties: { space: { type: 'integer', description: 'Identifiant de l’espace de tests.' }, ...CAMPAIGN_PROPERTIES }, required: ['space', 'name'] },
    write: true,
    tests: true,
    label: (args) => `Création de la campagne « ${clip(String(args.name ?? ''), 40)} »`,
    run: (tool, args) => {
      if (!tool.allowWrite) throw badRequest("Modifications désactivées : la personne doit cocher « Autoriser les modifications ».");
      const spaceId = Number(args.space);
      requireTestSpace(tool.ctx, tool.user, spaceId, 'editor');
      const fields = campaignFields(args);
      if (!fields.name) throw badRequest('Nom de la campagne manquant.');
      const nodeIds = procedureIds(args.procedures);
      const assigneeId = Number.isInteger(Number(args.assignee)) && Number(args.assignee) > 0 ? Number(args.assignee) : null;
      const base = {
        label: `Campagne « ${clip(fields.name, 60)} »`,
        projectId: null,
        ticketKey: null,
        diff: [
          { field: 'Campagne', from: null, to: fields.name },
          { field: 'Procédures', from: null, to: String(nodeIds.length) },
        ],
      };
      const input = { ...fields, name: fields.name };
      if (tool.propose) {
        record(tool, { ...base, action: { kind: 'campaign.create', spaceId, input, nodeIds, assigneeId, campaignId: null } });
        return { proposed: true, message: PROPOSED };
      }
      const { campaign, runs } = createCampaign(tool.ctx, tool.actor, tool.user, spaceId, { ...input, nodeIds, assigneeId });
      record(tool, { ...base, action: { kind: 'campaign.create', spaceId, input, nodeIds, assigneeId, campaignId: campaign.id } });
      return { campaign: { id: campaign.id, name: campaign.name, runs: runs.length } };
    },
  },
  {
    name: 'edit_test_campaign',
    description: 'Modifie une campagne de test (nom, description, version, état planned|running|done, dates) et lui ajoute des procédures à passer (`procedures`, confiées au besoin à `assignee`).',
    parameters: { type: 'object', properties: { campaign: { type: 'integer', description: 'Identifiant de la campagne.' }, ...CAMPAIGN_PROPERTIES }, required: ['campaign'] },
    write: true,
    tests: true,
    label: () => 'Modification d’une campagne de test',
    run: (tool, args) => {
      if (!tool.allowWrite) throw badRequest("Modifications désactivées : la personne doit cocher « Autoriser les modifications ».");
      const { row } = requireCampaign(tool.ctx, tool.user, Number(args.campaign), 'editor');
      const after = campaignFields(args);
      const before: AiCampaignFields = {};
      const current = { name: row.name, description: row.description, version: row.version, status: row.status, startsOn: row.starts_on, endsOn: row.ends_on };
      for (const key of Object.keys(after) as Array<keyof AiCampaignFields>) (before as Record<string, unknown>)[key] = current[key];
      const nodeIds = procedureIds(args.procedures);
      const assigneeId = Number.isInteger(Number(args.assignee)) && Number(args.assignee) > 0 ? Number(args.assignee) : null;
      if (!Object.keys(after).length && !nodeIds.length) throw badRequest('Rien à modifier.');
      const change = {
        label: `Campagne « ${clip(row.name, 60)} »`,
        projectId: null,
        ticketKey: null,
        diff: [
          ...Object.keys(after).map((key) => ({ field: key, from: String((before as Record<string, unknown>)[key] ?? ''), to: String((after as Record<string, unknown>)[key] ?? '') })),
          ...(nodeIds.length ? [{ field: 'Procédures ajoutées', from: null, to: String(nodeIds.length) }] : []),
        ],
      };
      if (tool.propose) {
        record(tool, { ...change, action: { kind: 'campaign.edit', campaignId: row.id, before, after, nodeIds, assigneeId, runIds: [] } });
        return { proposed: true, message: PROPOSED };
      }
      if (Object.keys(after).length) updateCampaign(tool.ctx, tool.actor, tool.user, row, after);
      const runs = nodeIds.length ? addRuns(tool.ctx, tool.actor, row.space_id, row.id, nodeIds, assigneeId) : [];
      record(tool, { ...change, action: { kind: 'campaign.edit', campaignId: row.id, before, after, nodeIds, assigneeId, runIds: runs.map((run) => run.id) } });
      const { campaign } = getCampaign(tool.ctx, tool.user, row.id);
      return { campaign: { id: campaign.id, name: campaign.name, status: campaign.status, version: campaign.version, total: campaign.total }, added: runs.length };
    },
  },
];
