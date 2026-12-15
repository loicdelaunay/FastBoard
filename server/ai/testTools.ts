import { itemNumbers, procedureMarkdown, sanitizeProcedure, TEST_RESULT_META, testTitle, type TestProcedure } from '../../shared/testing.ts';
import { docTitle } from '../../shared/docs.ts';
import { formatDocTarget } from '../../shared/testDocTargets.ts';
import { docRole } from '../docs/store.ts';
import { badRequest } from '../http/errors.ts';
import { getCampaign, getRun, listCampaigns, requireRun, runsOfProcedure } from '../testing/campaigns.ts';
import { createTestNode, freeTestPath, listTestNodes, listTestSpaces, readProcedure, readTestLinks, requireProcedure, requireTestSpace, searchTests } from '../testing/store.ts';
import { clip, PROPOSED, record, type ToolContext, type ToolDefinition } from './toolKit.ts';

/**
 * Outils de l'assistant sur les tests : chercher et lire une procédure (chapitres, items, attendus), voir les campagnes
 * et les résultats d'une exécution, rédiger une nouvelle procédure (à partir d'une note, d'un ticket…). Les droits de
 * la personne dans l'espace sont revérifiés à chaque appel.
 */

const PROCEDURE = { type: 'integer', description: 'Identifiant de la procédure (voir « list_tests » ou le contexte).' };
const MAX_TEXT = 12_000;

const idOf = (value: unknown, what: string): number => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw badRequest(`Identifiant ${what} invalide.`);
  return id;
};

/** Ce que le modèle peut écrire : des chapitres d'items action / résultat attendu, à mettre au format de la procédure. */
function draftProcedure(raw: unknown): TestProcedure {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const chapters = Array.isArray(source.chapters) ? source.chapters : [];
  return sanitizeProcedure({
    description: source.description,
    prerequisites: source.prerequisites,
    priority: source.priority,
    status: 'draft',
    chapters: chapters.map((chapter) => {
      const entry = (chapter && typeof chapter === 'object' ? chapter : {}) as Record<string, unknown>;
      const items = Array.isArray(entry.items) ? entry.items : [];
      return {
        title: entry.title,
        intro: entry.intro,
        steps: items.map((item) => {
          const step = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
          return step.note ? { type: 'note', kind: step.kind ?? 'info', text: step.note } : { type: 'item', action: step.action, expected: step.expected, media: [], expectedMedia: [], notes: [] };
        }),
      };
    }),
  });
}

