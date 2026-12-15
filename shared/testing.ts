/**
 * Module Tests, à la façon de Squash TM : des espaces (membres, groupes, rôles, dossiers, corbeille, modèles, comme la
 * documentation et les tableaux blancs) rangent des procédures de test, écrites chapitre par chapitre et item par item.
 * Un item dit ce qu'il faut faire (action) et ce qu'on doit constater (résultat attendu), avec des images ou des GIF
 * annotés pour montrer où et comment tester, et des notes encadrées. Des campagnes, liées au besoin à une livraison
 * d'un projet, font passer les procédures : chaque item reçoit Réussi, Échoué, Bloqué ou Non applicable.
 *
 * Une procédure est un document JSON (`TestProcedure`). On le modifie par petites opérations (`TestOp`), appliquées par
 * le serveur puis diffusées aux autres : chacun travaille sur son item sans écraser celui du voisin.
 */

import { sanitizeDocRequirements, type TestDocRequirement } from './testDocTargets.ts';
import type { DocMemberDTO, DocRole } from './docs.ts';
import type { ReactionDTO } from './reactions.ts';

export type TestRole = DocRole;
export type TestMemberDTO = DocMemberDTO;

export const TEST_LIMITS = {
  nameMax: 120,
  descriptionMax: 2000,
  pathMax: 1000,
  depthMax: 20,
  nodesPerSpace: 5000,
  /** Chapitres d'une procédure, étapes (items et notes) d'un chapitre. */
  chapters: 200,
  steps: 400,
  /** Textes (Markdown) : description, prérequis, introduction, action, résultat attendu, note. */
  textMax: 20_000,
  titleMax: 300,
  captionMax: 500,
  /** Images d'un item ou d'un résultat, annotations d'une image. */
  media: 20,
  annotations: 200,
  annotationTextMax: 300,
  /** Points d'un tracé à main levée (x et y à la suite). */
  penPoints: 2000,
  /** Opérations d'un seul envoi. */
  ops: 200,
  /** Exigences (tickets) couvertes par une procédure. */
  requirements: 200,
  /** Pièces jointes d'une procédure. */
  attachments: 50,
  campaignsPerSpace: 2000,
  runsPerCampaign: 500,
  commentMax: 10_000,
  versionMax: 80,
  /** Taille d'une procédure enregistrée (JSON). */
  docBytes: 5 * 1024 * 1024,
  /** Jours passés dans la corbeille avant suppression définitive. */
  retentionDays: 15,
} as const;

/** Images et GIF d'un espace (un GIF animé reste tel quel), et courtes vidéos. */
export const TEST_ASSET_LIMITS = { bytes: 40 * 1024 * 1024, perSpace: 10_000, nameMax: 200 } as const;

/**
 * Export d'un espace ou d'une procédure : une archive .zip avec `fastboard-tests.json` (tout le contenu, lisible) et les
 * images dans `images/`, plus chaque procédure en Markdown dans `procedures/` pour la lire sans FastBoard. L'import
 * reprend le JSON et les images ; le Markdown n'est qu'une lecture.
 */
export const TEST_EXPORT = { file: 'fastboard-tests.json', format: 'fastboard-tests', version: 1, zipBytes: 500 * 1024 * 1024 } as const;

/** Contenu de `fastboard-tests.json`. Les campagnes (espace entier) sont gardées pour mémoire ; l'import ne les recrée pas. */
export interface TestExportFile {
  format: typeof TEST_EXPORT.format;
  version: number;
  /** Version de FastBoard qui a exporté. */
  app: string;
  exportedAt: string;
  scope: 'space' | 'procedure';
  space: { name: string; description: string };
  nodes: Array<{ path: string; kind: TestNodeKind; updatedAt?: string; procedure?: TestProcedure }>;
  /** Images et vidéos citées : `file` est leur chemin dans l'archive, `key` celle qu'utilisent les procédures. */
  assets: Array<{ key: string; file: string; name: string; mime: string; width: number; height: number; size: number }>;
  campaigns?: Array<{
    name: string;
    description: string;
    version: string;
    status: TestCampaignStatus;
    delivery: string | null;
    startsOn: string | null;
    endsOn: string | null;
    runs: Array<{
      procedure: string;
      assignee: string | null;
      status: TestRunStatus;
      startedAt: string | null;
      finishedAt: string | null;
      results: Array<{ item: string; itemId: string; status: TestResultStatus; comment: string; by: string | null; at: string; media: string[] }>;
    }>;
  }>;
}

/** Résultat d'un import : les éléments créés (dossiers, procédures, modèles), les images reprises et les entrées écartées. */
export interface TestImportResultDTO {
  nodes: TestNodeDTO[];
  assets: number;
  skipped: number;
}

/** Historique d'une procédure : au plus tant de versions (hors étiquetées) ; les modifications d'une même personne à moins d'une minute d'écart se fondent. */
export const TEST_VERSION_LIMITS = { perNode: 300, mergeMs: 60_000 } as const;

// ---------------------------------------------------------------------------------------------------------------------
// Statuts et libellés (le texte français sert de clé de traduction)
// ---------------------------------------------------------------------------------------------------------------------

/** Avancement de la rédaction d'une procédure. */
export const TEST_PROCEDURE_STATUSES = ['draft', 'review', 'approved', 'obsolete'] as const;
export type TestProcedureStatus = (typeof TEST_PROCEDURE_STATUSES)[number];
export const TEST_PROCEDURE_STATUS_META: Record<TestProcedureStatus, { label: string; color: string; icon: string }> = {
  draft: { label: 'Brouillon', color: '#94a3b8', icon: 'pi pi-pencil' },
  review: { label: 'À relire', color: '#f59e0b', icon: 'pi pi-eye' },
  approved: { label: 'Validée', color: '#10b981', icon: 'pi pi-verified' },
  obsolete: { label: 'Obsolète', color: '#64748b', icon: 'pi pi-ban' },
};

