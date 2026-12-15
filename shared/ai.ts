/** Assistant IA : réglages (fournisseurs compatibles OpenAI v1) et protocole du panneau de discussion. */

import type { TicketStatus } from './constants.ts';
import type { BoardElement } from './boards.ts';
import type { Locale } from './locales.ts';
import type { TestProcedure } from './testing.ts';

export const DEFAULT_AI_BASE_URL = 'https://api.openai.com/v1';
export const DEFAULT_AI_MODEL = 'gpt-4o-mini';
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/** Niveaux de réflexion proposés aux modèles qui en ont (paramètre `reasoning_effort`). */
export const REASONING_LEVELS = ['minimal', 'low', 'medium', 'high'] as const;
export type ReasoningLevel = (typeof REASONING_LEVELS)[number];

/**
 * Un réglage de réflexion proposé pour un modèle : son nom dans le panneau, et les paramètres ajoutés à la requête
 * `chat/completions` quand il est choisi (chaque fournisseur a les siens : `reasoning_effort`, `enable_thinking`…).
 */
export interface AiReasoningOption {
  /** Identifiant envoyé par le panneau (`reasoning`). */
  id: string;
  /** Nom affiché ; vide : le nom habituel de l'identifiant (`low` → « Faible », `off` → « Sans »…). */
  label: string;
  params: Record<string, unknown>;
}

/** Paramètres de la requête qu'un réglage de réflexion ne peut pas remplacer. */
export const RESERVED_REASONING_PARAMS = ['model', 'messages', 'tools', 'tool_choice', 'stream', 'n'];

const effort = (id: string, params: Record<string, unknown>): AiReasoningOption => ({ id, label: '', params });

/**
 * Préréglages des réglages de réflexion, d'après la documentation de chaque fournisseur. « Personnalisé » (une liste
 * qui ne correspond à aucun) laisse l'administrateur écrire les siens.
 */
export const REASONING_PRESETS: Array<{ key: string; label: string; options: AiReasoningOption[] }> = [
  { key: 'openai', label: 'OpenAI', options: REASONING_LEVELS.map((level) => effort(level, { reasoning_effort: level })) },
  // Qwen (Alibaba Cloud Model Studio, mode compatible OpenAI) : un interrupteur.
  { key: 'qwen', label: 'Qwen', options: [effort('off', { enable_thinking: false }), effort('on', { enable_thinking: true })] },
  // DeepSeek V4 et V4.1 (Flash, Pro) : `thinking` l'active, `reasoning_effort` (low, high, max) règle l'effort.
  {
    key: 'deepseek',
    label: 'DeepSeek V4.1 Flash',
    options: [
      effort('off', { thinking: { type: 'disabled' } }),
      effort('low', { thinking: { type: 'enabled' }, reasoning_effort: 'low' }),
      effort('high', { thinking: { type: 'enabled' }, reasoning_effort: 'high' }),
      effort('max', { thinking: { type: 'enabled' }, reasoning_effort: 'max' }),
    ],
  },
];

/** Réglages de réflexion d'un modèle : les siens, sinon ceux d'OpenAI (`reasoning_effort`) ; aucun sans réflexion. */
export function reasoningOptionsOf(model: Pick<AiModelDTO, 'reasoning' | 'reasoningOptions'>): AiReasoningOption[] {
  if (!model.reasoning) return [];
  return model.reasoningOptions?.length ? model.reasoningOptions : REASONING_PRESETS[0]!.options;
}

/** Préréglage auquel correspond une liste de réglages, ou `custom`. */
export function reasoningPresetOf(options: readonly AiReasoningOption[] | undefined): string {
  if (!options?.length) return 'openai';
  const same = (a: readonly AiReasoningOption[], b: readonly AiReasoningOption[]): boolean => a.length === b.length && a.every((option, index) => option.id === b[index]!.id && option.label === b[index]!.label && JSON.stringify(option.params) === JSON.stringify(b[index]!.params));
  return REASONING_PRESETS.find((preset) => same(preset.options, options))?.key ?? 'custom';
}

/** Paramètres d'un réglage à ajouter à la requête (sans ceux que FastBoard fixe lui-même). */
export function reasoningParams(option: AiReasoningOption): Record<string, unknown> {
  return Object.fromEntries(Object.entries(option.params).filter(([key]) => !RESERVED_REASONING_PARAMS.includes(key)));
}