export const TEST_TOOLS: ToolDefinition[] = [
  {
    name: 'list_tests',
    description: 'Cherche les procédures de test accessibles (nom, chemin, texte des items) ; sans recherche, les espaces de tests et leurs procédures.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'Texte cherché (facultatif).' }, space: { type: 'integer', description: 'Espace dont lister l’arbre (facultatif).' } } },
    write: false,
    tests: true,
    label: (args) => (args.query ? `Recherche de tests « ${clip(String(args.query), 40)} »` : 'Liste des procédures de test'),
    run: (tool, args) => {
      const spaces = listTestSpaces(tool.ctx, tool.user).map((space) => ({ id: space.id, name: space.name, role: space.role, procedures: space.procedureCount }));
      if (args.query) return { spaces, procedures: searchTests(tool.ctx, tool.user, String(args.query), 30) };
      const spaceId = args.space ? idOf(args.space, 'd’espace') : null;
      if (spaceId) {
        requireTestSpace(tool.ctx, tool.user, spaceId);
        return { spaces, nodes: listTestNodes(tool.ctx.db, spaceId).map((node) => ({ id: node.id, path: node.path, kind: node.kind, status: node.status, items: node.itemCount, lastRun: node.lastRun?.status ?? null })) };
      }
      return { spaces };
    },
  },
  {
    name: 'read_test',
    description:
      'Lit une procédure de test : objectif, prérequis, chapitres (identifiants et numéros) et items numérotés (action, résultat attendu, notes ; `itemIds` donne l’identifiant de chaque numéro), exigences couvertes (tickets, et documents `nom:étiquette[:zones]`), pièces jointes et ses dernières exécutions. Les images ne sont pas décrites (leur légende seulement).',
    parameters: { type: 'object', properties: { procedure: PROCEDURE }, required: ['procedure'] },
    write: false,
    tests: true,
    label: () => 'Lecture d’une procédure de test',
    run: (tool, args) => {
      const { node } = requireProcedure(tool.ctx, tool.user, idOf(args.procedure, 'de procédure'));
      const doc = readProcedure(tool.ctx.db, node.id);
      const numbers = itemNumbers(doc);
      tool.cite({ kind: 'test', id: node.id, label: testTitle(node.path), detail: node.path });
      // Exigences de documents écrites comme dans l'interface : nom:étiquette[:zones].
      const documents = doc.docRequirements.map((requirement) => {
        const note = tool.ctx.db.get<{ path: string; space_id: number }>('SELECT path, space_id FROM doc_nodes WHERE id = ? AND deleted_at IS NULL', requirement.nodeId);
        if (!note || !docRole(tool.ctx.db, tool.user, note.space_id)) return { target: '(document inaccessible)' };
        const tag = requirement.versionId === null ? null : (tool.ctx.db.get<{ tag: string | null }>('SELECT tag FROM doc_versions WHERE id = ?', requirement.versionId)?.tag ?? `#${requirement.versionId}`);
        return { target: formatDocTarget(docTitle(note.path), tag, requirement.zones), note: requirement.nodeId, versionId: requirement.versionId };
      });
      return {
        procedure: { id: node.id, path: node.path, kind: node.kind, status: doc.status, priority: doc.priority, items: numbers.size, requirements: readTestLinks(tool.ctx.db, node.id).requirements },
        markdown: clip(procedureMarkdown(testTitle(node.path), doc, true), MAX_TEXT),
        chapters: doc.chapters.map((chapter, index) => ({ number: index + 1, id: chapter.id, title: chapter.title })),
        itemIds: Object.fromEntries([...numbers].map(([id, number]) => [number, id])),
        ...(documents.length ? { documents } : {}),
        ...(doc.attachments.length ? { attachments: doc.attachments.map((attachment) => attachment.name) } : {}),
        runs: runsOfProcedure(tool.ctx.db, node.id)
          .slice(0, 5)
          .map((run) => ({ id: run.id, campaignId: run.campaignId, status: run.status, counts: run.counts, total: run.total, finishedAt: run.finishedAt })),
      };
    },
  },
  {
    name: 'read_test_campaigns',
    description: 'Campagnes de test d’un espace (version testée, livraison liée, avancement) et leurs exécutions (procédure, testeur, état, résultats par statut).',
    parameters: { type: 'object', properties: { space: { type: 'integer', description: 'Identifiant de l’espace de tests.' }, campaign: { type: 'integer', description: 'Une campagne seulement (facultatif).' } }, required: ['space'] },
    write: false,
    tests: true,
    label: () => 'Lecture des campagnes de test',
    run: (tool, args) => {
      const spaceId = idOf(args.space, 'd’espace');
      requireTestSpace(tool.ctx, tool.user, spaceId);
      const wanted = args.campaign ? idOf(args.campaign, 'de campagne') : null;
      return {
        campaigns: listCampaigns(tool.ctx, tool.user, spaceId)
          .filter((campaign) => wanted === null || campaign.id === wanted)
          .slice(0, 30)
          .map((campaign) => ({
            id: campaign.id,
            name: campaign.name,
            version: campaign.version,
            status: campaign.status,
            delivery: campaign.delivery ? `${campaign.delivery.projectKey} ${campaign.delivery.name}` : null,
            counts: campaign.counts,
            total: campaign.total,
            runs: getCampaign(tool.ctx, tool.user, campaign.id).runs.map((run) => ({ id: run.id, procedure: run.title, procedureId: run.nodeId, assigneeId: run.assigneeId, status: run.status, counts: run.counts, total: run.total })),
          })),
      };
    },
  },
  {
    name: 'read_test_run',
    description: 'Résultats d’une exécution : pour chaque item (numéro, action, attendu), le statut, le constat écrit par le testeur et les tickets ouverts.',
    parameters: { type: 'object', properties: { run: { type: 'integer', description: 'Identifiant de l’exécution (voir « read_test_campaigns » ou « read_test »).' } }, required: ['run'] },
    write: false,
    tests: true,
    label: () => 'Lecture des résultats d’une exécution',
    run: (tool, args) => {
      const { row } = requireRun(tool.ctx, tool.user, idOf(args.run, 'd’exécution'));
      const detail = getRun(tool.ctx, row.id);
      const numbers = itemNumbers(detail.procedure);
      const results = new Map(detail.results.map((result) => [result.itemId, result]));
      const items = [...numbers].map(([itemId, number]) => {
        const step = detail.procedure.chapters.flatMap((chapter) => chapter.steps).find((entry) => entry.id === itemId);
        const result = results.get(itemId);
        return {
          number,
          action: clip(step?.type === 'item' ? step.action : '', 300),
          expected: clip(step?.type === 'item' ? step.expected : '', 300),
          status: TEST_RESULT_META[result?.status ?? 'untested'].label,
          ...(result?.comment ? { observed: clip(result.comment, 600) } : {}),
          ...(result?.ticketIds.length ? { tickets: result.ticketIds } : {}),
        };
      });
      if (detail.run.nodeId) tool.cite({ kind: 'test', id: detail.run.nodeId, label: detail.run.title, detail: `Exécution ${detail.run.id}` });
      return { run: { id: detail.run.id, procedure: detail.run.title, status: detail.run.status, counts: detail.run.counts, startedAt: detail.run.startedAt, finishedAt: detail.run.finishedAt }, items: items.slice(0, 400) };
    },
  },
  {
    name: 'create_test',
    description:
      'Rédige une nouvelle procédure de test (état « Brouillon ») dans un espace de tests : chapitres d’items, chacun avec l’action à faire et le résultat attendu (Markdown), et des encarts (`note` avec `kind` info, tip ou warning). Pour partir d’une note ou d’un ticket, lis-le d’abord.',
    parameters: {
      type: 'object',
      properties: {
        space: { type: 'integer', description: 'Identifiant de l’espace de tests.' },
        path: { type: 'string', description: 'Chemin de la procédure, avec des « / » pour les dossiers. Ex. « Compte/Connexion ».' },
        description: { type: 'string', description: 'Objectif de la procédure (Markdown).' },
        prerequisites: { type: 'string', description: 'Prérequis : données, comptes, environnement (Markdown).' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'critical'] },
        chapters: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              intro: { type: 'string' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    action: { type: 'string', description: 'Ce qu’il faut faire.' },
                    expected: { type: 'string', description: 'Ce qu’on doit constater.' },
                    note: { type: 'string', description: 'À la place d’un item : un encart.' },
                    kind: { type: 'string', enum: ['info', 'tip', 'warning'] },
                  },
                },
              },
            },
            required: ['title', 'items'],
          },
        },
      },
      required: ['space', 'path', 'chapters'],
    },
    write: true,
    tests: true,
    label: (args) => `Rédaction de la procédure « ${clip(String(args.path ?? ''), 50)} »`,
    run: (tool: ToolContext, args) => {
      const spaceId = idOf(args.space, 'd’espace');
      requireTestSpace(tool.ctx, tool.user, spaceId, 'editor');
      const wanted = String(args.path ?? '').trim();
      if (!wanted) throw badRequest('Nom de la procédure manquant.');
      const procedure = draftProcedure(args);
      if (!procedure.chapters.length) throw badRequest('La procédure doit avoir au moins un chapitre.');
      const path = freeTestPath(tool.ctx.db, spaceId, wanted);
      const numbers = itemNumbers(procedure);
      const base = {
        label: `Rédaction de la procédure « ${clip(path, 60)} »`,
        projectId: null,
        ticketKey: null,
        diff: [
          { field: 'Procédure', from: null, to: path },
          { field: 'Contenu', from: null, to: `${procedure.chapters.length} chapitre(s), ${numbers.size} item(s) : ${procedure.chapters.map((chapter) => `« ${clip(chapter.title, 40)} »`).join(', ')}` },
        ],
      };
      if (tool.propose) {
        record(tool, { ...base, action: { kind: 'test.create', spaceId, path, procedure, nodeId: null } });
        return PROPOSED;
      }
      const node = createTestNode(tool.ctx, tool.actor, spaceId, { path, kind: 'procedure', procedure });
      record(tool, { ...base, action: { kind: 'test.create', spaceId, path, procedure, nodeId: node.id } });
      tool.cite({ kind: 'test', id: node.id, label: testTitle(node.path), detail: node.path });
      return { procedure: { id: node.id, path: node.path, items: numbers.size } };
    },
  },
];