/** Importance d'une procédure (ce qu'il faut passer en premier). */
export const TEST_PRIORITIES = ['low', 'medium', 'high', 'critical'] as const;
export type TestPriority = (typeof TEST_PRIORITIES)[number];
export const TEST_PRIORITY_META: Record<TestPriority, { label: string; color: string }> = {
  low: { label: 'Basse', color: '#94a3b8' },
  medium: { label: 'Moyenne', color: '#3b82f6' },
  high: { label: 'Haute', color: '#f97316' },
  critical: { label: 'Critique', color: '#ef4444' },
};

/** Encarts : `editor` est une note de rédaction, visible seulement en édition. */
export const TEST_NOTE_KINDS = ['info', 'tip', 'warning', 'editor'] as const;
export type TestNoteKind = (typeof TEST_NOTE_KINDS)[number];
export const TEST_NOTE_META: Record<TestNoteKind, { label: string; icon: string; color: string }> = {
  info: { label: 'Info', icon: 'pi pi-info-circle', color: '#3b82f6' },
  tip: { label: 'Astuce', icon: 'pi pi-lightbulb', color: '#10b981' },
  warning: { label: 'Attention', icon: 'pi pi-exclamation-triangle', color: '#f59e0b' },
  editor: { label: 'Note de rédaction', icon: 'pi pi-pen-to-square', color: '#a855f7' },
};

/** Résultat d'un item pendant une exécution. */
export const TEST_RESULT_STATUSES = ['untested', 'passed', 'failed', 'blocked', 'skipped'] as const;
export type TestResultStatus = (typeof TEST_RESULT_STATUSES)[number];
export const TEST_RESULT_META: Record<TestResultStatus, { label: string; color: string; icon: string; key: string }> = {
  untested: { label: 'Non testé', color: '#94a3b8', icon: 'pi pi-circle', key: '0' },
  passed: { label: 'Réussi', color: '#10b981', icon: 'pi pi-check-circle', key: '1' },
  failed: { label: 'Échoué', color: '#ef4444', icon: 'pi pi-times-circle', key: '2' },
  blocked: { label: 'Bloqué', color: '#f59e0b', icon: 'pi pi-minus-circle', key: '3' },
  skipped: { label: 'Non applicable', color: '#64748b', icon: 'pi pi-forward', key: '4' },
};

/** État d'une exécution, tiré des résultats de ses items. */
export const TEST_RUN_STATUSES = ['todo', 'running', 'passed', 'failed', 'blocked'] as const;
export type TestRunStatus = (typeof TEST_RUN_STATUSES)[number];
export const TEST_RUN_META: Record<TestRunStatus, { label: string; color: string; icon: string }> = {
  todo: { label: 'À passer', color: '#94a3b8', icon: 'pi pi-circle' },
  running: { label: 'En cours', color: '#3b82f6', icon: 'pi pi-play-circle' },
  passed: { label: 'Réussie', color: '#10b981', icon: 'pi pi-check-circle' },
  failed: { label: 'Échouée', color: '#ef4444', icon: 'pi pi-times-circle' },
  blocked: { label: 'Bloquée', color: '#f59e0b', icon: 'pi pi-minus-circle' },
};

export const TEST_CAMPAIGN_STATUSES = ['planned', 'running', 'done'] as const;
export type TestCampaignStatus = (typeof TEST_CAMPAIGN_STATUSES)[number];
export const TEST_CAMPAIGN_META: Record<TestCampaignStatus, { label: string; color: string; icon: string }> = {
  planned: { label: 'Planifiée', color: '#94a3b8', icon: 'pi pi-calendar' },
  running: { label: 'En cours', color: '#3b82f6', icon: 'pi pi-play' },
  done: { label: 'Terminée', color: '#10b981', icon: 'pi pi-flag-fill' },
};

// ---------------------------------------------------------------------------------------------------------------------
// Document d'une procédure
// ---------------------------------------------------------------------------------------------------------------------

/** Couleurs des annotations posées sur les images. */
export const ANNOTATION_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'black', 'white'] as const;
export type AnnotationColor = (typeof ANNOTATION_COLORS)[number];
export const ANNOTATION_HEX: Record<AnnotationColor, string> = {
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#facc15',
  green: '#22c55e',
  blue: '#3b82f6',
  purple: '#a855f7',
  black: '#111827',
  white: '#ffffff',
};

export const ANNOTATION_TYPES = ['arrow', 'rect', 'ellipse', 'highlight', 'blur', 'badge', 'text', 'pen'] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];
export const ANNOTATION_TEXT_SIZES = ['s', 'm', 'l'] as const;
export type AnnotationTextSize = (typeof ANNOTATION_TEXT_SIZES)[number];

/**
 * Annotation d'une image, en coordonnées relatives (0 à 1 de la largeur et de la hauteur) : elle suit l'image à toute
 * taille et ne la modifie pas. `badge` est une pastille numérotée (dans l'ordre où elles sont posées) ; `blur` masque
 * une donnée sensible ; `pen` est un tracé à main levée.
 */
export type TestAnnotation =
  | { id: string; type: 'arrow'; x1: number; y1: number; x2: number; y2: number; color: AnnotationColor }
  | { id: string; type: 'rect' | 'ellipse' | 'highlight' | 'blur'; x: number; y: number; w: number; h: number; color: AnnotationColor }
  | { id: string; type: 'badge'; x: number; y: number; color: AnnotationColor }
  | { id: string; type: 'text'; x: number; y: number; text: string; size: AnnotationTextSize; color: AnnotationColor }
  | { id: string; type: 'pen'; points: number[]; color: AnnotationColor };