/** Un modèle mis à disposition par l'administrateur, avec ses capacités. */
export interface AiModelDTO {
  id: string;
  /** Nom affiché (facultatif ; sinon l'identifiant). */
  label: string;
  /** Le modèle comprend les images (on peut lui en joindre). */
  vision: boolean;
  /** Taille du contexte en jetons : la conversation et les résultats d'outils sont réduits pour y tenir. */
  contextWindow: number;
  /** Le modèle a des réglages de réflexion. */
  reasoning: boolean;
  /** Réglages de réflexion proposés ; absent : les quatre niveaux d'OpenAI (`reasoning_effort`). */
  reasoningOptions?: AiReasoningOption[];
}

/** Un fournisseur compatible OpenAI v1 (OpenAI, Azure OpenAI, Mistral, DeepSeek, Ollama, LM Studio…) et ses modèles. */
export interface AiProviderDTO {
  /** Identifiant stable (lettres et chiffres), préfixe des références de modèle. */
  id: string;
  name: string;
  baseUrl: string;
  /** Délai maximal d'une réponse du fournisseur, en secondes. */
  timeoutSeconds: number;
  models: AiModelDTO[];
  /** Une clé est enregistrée (elle n'est jamais renvoyée). */
  hasKey: boolean;
  /** Quatre derniers caractères de la clé, pour la reconnaître. */
  keyHint: string | null;
  /** `false` : certificat HTTPS accepté même s'il n'est pas reconnu (auto-signé). */
  verifyCertificate: boolean;
}

export interface AiSettingsDTO {
  enabled: boolean;
  providers: AiProviderDTO[];
  /** Référence du modèle par défaut (`fournisseur:modèle`, voir `modelRef`). */
  defaultModel: string;
  /** Allers-retours maximum entre le modèle et les outils pour une question (« tours de réflexion »). */
  maxSteps: number;
  /** Échanges précédents (question + réponse) transmis au modèle (« tours de discussion »). */
  maxTurns: number;
  updatedAt: string | null;
}

/** Modèle proposé dans le panneau : référence unique, fournisseur et capacités. */
export interface AiModelChoiceDTO extends AiModelDTO {
  ref: string;
  provider: string;
}

/** Référence d'un modèle : identifiant du fournisseur, deux-points, identifiant du modèle (qui peut contenir « : » ou « / »). */
export function modelRef(providerId: string, modelId: string): string {
  return `${providerId}:${modelId}`;
}

export function parseModelRef(ref: string): { providerId: string; modelId: string } | null {
  const index = ref.indexOf(':');
  return index > 0 ? { providerId: ref.slice(0, index), modelId: ref.slice(index + 1) } : null;
}

/** Modèle trouvé chez le fournisseur (`GET /models`), avec des capacités devinées d'après son nom. */
export interface DetectedModelDTO extends AiModelDTO {
  ownedBy: string | null;
}

/** Fichier joint à un message : son texte, extrait dans le navigateur (CSV, PDF, texte, JSON…). */
export interface AiFile {
  name: string;
  /** Type MIME d'origine (ex. `text/csv`, `application/pdf`), vide s'il est inconnu. */
  type: string;
  /** Contenu texte, au plus `AI_LIMITS.fileChars` caractères. */
  text: string;
  /** Nombre de pages (PDF). */
  pages?: number;
  /** Le texte a été coupé (fichier trop long). */
  truncated?: boolean;
}

export interface AiMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Images jointes (URL `data:image/…;base64,…`), envoyées seulement aux modèles avec vision. */
  images?: string[];
  /** Fichiers joints (texte extrait), envoyés à tous les modèles. */
  files?: AiFile[];
}

export const AI_CONTEXT_KINDS = ['project', 'ticket', 'space', 'note', 'board', 'test', 'campaign'] as const;
export type AiContextKind = (typeof AI_CONTEXT_KINDS)[number];

/** Élément ajouté à la main au contexte de l'assistant. */
export interface AiContextItem {
  kind: AiContextKind;
  id: number;
}

/**
 * Contexte de l'assistant : le projet et le ticket affichés, ou l'espace de documentation et sa note, et les éléments
 * que la personne y a ajoutés à la main (`items`).
 */
export interface AiContext {
  projectId?: number | null;
  ticketId?: number | null;
  docSpaceId?: number | null;
  docNodeId?: number | null;
  /** Tableau blanc ouvert. */
  boardId?: number | null;
  /** Procédure de test ouverte. */
  testNodeId?: number | null;
  /** Campagne de test ouverte. */
  testCampaignId?: number | null;
  items?: AiContextItem[];
}

/**
 * Contexte envoyé au serveur depuis une liste d'éléments choisis : le premier ticket et la première note deviennent
 * « ce ticket » et « cette note » (avec leur projet et leur espace, `parentId`), le reste va dans `items`.
 */
export function contextOfItems(entries: ReadonlyArray<AiContextItem & { parentId?: number | null }>): AiContext {
  const ticket = entries.find((entry) => entry.kind === 'ticket');
  const note = entries.find((entry) => entry.kind === 'note');
  const board = entries.find((entry) => entry.kind === 'board');
  const test = entries.find((entry) => entry.kind === 'test');
  const campaign = entries.find((entry) => entry.kind === 'campaign');
  const projectId = ticket?.parentId ?? entries.find((entry) => entry.kind === 'project')?.id ?? null;
  const spaceId = note?.parentId ?? entries.find((entry) => entry.kind === 'space')?.id ?? null;
  const primary = (entry: AiContextItem): boolean =>
    entry === ticket ||
    entry === note ||
    entry === board ||
    entry === test ||
    entry === campaign ||
    (entry.kind === 'project' && entry.id === projectId) ||
    (entry.kind === 'space' && entry.id === spaceId);
  const items = entries.filter((entry) => !primary(entry)).map(({ kind, id }) => ({ kind, id }));
  return {
    projectId,
    ticketId: ticket?.id ?? null,
    docSpaceId: spaceId,
    docNodeId: note?.id ?? null,
    boardId: board?.id ?? null,
    testNodeId: test?.id ?? null,
    testCampaignId: campaign?.id ?? null,
    ...(items.length ? { items } : {}),
  };
}

/** `apply` : l'assistant modifie directement ; `propose` : il propose des modifications que la personne valide. */
export type AiWriteMode = 'apply' | 'propose';

export interface AiChatRequest {
  messages: AiMessage[];
  context: AiContext;
  /** Autorise l'assistant à modifier (si la personne en a le droit). */
  allowWrite: boolean;
  writeMode?: AiWriteMode;
  /** Modèle choisi dans le panneau (référence parmi ceux mis à disposition) ; absent = modèle par défaut. */
  model?: string;
  /** Réglage de réflexion choisi (identifiant d'un réglage du modèle) ; absent = réglage du fournisseur. */
  reasoning?: string;
  /**
   * Le panneau sait dessiner des images pour le modèle (vue d'un tableau blanc, image réduite) : le serveur, qui ne
   * dessine pas lui-même, les lui demande pendant la réponse (évènement `render`).
   */
  canRender?: boolean;
  /**
   * Langue de l'interface de la personne (langue de FastBoard chez elle) : le modèle y rédige sa réflexion, et y répond
   * quand la langue du message ne se déduit pas. Absente : langue du compte, sinon le français.
   */
  locale?: Locale;
}

/**
 * Source consultée par l'assistant pour répondre (ticket, note, tableau blanc, projet) : le panneau la liste sous la
 * réponse, cliquable.
 */
export interface AiSourceDTO {
  kind: 'ticket' | 'doc' | 'board' | 'test' | 'project';
  id: number;
  /** Ce qui s'affiche : clé et titre d'un ticket, titre d'une note… */
  label: string;
  /** Précision (chemin d'une note, espace…). */
  detail?: string;
  /** Projet d'un ticket : pour l'ouvrir sans détour. */
  projectId?: number;
}

/** Séparateur entre le numéro d'une ligne et son texte dans ce que lit l'assistant (`12│ texte`). */
export const LINE_MARK = '│';