/** Image, GIF ou vidéo d'un espace, montrée dans un item (ou dans un résultat d'exécution) avec ses annotations. */
export interface TestMedia {
  id: string;
  /** Clé du fichier de l'espace (`/api/test-assets/{clé}`). */
  asset: string;
  name: string;
  mime: string;
  /** Taille réelle en pixels (0 si inconnue) : les annotations gardent leurs proportions. */
  width: number;
  height: number;
  caption: string;
  annotations: TestAnnotation[];
}

/** Pièce jointe d'une procédure (PDF, tableur, jeu de données…), citée dans ses textes avec `@`. */
export interface TestAttachment {
  id: string;
  /** Clé du fichier de l'espace (`/api/test-assets/{clé}`). */
  asset: string;
  name: string;
  mime: string;
  size: number;
}

export interface TestNote {
  id: string;
  type: 'note';
  kind: TestNoteKind;
  text: string;
}

export interface TestItem {
  id: string;
  type: 'item';
  /** Ce qu'il faut faire (Markdown, mentions @). */
  action: string;
  /** Ce qu'on doit constater. */
  expected: string;
  /** Images, GIF et vidéos de l'action (où et comment faire). */
  media: TestMedia[];
  /** Images, GIF et vidéos du résultat attendu (ce qu'on doit voir). */
  expectedMedia: TestMedia[];
  /** Encarts sous l'item (info, astuce, attention, note de rédaction). */
  notes: TestNote[];
}

export type TestStep = TestItem | TestNote;

export interface TestChapter {
  id: string;
  title: string;
  /** Introduction du chapitre (Markdown). */
  intro: string;
  steps: TestStep[];
}

export interface TestProcedure {
  /** Objectif de la procédure (Markdown). */
  description: string;
  prerequisites: string;
  status: TestProcedureStatus;
  priority: TestPriority;
  /** Tickets (exigences) que la procédure vérifie. */
  requirements: number[];
  /** Notes de la documentation (exigences) que la procédure vérifie, entières ou en partie, à une version donnée. */
  docRequirements: TestDocRequirement[];
  /** Fichiers joints à la procédure. */
  attachments: TestAttachment[];
  chapters: TestChapter[];
}

export const emptyProcedure = (): TestProcedure => ({ description: '', prerequisites: '', status: 'draft', priority: 'medium', requirements: [], docRequirements: [], attachments: [], chapters: [] });

/** Identifiant court d'un chapitre, d'une étape, d'une image ou d'une annotation. */
export const TEST_ID = /^[A-Za-z0-9_-]{1,40}$/;

export function testId(): string {
  const bytes = new Uint8Array(9);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'[byte & 63]).join('');
}

export const newItem = (): TestItem => ({ id: testId(), type: 'item', action: '', expected: '', media: [], expectedMedia: [], notes: [] });
export const newNote = (kind: TestNoteKind = 'info'): TestNote => ({ id: testId(), type: 'note', kind, text: '' });
export const newChapter = (title = ''): TestChapter => ({ id: testId(), title, intro: '', steps: [newItem()] });

/**
 * Copie profonde d'un contenu de procédure (que du JSON). Elle accepte aussi les objets réactifs de l'interface, que
 * `structuredClone` refuse.
 */
export const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Copie d'une étape avec de nouveaux identifiants (dupliquer, insérer un modèle). */
export function renewStep(step: TestStep): TestStep {
  if (step.type === 'note') return { ...step, id: testId() };
  const renew = (list: TestMedia[]): TestMedia[] => list.map((media) => ({ ...cloneJson(media), id: testId() }));
  return { ...cloneJson(step), id: testId(), media: renew(step.media), expectedMedia: renew(step.expectedMedia), notes: step.notes.map((note) => ({ ...note, id: testId() })) };
}

export function renewChapter(chapter: TestChapter): TestChapter {
  return { ...chapter, id: testId(), steps: chapter.steps.map(renewStep) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Nettoyage (tout ce qui vient d'un client, d'un import ou de la base passe par là)
// ---------------------------------------------------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const asRecord = (value: unknown): Raw | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.replace(/\r\n?/g, '\n').slice(0, max) : '');
const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback);
const ratio = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000 : null);
const idOf = (value: unknown, seen: Set<string>): string => {
  const id = typeof value === 'string' && TEST_ID.test(value) && !seen.has(value) ? value : testId();
  seen.add(id);
  return id;
};

export function sanitizeAnnotation(raw: unknown, seen = new Set<string>()): TestAnnotation | null {
  const source = asRecord(raw);
  if (!source) return null;
  const type = source.type;
  const color = oneOf(ANNOTATION_COLORS, source.color, 'red');
  const id = idOf(source.id, seen);
  if (type === 'arrow') {
    const [x1, y1, x2, y2] = [ratio(source.x1), ratio(source.y1), ratio(source.x2), ratio(source.y2)];
    if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
    return { id, type, x1, y1, x2, y2, color };
  }
  if (type === 'rect' || type === 'ellipse' || type === 'highlight' || type === 'blur') {
    const [x, y, w, h] = [ratio(source.x), ratio(source.y), ratio(source.w), ratio(source.h)];
    if (x === null || y === null || w === null || h === null) return null;
    return { id, type, x, y, w, h, color };
  }
  if (type === 'badge') {
    const [x, y] = [ratio(source.x), ratio(source.y)];
    if (x === null || y === null) return null;
    return { id, type, x, y, color };
  }
  if (type === 'text') {
    const [x, y] = [ratio(source.x), ratio(source.y)];
    const value = text(source.text, TEST_LIMITS.annotationTextMax).trim();
    if (x === null || y === null || !value) return null;
    return { id, type, x, y, text: value, size: oneOf(ANNOTATION_TEXT_SIZES, source.size, 'm'), color };
  }
  if (type === 'pen') {
    const raw = Array.isArray(source.points) ? source.points.slice(0, TEST_LIMITS.penPoints * 2) : [];
    const points = raw.map(ratio);
    if (points.length < 4 || points.length % 2 !== 0 || points.some((value) => value === null)) return null;
    return { id, type, points: points as number[], color };
  }
  return null;
}

export function sanitizeMedia(raw: unknown, seen = new Set<string>()): TestMedia | null {
  const source = asRecord(raw);
  if (!source || typeof source.asset !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(source.asset)) return null;
  const size = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100_000, Math.round(value))) : 0);
  const marks = new Set<string>();
  return {
    id: idOf(source.id, seen),
    asset: source.asset,
    name: text(source.name, TEST_ASSET_LIMITS.nameMax),
    mime: typeof source.mime === 'string' && /^(image|video)\/[a-z0-9.+-]{1,40}$/.test(source.mime) ? source.mime : 'image/png',
    width: size(source.width),
    height: size(source.height),
    caption: text(source.caption, TEST_LIMITS.captionMax),
    annotations: (Array.isArray(source.annotations) ? source.annotations : [])
      .slice(0, TEST_LIMITS.annotations)
      .map((entry) => sanitizeAnnotation(entry, marks))
      .filter((entry): entry is TestAnnotation => entry !== null),
  };
}

export const sanitizeMediaList = (raw: unknown, seen = new Set<string>()): TestMedia[] =>
  (Array.isArray(raw) ? raw : [])
    .slice(0, TEST_LIMITS.media)
    .map((entry) => sanitizeMedia(entry, seen))
    .filter((entry): entry is TestMedia => entry !== null);

function sanitizeNote(source: Raw, seen: Set<string>): TestNote {
  return { id: idOf(source.id, seen), type: 'note', kind: oneOf(TEST_NOTE_KINDS, source.kind, 'info'), text: text(source.text, TEST_LIMITS.textMax) };
}

export function sanitizeStep(raw: unknown, seen = new Set<string>()): TestStep | null {
  const source = asRecord(raw);
  if (!source) return null;
  if (source.type === 'note') return sanitizeNote(source, seen);
  if (source.type !== 'item' && source.type !== undefined) return null;
  return {
    id: idOf(source.id, seen),
    type: 'item',
    action: text(source.action, TEST_LIMITS.textMax),
    expected: text(source.expected, TEST_LIMITS.textMax),
    media: sanitizeMediaList(source.media, seen),
    expectedMedia: sanitizeMediaList(source.expectedMedia, seen),
    notes: (Array.isArray(source.notes) ? source.notes : [])
      .slice(0, TEST_LIMITS.media)
      .map((entry) => asRecord(entry))
      .filter((entry): entry is Raw => entry !== null)
      .map((entry) => sanitizeNote(entry, seen)),
  };
}

export function sanitizeChapter(raw: unknown, seen = new Set<string>()): TestChapter | null {
  const source = asRecord(raw);
  if (!source) return null;
  return {
    id: idOf(source.id, seen),
    title: text(source.title, TEST_LIMITS.titleMax),
    intro: text(source.intro, TEST_LIMITS.textMax),
    steps: (Array.isArray(source.steps) ? source.steps : [])
      .slice(0, TEST_LIMITS.steps)
      .map((entry) => sanitizeStep(entry, seen))
      .filter((entry): entry is TestStep => entry !== null),
  };
}

export function sanitizeAttachments(raw: unknown): TestAttachment[] {
  const seen = new Set<string>();
  const assets = new Set<string>();
  const list: TestAttachment[] = [];
  for (const entry of (Array.isArray(raw) ? raw : []).slice(0, TEST_LIMITS.attachments)) {
    const source = asRecord(entry);
    if (!source || typeof source.asset !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(source.asset) || assets.has(source.asset)) continue;
    assets.add(source.asset);
    list.push({
      id: idOf(source.id, seen),
      asset: source.asset,
      name: text(source.name, TEST_ASSET_LIMITS.nameMax) || 'fichier',
      mime: typeof source.mime === 'string' && /^[a-z]+\/[a-z0-9.+-]{1,60}$/.test(source.mime) ? source.mime : 'application/octet-stream',
      size: typeof source.size === 'number' && Number.isFinite(source.size) ? Math.max(0, Math.round(source.size)) : 0,
    });
  }
  return list;
}

/** Lien Markdown vers une pièce jointe, tel qu'écrit par `@` dans les textes d'une procédure. */
export const testAttachmentLink = (attachment: Pick<TestAttachment, 'asset' | 'name'>): string => `[${attachment.name.replace(/([[\]\\])/g, '\\$1')}](${testAssetUrl(attachment.asset)})`;

/** Clés des fichiers de l'espace citées par un lien dans un texte (`/api/test-assets/{clé}`). */
export const TEST_ASSET_LINK = /\/api\/test-assets\/([A-Za-z0-9_-]{16,64})/g;

const ticketIds = (raw: unknown): number[] => [...new Set((Array.isArray(raw) ? raw : []).filter((value): value is number => Number.isInteger(value) && (value as number) > 0))].slice(0, TEST_LIMITS.requirements);

/** Procédure lisible quoi qu'on lui donne : champs manquants complétés, identifiants uniques, limites respectées. */
export function sanitizeProcedure(raw: unknown): TestProcedure {
  const source = asRecord(raw) ?? {};
  const seen = new Set<string>();
  return {
    description: text(source.description, TEST_LIMITS.textMax),
    prerequisites: text(source.prerequisites, TEST_LIMITS.textMax),
    status: oneOf(TEST_PROCEDURE_STATUSES, source.status, 'draft'),
    priority: oneOf(TEST_PRIORITIES, source.priority, 'medium'),
    requirements: ticketIds(source.requirements),
    docRequirements: sanitizeDocRequirements(source.docRequirements, (value) => idOf(value, seen)),
    attachments: sanitizeAttachments(source.attachments),
    chapters: (Array.isArray(source.chapters) ? source.chapters : [])
      .slice(0, TEST_LIMITS.chapters)
      .map((entry) => sanitizeChapter(entry, seen))
      .filter((entry): entry is TestChapter => entry !== null),
  };
}