/** Texte numéroté ligne à ligne, à partir de `first` : ce que l'assistant lit d'une note, pour en citer des lignes. */
export function numberLines(text: string, first = 1): string {
  return text
    .split('\n')
    .map((line, index) => `${first + index}${LINE_MARK} ${line}`)
    .join('\n');
}

/** Retire les numéros de ligne qu'un modèle aurait recopiés (chaque ligne non vide en porte un) ; sinon, le texte tel quel. */
export function withoutLineNumbers(text: string): string {
  const lines = text.split('\n');
  const mark = new RegExp(`^\\s*\\d+${LINE_MARK} ?`);
  if (!lines.some((line) => line.trim()) || !lines.every((line) => !line.trim() || mark.test(line))) return text;
  return lines.map((line) => line.replace(mark, '')).join('\n');
}

/** Image que l'assistant peut lire : fichier de la documentation, image d'un tableau blanc, pièce jointe d'un ticket. */
export type AiImageSource = { kind: 'doc'; id: number } | { kind: 'asset'; key: string } | { kind: 'attachment'; id: number };

/** Zone d'un tableau blanc, dans ses coordonnées. */
export interface AiBoardRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Image demandée au panneau pendant une réponse : vue d'un tableau (entier ou une zone), ou image réduite. */
export type AiRenderRequest =
  | { kind: 'board'; boardId: number; region: AiBoardRegion | null; width: number }
  | { kind: 'image'; source: AiImageSource; maxSide: number }
  /** Image dessinée par l'assistant (schéma en SVG), à enregistrer : PNG de `width` pixels de large, fond transparent sans `background`. */
  | { kind: 'svg'; svg: string; width: number; background: string | null };

/** Adresse (dans l'application) d'une image lisible par l'assistant. */
export function aiImageUrl(source: AiImageSource): string {
  if (source.kind === 'doc') return `/api/documentation/nodes/${source.id}/raw`;
  if (source.kind === 'asset') return `/api/board-assets/${source.key}`;
  return `/api/attachments/${source.id}/download?inline=1`;
}

/** Référence d'une image donnée au modèle (`doc:12`, `asset:…`, `attachment:7`), et l'inverse. */
export function aiImageRef(source: AiImageSource): string {
  return source.kind === 'asset' ? `asset:${source.key}` : `${source.kind}:${source.id}`;
}

export function parseAiImageRef(ref: unknown): AiImageSource | null {
  const match = typeof ref === 'string' ? /^(doc|attachment):(\d+)$|^asset:([A-Za-z0-9_.-]{8,80})$/.exec(ref.trim()) : null;
  if (!match) return null;
  if (match[3]) return { kind: 'asset', key: match[3] };
  return { kind: match[1] as 'doc' | 'attachment', id: Number(match[2]) };
}

/** Champs d'un ticket modifiables par l'assistant (identifiants déjà résolus). */
export interface AiTicketFields {
  title?: string;
  description?: string;
  status?: TicketStatus;
  priorityId?: number | null;
  categoryId?: number | null;
  deliveryId?: number | null;
  componentIds?: number[];
  assigneeIds?: number[];
  startDate?: string | null;
  endDate?: string | null;
  progress?: number;
  parentId?: number | null;
}

/** Champs d'une campagne de test que l'assistant peut écrire. */
export interface AiCampaignFields {
  name?: string;
  description?: string;
  version?: string;
  status?: 'planned' | 'running' | 'done';
  startsOn?: string | null;
  endsOn?: string | null;
}