/** Lit une procédure enregistrée (JSON) ; illisible ou vide : une procédure vide. */
export function parseProcedure(json: string | null | undefined): TestProcedure {
  if (!json) return emptyProcedure();
  try {
    return sanitizeProcedure(JSON.parse(json));
  } catch {
    return emptyProcedure();
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Opérations
// ---------------------------------------------------------------------------------------------------------------------

export type TestMetaPatch = Partial<Pick<TestProcedure, 'description' | 'prerequisites' | 'status' | 'priority' | 'requirements' | 'docRequirements' | 'attachments'>>;
export type TestChapterPatch = Partial<Pick<TestChapter, 'title' | 'intro'>>;
export type TestStepPatch = Partial<Pick<TestItem, 'action' | 'expected' | 'media' | 'expectedMedia' | 'notes'>> & Partial<Pick<TestNote, 'kind' | 'text'>>;

/**
 * Modification d'une procédure. Chaque opération vise des identifiants : appliquée deux fois, ou sur un élément déjà
 * supprimé par quelqu'un d'autre, elle ne fait rien de plus (application idempotente, ordre des autres préservé).
 */
export type TestOp =
  | { op: 'meta'; patch: TestMetaPatch }
  | { op: 'chapter.add'; index: number; chapter: TestChapter }
  | { op: 'chapter.update'; id: string; patch: TestChapterPatch }
  | { op: 'chapter.move'; id: string; index: number }
  | { op: 'chapter.remove'; id: string }
  | { op: 'step.add'; chapterId: string; index: number; step: TestStep }
  | { op: 'step.update'; id: string; patch: TestStepPatch }
  | { op: 'step.move'; id: string; chapterId: string; index: number }
  | { op: 'step.remove'; id: string };

const indexOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(10_000, Math.round(value))) : 10_000);
const idValue = (value: unknown): string | null => (typeof value === 'string' && TEST_ID.test(value) ? value : null);

/** Opération reçue d'un client, nettoyée ; `null` si elle ne veut rien dire. */
export function sanitizeOp(raw: unknown): TestOp | null {
  const source = asRecord(raw);
  if (!source) return null;
  const patch = asRecord(source.patch) ?? {};
  switch (source.op) {
    case 'meta': {
      const next: TestMetaPatch = {};
      if ('description' in patch) next.description = text(patch.description, TEST_LIMITS.textMax);
      if ('prerequisites' in patch) next.prerequisites = text(patch.prerequisites, TEST_LIMITS.textMax);
      if ('status' in patch) next.status = oneOf(TEST_PROCEDURE_STATUSES, patch.status, 'draft');
      if ('priority' in patch) next.priority = oneOf(TEST_PRIORITIES, patch.priority, 'medium');
      if ('requirements' in patch) next.requirements = ticketIds(patch.requirements);
      if ('attachments' in patch) next.attachments = sanitizeAttachments(patch.attachments);
      if ('docRequirements' in patch) {
        const seen = new Set<string>();
        next.docRequirements = sanitizeDocRequirements(patch.docRequirements, (value) => idOf(value, seen));
      }
      return { op: 'meta', patch: next };
    }
    case 'chapter.add': {
      const chapter = sanitizeChapter(source.chapter);
      return chapter && idValue(asRecord(source.chapter)?.id) ? { op: 'chapter.add', index: indexOf(source.index), chapter } : null;
    }
    case 'chapter.update': {
      const id = idValue(source.id);
      if (!id) return null;
      const next: TestChapterPatch = {};
      if ('title' in patch) next.title = text(patch.title, TEST_LIMITS.titleMax);
      if ('intro' in patch) next.intro = text(patch.intro, TEST_LIMITS.textMax);
      return { op: 'chapter.update', id, patch: next };
    }
    case 'chapter.move': {
      const id = idValue(source.id);
      return id ? { op: 'chapter.move', id, index: indexOf(source.index) } : null;
    }
    case 'chapter.remove': {
      const id = idValue(source.id);
      return id ? { op: 'chapter.remove', id } : null;
    }
    case 'step.add': {
      const chapterId = idValue(source.chapterId);
      const step = sanitizeStep(source.step);
      return chapterId && step && idValue(asRecord(source.step)?.id) ? { op: 'step.add', chapterId, index: indexOf(source.index), step } : null;
    }
    case 'step.update': {
      const id = idValue(source.id);
      if (!id) return null;
      const next: TestStepPatch = {};
      if ('action' in patch) next.action = text(patch.action, TEST_LIMITS.textMax);
      if ('expected' in patch) next.expected = text(patch.expected, TEST_LIMITS.textMax);
      if ('text' in patch) next.text = text(patch.text, TEST_LIMITS.textMax);
      if ('kind' in patch) next.kind = oneOf(TEST_NOTE_KINDS, patch.kind, 'info');
      if ('media' in patch) next.media = sanitizeMediaList(patch.media);
      if ('expectedMedia' in patch) next.expectedMedia = sanitizeMediaList(patch.expectedMedia);
      if ('notes' in patch) next.notes = (sanitizeStep({ type: 'item', notes: patch.notes }) as TestItem).notes;
      return { op: 'step.update', id, patch: next };
    }
    case 'step.move': {
      const id = idValue(source.id);
      const chapterId = idValue(source.chapterId);
      return id && chapterId ? { op: 'step.move', id, chapterId, index: indexOf(source.index) } : null;
    }
    case 'step.remove': {
      const id = idValue(source.id);
      return id ? { op: 'step.remove', id } : null;
    }
    default:
      return null;
  }
}