/** Ce qu'il faut rejouer pour appliquer (ou annuler) une modification de l'assistant, avec l'API habituelle. */
export type AiChangeAction =
  | { kind: 'ticket.create'; projectId: number; fields: AiTicketFields & { title: string }; ticketId: number | null }
  | { kind: 'ticket.update'; ticketId: number; before: AiTicketFields; after: AiTicketFields }
  | { kind: 'comment.create'; ticketId: number; body: string; commentId: number | null }
  | { kind: 'part.create'; ticketId: number; note: string; userId: number | null; partId: number | null }
  | { kind: 'part.update'; ticketId: number; partId: number; before: { done?: boolean; note?: string }; after: { done?: boolean; note?: string } }
  | { kind: 'link.create'; ticketId: number; targetId: number; reason: string; linkId: number | null }
  | { kind: 'doc.create'; spaceId: number; path: string; content: string; nodeId: number | null }
  /** Passage remplacé, avec son contexte : le rejouer respecte ce qui a été écrit ailleurs dans la note entre-temps. */
  | { kind: 'doc.edit'; nodeId: number; before: string; after: string }
  /** Éléments d'un tableau blanc : `before` (absents s'ils sont ajoutés) devient `after` (absents s'ils sont retirés). */
  | { kind: 'board.elements'; boardId: number; before: BoardElement[]; after: BoardElement[] }
  | { kind: 'board.create'; spaceId: number; path: string; elements: BoardElement[]; nodeId: number | null }
  | { kind: 'test.create'; spaceId: number; path: string; procedure: TestProcedure; nodeId: number | null }
  /** Procédure modifiée : `before` devient `after` (et l'inverse pour annuler, tant que personne n'y a touché depuis). */
  | { kind: 'test.edit'; nodeId: number; before: TestProcedure; after: TestProcedure }
  /** Campagne créée, avec une exécution par procédure. */
  | { kind: 'campaign.create'; spaceId: number; input: AiCampaignFields & { name: string }; nodeIds: number[]; assigneeId: number | null; campaignId: number | null }
  /** Campagne modifiée (champs `before` → `after`), et procédures ajoutées (`runIds` : leurs exécutions créées). */
  | { kind: 'campaign.edit'; campaignId: number; before: AiCampaignFields; after: AiCampaignFields; nodeIds: number[]; assigneeId: number | null; runIds: number[] }
  /**
   * Images intégrées d'une note (base64) rangées comme de vraies images : `imageIds` les images créées, `before` et
   * `after` les versions de la note autour du changement (pour l'annuler).
   */
  | { kind: 'doc.images'; nodeId: number; imageIds: number[]; before: number | null; after: number | null }
  /**
   * Image créée dans un espace de documentation, dans le dossier des images de `folder` : dessinée d'après un SVG écrit
   * par l'assistant, ou copiée d'une image lisible (`source`).
   */
  | { kind: 'doc.image'; spaceId: number; folder: string; name: string; svg: string | null; width: number; background: string | null; source: AiImageSource | null; nodeId: number | null; path: string | null };

/** Une modification faite (ou proposée) par l'assistant, telle qu'affichée dans le panneau. */
export interface AiChangeDTO {
  id: string;
  /** Ex. « Modification de APP-12 ». */
  label: string;
  /** `null` : modification de la documentation. */
  projectId: number | null;
  ticketKey: string | null;
  /** Différences lisibles (valeurs affichées, pas des identifiants). */
  diff: Array<{ field: string; from: string | null; to: string | null }>;
  /** `applied` : faite ; `pending` : proposée, à valider ; `reverted` : annulée ; `rejected` : proposition écartée. */
  state: 'applied' | 'pending' | 'reverted' | 'rejected';
  action: AiChangeAction;
}

/** Évènements envoyés pendant une réponse (flux `text/event-stream`). */
export type AiStreamEvent =
  /** Modèle effectivement utilisé. */
  | { type: 'model'; model: string; label: string }
  /** L'assistant utilise un outil (recherche, lecture, modification…). */
  | { type: 'step'; id: string; tool: string; label: string; status: 'running' | 'done' | 'failed'; detail?: string; write: boolean; image?: string }
  /**
   * Le serveur demande au panneau une image pour le modèle (vue d'un tableau, image réduite) : le panneau la dessine et
   * la renvoie par `POST /api/ai/renders/{id}`. `stepId` : l'étape qui l'attend (le panneau y montre l'image).
   */
  | { type: 'render'; id: string; stepId: string; request: AiRenderRequest }
  /** Raisonnement renvoyé par le modèle (modèles « de réflexion » qui l'exposent). */
  | { type: 'thought'; id: string; text: string }
  /** Modification faite ou proposée. */
  | { type: 'change'; change: AiChangeDTO }
  /** Source consultée (une fois par élément) : listée sous la réponse. */
  | { type: 'source'; source: AiSourceDTO }
  /** Réponse finale (Markdown). */
  | { type: 'message'; content: string }
  | { type: 'error'; message: string }
  | { type: 'done'; changes: number };