/** Identifiants déjà pris dans une procédure (chapitres, étapes, notes, images, annotations). */
function usedIds(doc: TestProcedure): Set<string> {
  const ids = new Set<string>();
  for (const chapter of doc.chapters) {
    ids.add(chapter.id);
    for (const step of chapter.steps) {
      ids.add(step.id);
      if (step.type !== 'item') continue;
      for (const note of step.notes) ids.add(note.id);
      for (const media of [...step.media, ...step.expectedMedia]) ids.add(media.id);
    }
  }
  return ids;
}

function findStep(doc: TestProcedure, id: string): { chapter: TestChapter; index: number } | null {
  for (const chapter of doc.chapters) {
    const index = chapter.steps.findIndex((step) => step.id === id);
    if (index >= 0) return { chapter, index };
  }
  return null;
}

const insertAt = <T>(list: T[], index: number, value: T): void => {
  list.splice(Math.min(index, list.length), 0, value);
};

/**
 * Applique des opérations à une procédure (sans la modifier : la copie modifiée est renvoyée). Une opération qui ne
 * trouve plus sa cible est ignorée ; un ajout dont l'identifiant existe déjà aussi (renvoi du même ajout).
 */
export function applyOps(source: TestProcedure, ops: readonly TestOp[]): TestProcedure {
  const doc: TestProcedure = cloneJson(source);
  for (const op of ops) {
    switch (op.op) {
      case 'meta':
        Object.assign(doc, op.patch);
        break;
      case 'chapter.add': {
        if (doc.chapters.length >= TEST_LIMITS.chapters) break;
        const used = usedIds(doc);
        if (used.has(op.chapter.id)) break;
        // Des étapes de l'ajout qui porteraient un identifiant déjà pris en reçoivent un autre.
        const chapter = sanitizeChapter(op.chapter, used) ?? op.chapter;
        chapter.id = op.chapter.id;
        insertAt(doc.chapters, op.index, chapter);
        break;
      }
      case 'chapter.update': {
        const chapter = doc.chapters.find((entry) => entry.id === op.id);
        if (chapter) Object.assign(chapter, op.patch);
        break;
      }
      case 'chapter.move': {
        const from = doc.chapters.findIndex((entry) => entry.id === op.id);
        if (from < 0) break;
        const [chapter] = doc.chapters.splice(from, 1);
        insertAt(doc.chapters, op.index, chapter!);
        break;
      }
      case 'chapter.remove':
        doc.chapters = doc.chapters.filter((entry) => entry.id !== op.id);
        break;
      case 'step.add': {
        const chapter = doc.chapters.find((entry) => entry.id === op.chapterId);
        if (!chapter || chapter.steps.length >= TEST_LIMITS.steps) break;
        const used = usedIds(doc);
        if (used.has(op.step.id)) break;
        const step = sanitizeStep(op.step, used) ?? op.step;
        step.id = op.step.id;
        insertAt(chapter.steps, op.index, step);
        break;
      }
      case 'step.update': {
        const found = findStep(doc, op.id);
        if (!found) break;
        const step = found.chapter.steps[found.index]!;
        if (step.type === 'item') {
          const { action, expected, media, expectedMedia, notes } = op.patch;
          Object.assign(step, {
            ...(action !== undefined ? { action } : {}),
            ...(expected !== undefined ? { expected } : {}),
            ...(media !== undefined ? { media } : {}),
            ...(expectedMedia !== undefined ? { expectedMedia } : {}),
            ...(notes !== undefined ? { notes } : {}),
          });
        } else {
          const { kind, text: value } = op.patch;
          Object.assign(step, { ...(kind !== undefined ? { kind } : {}), ...(value !== undefined ? { text: value } : {}) });
        }
        break;
      }
      case 'step.move': {
        const found = findStep(doc, op.id);
        const target = doc.chapters.find((entry) => entry.id === op.chapterId);
        if (!found || !target || (target !== found.chapter && target.steps.length >= TEST_LIMITS.steps)) break;
        const [step] = found.chapter.steps.splice(found.index, 1);
        insertAt(target.steps, op.index, step!);
        break;
      }
      case 'step.remove': {
        const found = findStep(doc, op.id);
        if (found) found.chapter.steps.splice(found.index, 1);
        break;
      }
    }
  }
  return doc;
}

// ---------------------------------------------------------------------------------------------------------------------
// Lecture d'une procédure
// ---------------------------------------------------------------------------------------------------------------------

/** Items de la procédure, dans l'ordre, avec leur numéro (« 2.3 » : troisième item du deuxième chapitre). */
export function procedureItems(doc: TestProcedure): Array<{ item: TestItem; chapter: TestChapter; number: string }> {
  const items: Array<{ item: TestItem; chapter: TestChapter; number: string }> = [];
  doc.chapters.forEach((chapter, chapterIndex) => {
    let count = 0;
    for (const step of chapter.steps) {
      if (step.type !== 'item') continue;
      count += 1;
      items.push({ item: step, chapter, number: `${chapterIndex + 1}.${count}` });
    }
  });
  return items;
}

/** Numéro de chaque item (« 2.3 »). */
export function itemNumbers(doc: TestProcedure): Map<string, string> {
  return new Map(procedureItems(doc).map((entry) => [entry.item.id, entry.number]));
}

export function procedureCounts(doc: TestProcedure): { chapters: number; items: number; media: number } {
  const items = procedureItems(doc);
  return { chapters: doc.chapters.length, items: items.length, media: items.reduce((sum, entry) => sum + entry.item.media.length + entry.item.expectedMedia.length, 0) };
}