export const AI_LIMITS = {
  /** Description d'un thème demandé à l'IA. */
  themeDescription: 1_000,
  /** Messages acceptés par requête (le serveur n'en garde ensuite que `maxTurns` échanges). */
  messages: 200,
  messageChars: 12_000,
  /** Valeurs par défaut et bornes des tours de réflexion et de discussion. */
  steps: 10,
  stepsMax: 50,
  turns: 20,
  turnsMax: 100,
  timeoutSeconds: 120,
  timeoutMax: 900,
  imagesPerMessage: 4,
  /** Images que l'assistant peut regarder pendant une réponse (vues de tableaux, images lues). */
  viewsPerAnswer: 10,
  /** Sources listées sous une réponse (tickets, notes, tableaux, projets lus). */
  sourcesPerAnswer: 30,
  /** Largeur par défaut et maximale d'une vue de tableau dessinée pour le modèle (en pixels). */
  renderWidth: 1400,
  renderWidthMax: 2048,
  /** Côté maximal d'une image réduite pour le modèle. */
  renderSide: 1568,
  /** Délai laissé au panneau pour dessiner une image demandée. */
  renderTimeoutSeconds: 45,
  /** SVG d'une image dessinée par l'assistant (en caractères), et largeur de l'image enregistrée (en pixels). */
  svgChars: 100_000,
  drawWidth: 1200,
  drawWidthMax: 2400,
  /** Éléments ajoutés à la main au contexte. */
  contextItems: 12,
  /** Taille maximale d'une image jointe (URL data, en caractères). */
  imageChars: 3_000_000,
  filesPerMessage: 5,
  /** Texte gardé par fichier joint (en caractères). */
  fileChars: 200_000,
  /** Taille maximale d'un fichier choisi dans le panneau (en octets), avant extraction du texte. */
  fileBytes: 25 * 1024 * 1024,
  models: 50,
  providers: 10,
  /** Réglages de réflexion par modèle, et taille de leurs paramètres (JSON, en caractères). */
  reasoningOptions: 8,
  reasoningParamsChars: 2_000,
  /** Conversations gardées par personne. */
  conversations: 50,
  /** Taille maximale d'une conversation enregistrée (JSON, en caractères). */
  conversationChars: 2_000_000,
};

/** Une conversation enregistrée (les 50 dernières de chaque personne sont gardées). */
export interface AiConversationSummaryDTO {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AiConversationDTO extends AiConversationSummaryDTO {
  context: AiContext;
  /** Tours affichés dans le panneau (format propre à l'interface). */
  turns: unknown[];
}

/** Capacités probables d'un modèle d'après son nom (à vérifier par l'administrateur). */
export function guessCapabilities(id: string): Pick<AiModelDTO, 'vision' | 'reasoning' | 'contextWindow' | 'reasoningOptions'> {
  const name = id.toLowerCase();
  const vision = /gpt-4o|gpt-4\.1|gpt-4-turbo|gpt-5|o3|o4|vision|-vl|vl-|llava|pixtral|gemini|claude|qwen.*vl|gemma-3|llama-?3\.2.*vision|mistral-(small|medium)-(2503|2505|latest)|grok-.*vision/.test(name);
  // Réglages de réflexion propres au fournisseur, quand son nom le dit.
  const preset = /deepseek-(v4|flash|pro)|deepseek.*v4/.test(name) ? 'deepseek' : /qwen3|qwen-(plus|max|flash|turbo)|qwq/.test(name) ? 'qwen' : null;
  const reasoning = preset !== null || /(^|[^a-z])o[1345](-|$)|gpt-5|reasoner|-r1|deepseek-r|thinking|magistral|grok-3-mini|grok-4/.test(name);
  const contextWindow = /gpt-4\.1|gemini/.test(name) ? 1_000_000 : /gpt-5|o3|o4/.test(name) ? 200_000 : /gpt-3\.5/.test(name) ? 16_000 : /llama|mistral|qwen|gemma|phi/.test(name) ? 32_000 : DEFAULT_CONTEXT_WINDOW;
  const options = preset ? REASONING_PRESETS.find((entry) => entry.key === preset)!.options : null;
  return { vision, reasoning, contextWindow, ...(options ? { reasoningOptions: structuredClone(options) } : {}) };
}