/** Clés des fichiers d'espace que montre la procédure : images, pièces jointes, et fichiers cités par un lien dans ses textes. */
export function procedureAssets(doc: TestProcedure): string[] {
  const linked = procedureTexts(doc).flatMap((value) => [...value.matchAll(TEST_ASSET_LINK)].map((match) => match[1]!));
  return [...new Set([...procedureItems(doc).flatMap((entry) => [...entry.item.media, ...entry.item.expectedMedia].map((media) => media.asset)), ...doc.attachments.map((entry) => entry.asset), ...linked])];
}

/** Récrit chaque texte d'une procédure (description, chapitres, items, encarts) ; rend une copie. */
export function mapProcedureTexts(source: TestProcedure, map: (value: string) => string): TestProcedure {
  const doc = cloneJson(source);
  doc.description = map(doc.description);
  doc.prerequisites = map(doc.prerequisites);
  for (const chapter of doc.chapters) {
    chapter.intro = map(chapter.intro);
    for (const step of chapter.steps) {
      if (step.type === 'note') {
        step.text = map(step.text);
        continue;
      }
      step.action = map(step.action);
      step.expected = map(step.expected);
      for (const note of step.notes) note.text = map(note.text);
    }
  }
  return doc;
}

/** Tous les textes d'une procédure, sans les notes de rédaction quand `withEditor` est faux (lecture, exécution). */
export function procedureTexts(doc: TestProcedure, withEditor = true): string[] {
  const texts = [doc.description, doc.prerequisites];
  for (const chapter of doc.chapters) {
    texts.push(chapter.title, chapter.intro);
    for (const step of chapter.steps) {
      if (step.type === 'note') {
        if (withEditor || step.kind !== 'editor') texts.push(step.text);
        continue;
      }
      const media = [...step.media, ...step.expectedMedia];
      texts.push(step.action, step.expected, ...media.map((entry) => entry.caption));
      for (const note of step.notes) if (withEditor || note.kind !== 'editor') texts.push(note.text);
      for (const entry of media) for (const mark of entry.annotations) if (mark.type === 'text') texts.push(mark.text);
    }
  }
  return texts.filter(Boolean);
}

/** Texte d'une procédure en Markdown lisible (assistant IA, recherche, export lisible). */
export function procedureMarkdown(title: string, doc: TestProcedure, withEditor = false): string {
  const lines: string[] = [`# ${title}`, ''];
  lines.push(`${TEST_PROCEDURE_STATUS_META[doc.status].label} · ${TEST_PRIORITY_META[doc.priority].label}`, '');
  if (doc.description.trim()) lines.push(doc.description.trim(), '');
  if (doc.prerequisites.trim()) lines.push('## Prérequis', '', doc.prerequisites.trim(), '');
  if (doc.attachments.length) lines.push('## Pièces jointes', '', ...doc.attachments.map((entry) => `- ${entry.name}`), '');
  const numbers = itemNumbers(doc);
  doc.chapters.forEach((chapter, index) => {
    lines.push(`## ${index + 1}. ${chapter.title.trim() || 'Chapitre'}`, '');
    if (chapter.intro.trim()) lines.push(chapter.intro.trim(), '');
    for (const step of chapter.steps) {
      if (step.type === 'note') {
        if (withEditor || step.kind !== 'editor') lines.push(`> **${TEST_NOTE_META[step.kind].label}** : ${step.text.trim()}`, '');
        continue;
      }
      const images = (list: TestMedia[]): void => {
        for (const media of list) lines.push(`- Image : ${media.caption.trim() || media.name}${media.annotations.length ? ` (${media.annotations.length} annotation(s))` : ''}`);
        if (list.length) lines.push('');
      };
      lines.push(`### ${numbers.get(step.id)}`, '', `**Action** : ${step.action.trim()}`, '');
      images(step.media);
      lines.push(`**Résultat attendu** : ${step.expected.trim()}`, '');
      images(step.expectedMedia);
      for (const note of step.notes) if (withEditor || note.kind !== 'editor') lines.push(`> **${TEST_NOTE_META[note.kind].label}** : ${note.text.trim()}`, '');
    }
  });
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------------------------------------------------
// Espaces, arbre, campagnes, exécutions (DTO)
// ---------------------------------------------------------------------------------------------------------------------

export interface TestSpaceDTO {
  id: number;
  name: string;
  description: string;
  role: TestRole;
  /** La personne n'a ce rôle que par ses droits d'administration : elle n'est pas propriétaire de l'espace. */
  adminAccess: boolean;
  procedureCount: number;
  campaignCount: number;
  memberCount: number;
  /** Les exigences peuvent suivre la dernière version d'une note (`latest`) ; sinon une version étiquetée est exigée. */
  allowLatest: boolean;
  /** Bouton « Créer un ticket » sur un item d'une exécution. */
  failureTickets: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `template` : modèle de l'espace (procédure à copier, ou dont on insère des chapitres). */
export const TEST_NODE_KINDS = ['folder', 'procedure', 'template'] as const;
export type TestNodeKind = (typeof TEST_NODE_KINDS)[number];

export interface TestNodeDTO {
  id: number;
  spaceId: number;
  /** Chemin dans l'espace, avec des `/` : `Recette/Connexion`. */
  path: string;
  kind: TestNodeKind;
  status: TestProcedureStatus;
  priority: TestPriority;
  chapterCount: number;
  itemCount: number;
  /** Dernier résultat d'exécution de la procédure (`null` : jamais passée). */
  lastRun: { id: number; status: TestRunStatus; at: string } | null;
  updatedAt: string;
  updatedBy: number | null;
  deletedAt: string | null;
}

/** Procédure ouverte : son contenu et sa révision (chaque envoi d'opérations la fait avancer de 1). */
export interface TestProcedureDTO {
  node: TestNodeDTO;
  space: { id: number; name: string };
  role: TestRole;
  revision: number;
  procedure: TestProcedure;
}

export interface TestAssetDTO {
  id: number;
  spaceId: number;
  key: string;
  name: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  createdBy: number | null;
  createdAt: string;
}

export const testAssetUrl = (key: string): string => `/api/test-assets/${encodeURIComponent(key)}`;

export type TestResultCounts = Record<TestResultStatus, number>;
export const emptyCounts = (): TestResultCounts => ({ untested: 0, passed: 0, failed: 0, blocked: 0, skipped: 0 });

/** État d'une exécution d'après le compte de ses résultats. */
export function runStatusOf(counts: TestResultCounts, total: number): TestRunStatus {
  if (counts.failed > 0) return 'failed';
  if (counts.blocked > 0) return 'blocked';
  const done = counts.passed + counts.skipped;
  if (total > 0 && done >= total) return 'passed';
  return done > 0 ? 'running' : 'todo';
}

export interface TestCampaignDeliveryDTO {
  projectId: number;
  projectName: string;
  projectKey: string;
  deliveryId: number;
  name: string;
  dueDate: string | null;
}

export interface TestCampaignDTO {
  id: number;
  spaceId: number;
  name: string;
  description: string;
  /** Version testée (texte libre : « 2.3.0-rc1 »). */
  version: string;
  status: TestCampaignStatus;
  /** Livraison (release) d'un projet que la campagne valide ; `null` : aucune, ou plus visible. */
  delivery: TestCampaignDeliveryDTO | null;
  startsOn: string | null;
  endsOn: string | null;
  runCount: number;
  /** Résultats de tous les items de ses exécutions. */
  counts: TestResultCounts;
  total: number;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestRunDTO {
  id: number;
  spaceId: number;
  campaignId: number | null;
  /** Procédure passée (`null` : supprimée depuis ; `title` garde son nom). */
  nodeId: number | null;
  title: string;
  assigneeId: number | null;
  status: TestRunStatus;
  counts: TestResultCounts;
  total: number;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TestResultDTO {
  itemId: string;
  status: TestResultStatus;
  /** Ce qu'on a constaté (Markdown). */
  comment: string;
  /** Captures prises pendant le passage, annotables comme celles de la procédure. */
  media: TestMedia[];
  /** Tickets ouverts depuis ce résultat (anomalies). */
  ticketIds: number[];
  userId: number | null;
  updatedAt: string;
}

/** Exécution ouverte : la procédure telle qu'elle était à son lancement, et les résultats. */
export interface TestRunDetailDTO {
  run: TestRunDTO;
  procedure: TestProcedure;
  results: TestResultDTO[];
}

/** `restore` : version créée en restaurant une version plus ancienne. */
export type TestVersionKind = 'edit' | 'restore';

/** Une version de l'historique d'une procédure (son contenu se lit à part). */
export interface TestVersionDTO {
  id: number;
  createdAt: string;
  userId: number | null;
  kind: TestVersionKind;
  itemCount: number;
  /** Étiquette : version nommée (« Validée v2.3 »), jamais effacée de l'historique. */
  tag: string | null;
  taggedAt: string | null;
}

export interface TestCommentDTO {
  id: number;
  nodeId: number;
  /** Chapitre ou étape commenté ; vide : la procédure. */
  target: string;
  parentId: number | null;
  userId: number | null;
  body: string;
  resolvedAt: string | null;
  resolvedBy: number | null;
  createdAt: string;
  updatedAt: string;
  reactions: ReactionDTO[];
}

export interface TestSearchHitDTO {
  id: number;
  title: string;
  path: string;
  spaceId: number;
  spaceName: string;
  status: TestProcedureStatus;
  snippet: string;
}

/** Procédure citée ou qui cite (liens et rétroliens d'une note, d'un ticket, d'un tableau ou d'une autre procédure). */
export interface TestLinkDTO {
  id: number;
  spaceId: number;
  spaceName: string;
  path: string;
  title: string;
  status: TestProcedureStatus;
  lastRun: TestNodeDTO['lastRun'];
  /** Elle couvre ce ticket (exigence), en plus de le citer peut-être. */
  covers?: boolean;
  /** Rétrolien : items qui citent l'objet, pour ouvrir la procédure sur le premier. */
  items?: string[];
}

/** Procédure qui couvre une note (vue couverture) : ses exigences sur cette note, version et zones. */
export interface DocCoverageDTO extends TestLinkDTO {
  requirements: Array<{ versionId: number | null; tag: string | null; zones: TestDocRequirement['zones'] }>;
}

/** Qui modifie quoi, en direct : `target` est le chapitre, l'étape ou `meta` (en-tête) en cours d'édition. */
export interface TestPresenceDTO {
  userId: number;
  nodeId: number | null;
  target: string | null;
}

/** Nom affiché d'une procédure (dernier segment du chemin). */
export const testTitle = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

/** Pourcentage de ce qui a été passé (réussi, échoué, bloqué, non applicable). */
export function countsProgress(counts: TestResultCounts, total: number): number {
  if (total <= 0) return 0;
  return Math.round(((total - counts.untested) / total) * 100);
}

/** Les comptes de résultats d'une exécution, d'après ses items et ses résultats. */
export function countResults(doc: TestProcedure, results: ReadonlyArray<Pick<TestResultDTO, 'itemId' | 'status'>>): { counts: TestResultCounts; total: number } {
  const counts = emptyCounts();
  const byItem = new Map(results.map((result) => [result.itemId, result.status]));
  const items = procedureItems(doc);
  for (const { item } of items) counts[byItem.get(item.id) ?? 'untested'] += 1;
  return { counts, total: items.length };
}
