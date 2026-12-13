import type { TestLinkDTO } from './testing.ts';
import type { DocLinkNoteDTO, DocLinkTicketDTO, DocMemberDTO, DocRole } from './docs.ts';

/**
 * Tableaux blancs : des espaces (comme la documentation) qui rangent des tableaux en dossiers. Un tableau est un
 * ensemble d'éléments posés sur un plan infini, en coordonnées « monde » (pixels au zoom 100 %), édité à plusieurs
 * en temps réel (Yjs : une carte `elements` id → élément).
 */

export type BoardRole = DocRole;
export type BoardMemberDTO = DocMemberDTO;

export const BOARD_LIMITS = {
  nameMax: 120,
  descriptionMax: 2000,
  pathMax: 500,
  depthMax: 12,
  nodesPerSpace: 5000,
  /** Éléments d'un tableau. */
  elements: 5000,
  /** Texte d'un élément. */
  textMax: 10_000,
  /** Cellules d'un tableau (lignes × colonnes). */
  tableCells: 2500,
  /** Points d'un trait à main levée. */
  pathPoints: 4000,
  /** Taille de l'ensemble des éléments, en JSON. */
  jsonBytes: 5 * 1024 * 1024,
  retentionDays: 15,
} as const;

/** Historique d'un tableau : nombre de versions gardées, et délai sous lequel les enregistrements d'une personne se regroupent. */
export const BOARD_VERSION_LIMITS = { perBoard: 300, mergeMs: 60_000 } as const;
/** `restore` : version créée en restaurant une version plus ancienne. */
export type BoardVersionKind = 'edit' | 'restore';

/** Une version de l'historique d'un tableau (ses éléments se lisent à part). */
export interface BoardVersionDTO {
  id: number;
  createdAt: string;
  /** Auteur du dernier enregistrement de cette version ; `null` : inconnu (compte supprimé, jeton d'API retiré…). */
  userId: number | null;
  kind: BoardVersionKind;
  elementCount: number;
  /** Étiquette : version nommée, jamais effacée de l'historique. */
  tag: string | null;
  taggedAt: string | null;
  /** Image gardée avec l'étiquette (le tableau tel qu'il était dessiné), en SVG ou en WebP ; `null` : aucune. */
  image: { size: number; format: BoardVersionImageFormat } | null;
}

/** Ce qui change entre deux états d'un tableau : identifiants ajoutés, modifiés et retirés. */
export function diffElements(before: readonly BoardElement[], after: readonly BoardElement[]): { added: string[]; changed: string[]; removed: string[] } {
  const previous = new Map(before.map((element) => [element.id, JSON.stringify(element)]));
  const added: string[] = [];
  const changed: string[] = [];
  for (const element of after) {
    const old = previous.get(element.id);
    if (old === undefined) added.push(element.id);
    else if (old !== JSON.stringify(element)) changed.push(element.id);
    previous.delete(element.id);
  }
  return { added, changed, removed: [...previous.keys()] };
}

export interface BoardSpaceDTO {
  id: number;
  name: string;
  description: string;
  /** Recherche sémantique (RAG) : ses tableaux sont indexés pour l'assistant IA. */
  rag: boolean;
  role: BoardRole;
  /** La personne n'a ce rôle que par ses droits d'administration : elle n'est pas propriétaire de l'espace. */
  adminAccess: boolean;
  boardCount: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

/** `template` : modèle de l'espace, inséré dans les tableaux (ses copies restent liées à lui). */
export type BoardNodeKind = 'folder' | 'board' | 'template';

export interface BoardNodeDTO {
  id: number;
  spaceId: number;
  /** Chemin dans l'espace, avec des `/` : `Dossier/Sous-dossier/Mon tableau`. */
  path: string;
  kind: BoardNodeKind;
  /** Nombre d'éléments d'un tableau. */
  elementCount: number;
  /** À qui le tableau est partagé en plus des membres de l'espace (`null` : à personne). */
  share: BoardShareAudience | null;
  updatedAt: string;
  updatedBy: number | null;
  deletedAt: string | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Partage d'un tableau
// ---------------------------------------------------------------------------------------------------------------------

/** `users` : toute personne connectée ; `people` : une liste ; `public` : tout le monde, même sans compte. */
export const BOARD_SHARE_AUDIENCES = ['users', 'people', 'public'] as const;
export type BoardShareAudience = (typeof BOARD_SHARE_AUDIENCES)[number];
/** Droits donnés par le partage. */
export const BOARD_SHARE_ROLES = ['reader', 'editor'] as const;
export type BoardShareRole = (typeof BOARD_SHARE_ROLES)[number];

/**
 * Affichage d'un tableau cité dans une note ou un ticket, écrit après son numéro : `@[Architecture](board:7#image)`.
 * `link` : un simple lien ; `card` : son nom et son aperçu ; `image` : son image seule ; `embed` : une vue où l'on se
 * déplace et où l'on zoome. Sans rien, le tableau s'affiche en carte s'il est seul sur sa ligne, en lien sinon.
 */
export const BOARD_MENTION_VIEWS = ['link', 'card', 'image', 'embed'] as const;
export type BoardMentionView = (typeof BOARD_MENTION_VIEWS)[number];

/** Affichage demandé par le suffixe d'une mention (`image`, `embed`…), ou `null` s'il est absent ou inconnu. */
export function boardMentionView(suffix: string | null | undefined): BoardMentionView | null {
  return (BOARD_MENTION_VIEWS as readonly string[]).includes(suffix ?? '') ? (suffix as BoardMentionView) : null;
}

/**
 * Suffixe d'une mention (source d'expression régulière), facultatif : l'affichage d'un tableau (`#image`), des lignes
 * citées d'une note (`#L12-18`) ou des éléments cités d'un tableau (`#el:a1b2c3,d4e5f6`, voir `shared/citations.ts`).
 */
export const MENTION_VIEW_SUFFIX = '(?:#([A-Za-z0-9:,_-]{1,400}))?';

export const BOARD_SHARE_LIMITS = {
  passwordMin: 4,
  passwordMax: 200,
  people: 200,
  /** Durée d'un accès ouvert par le mot de passe. */
  tokenDays: 7,
  guestNameMax: 40,
} as const;

/** Partage d'un tableau, vu par ceux qui le règlent. */
export interface BoardShareDTO {
  /** Adresse : `/t/{slug}`. */
  slug: string;
  audience: BoardShareAudience;
  people: number[];
  role: BoardShareRole;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Ce qu'un visiteur apprend d'un tableau partagé, une fois l'accès vérifié. */
export interface BoardShareInfoDTO {
  slug: string;
  boardId: number;
  title: string;
  spaceName: string;
  /** Droits du visiteur : ceux du partage, ou ceux de son rôle dans l'espace s'ils sont plus larges. */
  role: BoardRole;
  /** Le visiteur est membre de l'espace (il peut ouvrir le tableau dans l'application). */
  member: boolean;
  spaceId: number | null;
}

/** Résultat de la recherche de tableaux (mentions, Fast Element). */
export interface BoardSearchHitDTO {
  id: number;
  spaceId: number;
  spaceName: string;
  path: string;
  title: string;
  /** Rétrolien : éléments du tableau (Fast Elements) qui montrent l'objet, pour l'ouvrir sur eux. */
  elements?: string[];
}

/** Ce qui cite un tableau (notes et tickets par une mention, tableaux par un Fast Element), et ce qu'il montre. */
export interface BoardLinksDTO {
  /** `tests` : procédures qui le citent (ou couvrent ce ticket). */
  backlinks: { notes: DocLinkNoteDTO[]; tickets: DocLinkTicketDTO[]; boards: BoardSearchHitDTO[]; tests?: TestLinkDTO[] };
  outgoing: { notes: DocLinkNoteDTO[]; tickets: DocLinkTicketDTO[]; boards: BoardSearchHitDTO[]; tests?: TestLinkDTO[] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Éléments
// ---------------------------------------------------------------------------------------------------------------------

/** Couleurs : leurs teintes réelles dépendent du thème (variables CSS `--board-<couleur>-…`). */
export const BOARD_COLORS = ['default', 'gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'] as const;
export type BoardColor = (typeof BOARD_COLORS)[number];

export const SHAPE_KINDS = ['rect', 'rounded', 'ellipse', 'diamond', 'parallelogram', 'hexagon', 'cylinder', 'triangle', 'callout'] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

/** Remplissage : plein, contour seul, ou ni l'un ni l'autre (texte seul). */
export const FILL_STYLES = ['solid', 'outline', 'none'] as const;
export type FillStyle = (typeof FILL_STYLES)[number];

export const TEXT_SIZES = ['s', 'm', 'l', 'xl'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const TEXT_SIZE_PX: Record<TextSize, number> = { s: 12, m: 15, l: 20, xl: 28 };

export type Side = 'top' | 'right' | 'bottom' | 'left';

/**
 * Lien d'un élément avec le modèle dont il est une copie (façon « prefab ») : `id` du modèle, `inst` commun aux
 * éléments d'une même copie, `key` identifiant de l'élément dans le modèle, `v` version du modèle copiée.
 */
export interface TemplateLink {
  id: number;
  inst: string;
  key: string;
  v: string;
}

/** Un morceau de texte enrichi : gras, italique, souligné, barré, couleur (`#rrggbb`), taille (px), police, lien. */
export interface RichRun {
  t: string;
  b?: true;
  i?: true;
  u?: true;
  s?: true;
  c?: string;
  z?: number;
  f?: string;
  href?: string;
}

/** Une ligne de texte enrichi, et son alignement (sinon celui de l'élément). */
export interface RichLine {
  a?: 'left' | 'center' | 'right';
  r: RichRun[];
}

/**
 * Apparence exacte d'un élément, prioritaire sur la palette (diagrammes importés de draw.io, pour un rendu identique).
 * Couleurs en `#rrggbb`, `none` (aucune) ou `default` (fond, trait ou texte par défaut du thème) ; absentes : celles de
 * la couleur de palette de l'élément. Modifier la couleur, la taille ou le texte d'un
 * élément depuis le tableau retire la partie concernée.
 */
export interface ElementLook {
  fill?: string;
  stroke?: string;
  /** Couleur du texte. */
  text?: string;
  /** Épaisseur du contour (px). */
  width?: number;
  /** Pointillés du contour (`stroke-dasharray`). */
  dash?: string;
  /** Rotation en degrés, autour du centre. */
  rotate?: number;
  /** Miroir horizontal ou vertical de la forme (le texte reste à l'endroit). */
  flipH?: true;
  flipV?: true;
  opacity?: number;
  /** Rayon des coins arrondis (px). */
  radius?: number;
  /** Bulle : hauteur de la pointe, début et sommet de la pointe (0 à 1 de la largeur), largeur de sa base. */
  callout?: [number, number, number, number];
  fontSize?: number;
  font?: string;
  bold?: true;
  italic?: true;
  underline?: true;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  /** Marges intérieures du texte : haut, droite, bas, gauche (px). */
  pad?: [number, number, number, number];
  /** Le texte ne revient pas à la ligne tout seul. */
  nowrap?: true;
  /** Texte mis en forme ; `text` en garde la version brute (recherche, modification). */
  rich?: RichLine[];
  /** Image étirée à la taille de l'élément (sinon ses proportions sont gardées). */
  stretch?: true;
}

/** Apparence exacte d'un lien (diagrammes importés). */
export interface ConnectorLook {
  stroke?: string;
  width?: number;
  dash?: string;
  /** Couleur du libellé. */
  text?: string;
}

/** Le texte brut d'un texte enrichi. */
export const richPlainText = (lines: readonly RichLine[]): string => lines.map((line) => line.r.map((run) => run.t).join('')).join('\n');

const RUN_FORMATS = ['b', 'i', 'u', 's', 'c', 'z', 'f'] as const;

/** Mise en forme commune aux morceaux écrits d'une ligne (gras, couleur, taille…), sans le texte ni le lien. */
export function richLineFormat(line: RichLine): Omit<RichRun, 't' | 'href'> {
  const written = line.r.filter((run) => run.t.trim());
  const runs = written.length ? written : line.r;
  const format: Record<string, unknown> = {};
  for (const key of RUN_FORMATS) {
    const first = runs[0]?.[key];
    if (first !== undefined && runs.every((run) => run[key] === first)) format[key] = first;
  }
  return format as Omit<RichRun, 't' | 'href'>;
}

/**
 * Texte enrichi d'un texte réécrit sur le tableau, pour qu'il garde sa mise en forme : une ligne inchangée garde ses
 * morceaux tels quels ; une ligne réécrite prend la mise en forme commune de la ligne d'avant à la même place (la
 * dernière pour une ligne ajoutée) et son alignement. `undefined` : plus aucune mise en forme à garder.
 */
export function richForText(rich: readonly RichLine[], text: string): RichLine[] | undefined {
  if (!rich.length) return undefined;
  const written = (line: RichLine) => line.r.some((run) => run.t.trim());
  const lines = text.split('\n').map((t, index): RichLine => {
    const at = Math.min(index, rich.length - 1);
    const before = rich[at]!;
    if (index < rich.length && before.r.map((run) => run.t).join('') === t) return before;
    // Une ligne vide d'avant n'a pas de mise en forme : on prend celle de la dernière ligne écrite au-dessus.
    const source = written(before) ? before : (rich.slice(0, at).reverse().find(written) ?? rich.find(written) ?? before);
    return { ...(before.a ? { a: before.a } : {}), r: t ? [{ t, ...richLineFormat(source) }] : [] };
  });
  const formatted = lines.some((line) => line.a || line.r.some((run) => Object.keys(run).length > 1));
  return formatted ? lines : undefined;
}

/** Polices proposées pour le texte d'un élément (barre de mise en forme) ; absente : celle de l'interface. */
export const TEXT_FONTS = ['sans', 'serif', 'mono', 'hand'] as const;
export type TextFont = (typeof TEXT_FONTS)[number];
/** Familles CSS des polices proposées, les mêmes sur le tableau, à l'export et dans les aperçus. */
export const TEXT_FONT_FAMILIES: Record<TextFont, string> = {
  sans: 'Helvetica, Arial, sans-serif',
  serif: "Georgia, 'Times New Roman', serif",
  mono: "'JetBrains Mono', Consolas, 'Courier New', monospace",
  hand: "'Comic Sans MS', 'Segoe Print', 'Bradley Hand', 'Chalkboard SE', cursive",
};
/** Tailles de texte proposées (px) ; on peut en écrire une autre entre les bornes. */
export const FORMAT_SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80, 96] as const;
export const FORMAT_SIZE_LIMITS = { min: 6, max: 200 } as const;

/**
 * Mise en forme du texte d'un élément (forme, texte, post-it, nœud de carte mentale), choisie dans la barre « A » :
 * gras, italique, souligné, barré, couleur (une couleur de la palette, qui suit le thème, ou `#rrggbb`), taille en px (à
 * la place de S, M, L, XL), police et alignement. Elle s'applique à tout le texte de l'élément.
 */
export interface TextFormat {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  color?: string;
  size?: number;
  font?: TextFont;
  align?: 'left' | 'center' | 'right';
}
export type TextFormatKey = keyof TextFormat;
/** Changement de mise en forme : une valeur la pose, `null` la retire. */
export type TextFormatChange = { [K in TextFormatKey]?: TextFormat[K] | null };

interface Placed {
  id: string;
  /** Ordre d'empilement : le plus grand est devant. */
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
  locked?: boolean;
  tpl?: TemplateLink;
  /** Groupe : les éléments qui portent le même identifiant se sélectionnent et se déplacent ensemble. */
  group?: string;
  /** Apparence exacte (diagramme importé) ; absente : celle de la palette et du thème. */
  look?: ElementLook;
  /** Mise en forme du texte, prioritaire sur la taille, l'alignement et l'apparence exacte. */
  format?: TextFormat;
}

export interface ShapeElement extends Placed {
  type: 'shape';
  shape: ShapeKind;
  text: string;
  color: BoardColor;
  fill: FillStyle;
  size: TextSize;
}

export interface TextElement extends Placed {
  type: 'text';
  text: string;
  color: BoardColor;
  size: TextSize;
  align: 'left' | 'center' | 'right';
}

export interface StickyElement extends Placed {
  type: 'sticky';
  text: string;
  color: BoardColor;
  /** Personnes qui ont voté pour ce post-it. */
  votes: number[];
}

/** Section : un cadre titré qui regroupe des éléments (ils bougent avec lui). */
export interface FrameElement extends Placed {
  type: 'frame';
  title: string;
  color: BoardColor;
}

/** Nœud de carte mentale : `parent` null pour la racine ; la position des enfants est calculée. */
export interface MindElement extends Placed {
  type: 'mind';
  text: string;
  color: BoardColor;
  parent: string | null;
  /** Côté où partent les enfants d'une racine. */
  direction: 'right' | 'left';
}

/** Trait à main levée : `points` relatifs à (x, y), à plat [x0, y0, x1, y1…]. */
export interface PathElement extends Placed {
  type: 'path';
  points: number[];
  color: BoardColor;
  width: number;
  highlighter: boolean;
}

export type FastRefKind = 'ticket' | 'note' | 'folder' | 'space' | 'board';

/** Objet de FastBoard affiché sur le tableau : ticket, note, dossier ou espace de documentation, autre tableau. */
export interface FastElement extends Placed {
  type: 'fast';
  ref: { kind: FastRefKind; id: number };
  /** Titre mémorisé, montré tant que l'objet n'est pas chargé (ou s'il n'est plus accessible). */
  label: string;
}

/** Icône : `lucide:camera` (bibliothèque intégrée) ou `custom:12` (ajoutée par un administrateur). */
export interface IconElement extends Placed {
  type: 'icon';
  icon: string;
  /** `default` : couleur du texte (icône intégrée) ou couleurs d'origine (icône ajoutée). */
  color: BoardColor;
  /** Épaisseur du trait des icônes intégrées. */
  stroke: number;
  /** Remplissage d'une icône intégrée : teinté (la couleur, en transparence) ou plein ; absent : au trait seulement. */
  fill?: IconFill;
}

export const ICON_FILLS = ['tint', 'solid'] as const;
export type IconFill = (typeof ICON_FILLS)[number];

/** Image ou SVG envoyé dans l'espace : `asset` est la clé du fichier. */
export interface ImageElement extends Placed {
  type: 'image';
  asset: string;
  name: string;
}

/** Composants de maquette (wireframe), façon Whimsical. */
export const MOCKUP_KINDS = [
  'browser',
  'mobile',
  'navbar',
  'tabs',
  'breadcrumb',
  'heading',
  'paragraph',
  'link',
  'button',
  'input',
  'search',
  'select',
  'checkbox',
  'radio',
  'toggle',
  'slider',
  'progress',
  'rating',
  'badge',
  'alert',
  'avatar',
  'image',
  'video',
  'list',
  'card',
  'modal',
  'pagination',
  'divider',
] as const;
export type MockupKind = (typeof MOCKUP_KINDS)[number];
/** Style d'un bouton ou d'une pastille : plein, teinté, contour, sans fond. */
export const MOCKUP_VARIANTS = ['primary', 'secondary', 'outline', 'ghost'] as const;
export type MockupVariant = (typeof MOCKUP_VARIANTS)[number];

/**
 * Élément de maquette. `text` porte son contenu, une ligne par entrée pour les listes (onglets, menu, fil d'Ariane…) ;
 * `value` sa valeur (pourcentage d'un curseur, onglet ou page choisis, nombre d'étoiles) ; `checked` l'état coché.
 */
export interface MockupElement extends Placed {
  type: 'mockup';
  kind: MockupKind;
  text: string;
  color: BoardColor;
  variant: MockupVariant;
  checked: boolean;
  value: number;
  size: TextSize;
}

export interface TableElement extends Placed {
  type: 'table';
  /** `rows[0]` : l'en-tête. */
  rows: string[][];
  color: BoardColor;
}

export const CHART_KINDS = ['bar', 'line', 'pie', 'doughnut', 'radar'] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

/** Graphique (Chart.js) : ses données viennent d'un tableau du tableau blanc (`source`) ou de `rows`. */
export interface ChartElement extends Placed {
  type: 'chart';
  chart: ChartKind;
  title: string;
  source: string | null;
  /** Première colonne : étiquettes ; colonnes suivantes : séries (en-tête = nom de la série). */
  rows: string[][];
}

/** Extrémité d'un lien : accrochée à un élément (et un côté, `null` : le plus proche), sinon un point libre. */
export interface ConnectorEnd {
  id: string | null;
  side: Side | null;
  x: number;
  y: number;
  /** Position de l'accroche le long du côté choisi, de 0 (haut ou gauche) à 1 ; absente : le milieu. */
  t?: number;
}

export const CONNECTOR_ROUTES = ['straight', 'elbow', 'curve'] as const;
export type ConnectorRoute = (typeof CONNECTOR_ROUTES)[number];
/** Épaisseur d'un lien et de ses pointes ; `block` : grosse flèche pleine et cerclée, façon Google Drawings. */
export const CONNECTOR_WEIGHTS = ['s', 'm', 'l', 'xl', 'block'] as const;
export type ConnectorWeight = (typeof CONNECTOR_WEIGHTS)[number];
/** Dessin d'un lien là où il croise un lien placé dessous : arc, coupure ou pointe (comme dans draw.io). */
export const CONNECTOR_JUMPS = ['arc', 'gap', 'sharp'] as const;
export type ConnectorJump = (typeof CONNECTOR_JUMPS)[number];
/** Animations d'un lien : tirets qui défilent, points qui circulent, pulsation, comète. */
export const CONNECTOR_ANIMATIONS = ['flow', 'dots', 'pulse', 'comet'] as const;
export type ConnectorAnimation = (typeof CONNECTOR_ANIMATIONS)[number];
export const ANIMATION_SPEEDS = ['slow', 'normal', 'fast'] as const;
export type AnimationSpeed = (typeof ANIMATION_SPEEDS)[number];
/** Nombre maximal de points de passage d'un lien. */
export const WAYPOINTS_MAX = 64;

export interface ConnectorElement {
  id: string;
  type: 'connector';
  z: number;
  from: ConnectorEnd;
  to: ConnectorEnd;
  label: string;
  route: ConnectorRoute;
  dashed: boolean;
  arrowStart: boolean;
  arrowEnd: boolean;
  color: BoardColor;
  /** Absente : `m`, l'épaisseur habituelle. */
  weight?: ConnectorWeight;
  /** Points de passage, dans l'ordre, en coordonnées du tableau. */
  waypoints?: Array<{ x: number; y: number }>;
  /** Saut aux croisements avec les liens placés dessous ; absent : aucun. */
  jump?: ConnectorJump;
  /** Animation ; absente : aucune. */
  animation?: ConnectorAnimation;
  /** L'animation va de l'arrivée vers le départ. */
  animationReverse?: boolean;
  /** Couleur de l'animation ; absente : celle du lien. */
  animationColor?: BoardColor;
  animationSpeed?: AnimationSpeed;
  locked?: boolean;
  tpl?: TemplateLink;
  group?: string;
  look?: ConnectorLook;
}

export type PlacedElement = ShapeElement | TextElement | StickyElement | FrameElement | MindElement | PathElement | FastElement | TableElement | ChartElement | IconElement | ImageElement | MockupElement;
export type BoardElement = PlacedElement | ConnectorElement;
export type BoardElementType = BoardElement['type'];

export const isPlaced = (element: BoardElement): element is PlacedElement => element.type !== 'connector';

/** Longueur maximale de l'identifiant d'un groupe. */
export const GROUP_ID_MAX = 40;

/**
 * Groupe d'un élément, façon Whimsical : un clic prend tout le groupe. Les nœuds de carte mentale n'en ont jamais (leur
 * carte les range et les déplace).
 */
export const elementGroup = (element: BoardElement): string | null => (element.type !== 'mind' && element.group ? element.group : null);

/** L'élément rangé dans le groupe `group`, ou sorti de tout groupe (`null`). */
export function withGroup<T extends BoardElement>(element: T, group: string | null): T {
  const { group: _group, ...rest } = element;
  return (group && element.type !== 'mind' ? { ...rest, group } : rest) as T;
}

/**
 * Apparence exacte après une modification faite depuis le tableau : ce qu'on vient de choisir l'emporte. La couleur
 * retire les couleurs exactes, le remplissage le fond et le contour, la taille du texte ses tailles, un nouveau texte sa
 * mise en forme, l'alignement celui des lignes, une autre forme sa bulle et ses coins, l'épaisseur et les pointillés d'un
 * lien les siens. `undefined` : plus rien d'exact (l'élément reprend la palette).
 */
export function lookAfterPatch(look: (ElementLook & ConnectorLook) | undefined, patch: Readonly<Record<string, unknown>>): (ElementLook & ConnectorLook) | undefined {
  if (!look || 'look' in patch) return look;
  const keys = new Set(Object.keys(patch));
  const next: ElementLook & ConnectorLook = { ...look };
  const runs = (change: (run: RichRun) => RichRun) => {
    if (next.rich) next.rich = next.rich.map((line) => ({ ...line, r: line.r.map(change) }));
  };
  if (keys.has('color')) {
    delete next.fill;
    delete next.stroke;
    delete next.text;
    runs(({ c: _c, ...run }) => run);
  }
  if (keys.has('fill')) {
    delete next.fill;
    delete next.stroke;
  }
  if (keys.has('size')) {
    delete next.fontSize;
    runs(({ z: _z, ...run }) => run);
  }
  if (keys.has('text') || keys.has('label') || keys.has('title')) delete next.rich;
  if (keys.has('align')) {
    delete next.align;
    if (next.rich) next.rich = next.rich.map(({ a: _a, ...line }) => line);
  }
  if (keys.has('shape')) {
    delete next.callout;
    delete next.radius;
  }
  if (keys.has('weight')) delete next.width;
  if (keys.has('dashed')) delete next.dash;
  return Object.keys(next).length ? next : undefined;
}

// --- Mise en forme du texte (barre « A ») ------------------------------------------------------------------------------

/** Éléments dont le texte se met en forme depuis la barre « A » et ses raccourcis. */
export const FORMATTABLE_TYPES = ['shape', 'text', 'sticky', 'mind'] as const;
export type FormattableElement = ShapeElement | TextElement | StickyElement | MindElement;
export const isFormattable = (element: BoardElement): element is FormattableElement => (FORMATTABLE_TYPES as readonly string[]).includes(element.type);

/** Taille du texte d'un élément sans mise en forme (px). */
export function baseTextPx(element: FormattableElement): number {
  if (element.type === 'shape' || element.type === 'text') return TEXT_SIZE_PX[element.size];
  if (element.type === 'sticky') return 15;
  return element.parent ? 14 : 17;
}

/** Mise en forme telle qu'elle s'affiche : celle choisie, sinon celle de l'apparence exacte (et de tous ses morceaux). */
export interface EffectiveFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  /** Couleur de la palette ou `#rrggbb` ; `null` : celle de l'élément. */
  color: string | null;
  size: number;
  font: TextFont | null;
  align: 'left' | 'center' | 'right';
}

export function effectiveFormat(element: FormattableElement): EffectiveFormat {
  const format = element.format ?? {};
  const look = element.look;
  const runs = look?.rich?.flatMap((line) => line.r).filter((run) => run.t.trim()) ?? [];
  const every = (key: 'b' | 'i' | 'u' | 's') => runs.length > 0 && runs.every((run) => run[key]);
  const common = <K extends 'c' | 'z'>(key: K): RichRun[K] | undefined => (runs.length && runs.every((run) => run[key] === runs[0]![key]) ? runs[0]![key] : undefined);
  const lookColor = look?.text && /^#[0-9a-f]{6}$/i.test(look.text) ? look.text : undefined;
  return {
    bold: Boolean(format.bold || look?.bold || every('b')),
    italic: Boolean(format.italic || look?.italic || every('i')),
    underline: Boolean(format.underline || look?.underline || every('u')),
    strike: Boolean(format.strike || every('s')),
    color: format.color ?? common('c') ?? lookColor ?? null,
    size: format.size ?? common('z') ?? look?.fontSize ?? baseTextPx(element),
    font: format.font ?? null,
    align: element.type === 'text' ? (look?.align ?? element.align) : (format.align ?? look?.align ?? (element.type === 'sticky' ? 'left' : 'center')),
  };
}

/** Réglages de l'apparence exacte (et de ses morceaux) qu'un réglage de mise en forme remplace. */
const LOOK_FIELDS: Record<TextFormatKey, { look?: keyof ElementLook; run?: keyof RichRun }> = {
  bold: { look: 'bold', run: 'b' },
  italic: { look: 'italic', run: 'i' },
  underline: { look: 'underline', run: 'u' },
  strike: { run: 's' },
  color: { look: 'text', run: 'c' },
  size: { look: 'fontSize', run: 'z' },
  font: { look: 'font', run: 'f' },
  align: { look: 'align' },
};

/**
 * Correctif d'un élément pour un changement de mise en forme : `format` à jour (l'alignement d'un élément texte reste
 * son `align`), et, pour un diagramme importé, son apparence exacte sans les réglages remplacés (de l'élément et de
 * chaque morceau de son texte), pour que le choix se voie et qu'un retrait ramène au réglage par défaut.
 */
export function formatPatch(element: FormattableElement, change: TextFormatChange): Record<string, unknown> {
  const keys = (Object.keys(change) as TextFormatKey[]).filter((key) => change[key] !== undefined);
  const patch: Record<string, unknown> = {};
  const format: Record<string, unknown> = { ...element.format };
  for (const key of keys) {
    const value = change[key];
    if (key === 'align' && element.type === 'text') {
      patch.align = value ?? 'left';
      delete format.align;
    } else if (value === null) delete format[key];
    else format[key] = value;
  }
  patch.format = Object.keys(format).length ? format : undefined;
  if (element.look) {
    const look: Record<string, unknown> = { ...element.look };
    let rich = element.look.rich;
    for (const key of keys) {
      const { look: field, run } = LOOK_FIELDS[key];
      if (field) delete look[field];
      if (run && rich) rich = rich.map((line) => ({ ...line, r: line.r.map((piece) => Object.fromEntries(Object.entries(piece).filter(([name]) => name !== run)) as unknown as RichRun) }));
      if (key === 'align' && rich) rich = rich.map(({ a: _a, ...line }) => line);
    }
    if (rich) look.rich = rich;
    patch.look = Object.keys(look).length ? look : undefined;
  }
  return patch;
}

/** Bascule d'un réglage pour plusieurs éléments : il se retire s'ils l'ont tous, sinon il se pose partout. */
export function toggleFormat(elements: readonly FormattableElement[], key: 'bold' | 'italic' | 'underline' | 'strike'): TextFormatChange {
  return { [key]: elements.length && elements.every((element) => effectiveFormat(element)[key]) ? null : true };
}

/** Retire la mise en forme des caractères (gras, couleur, taille, police…), sans toucher à l'alignement. */
export const CLEAR_FORMAT: TextFormatChange = { bold: null, italic: null, underline: null, strike: null, color: null, size: null, font: null };

/** Taille suivante, plus grande ou plus petite, parmi celles proposées. */
export function stepFormatSize(size: number, up: boolean): number {
  const next = up ? FORMAT_SIZES.find((preset) => preset > size) : [...FORMAT_SIZES].reverse().find((preset) => preset < size);
  return next ?? (up ? Math.min(FORMAT_SIZE_LIMITS.max, Math.round(size * 1.25)) : Math.max(FORMAT_SIZE_LIMITS.min, Math.round(size * 0.8)));
}

/**
 * Mise en forme après une modification qui ne la donne pas (`format` absent du correctif) : une taille S à XL ou un
 * alignement choisis dans la barre principale remplacent les siens.
 */
export function formatAfterPatch(format: TextFormat | undefined, patch: Readonly<Record<string, unknown>>): TextFormat | undefined {
  if (!format || !('size' in patch || 'align' in patch)) return format;
  const next = { ...format };
  if ('size' in patch) delete next.size;
  if ('align' in patch) delete next.align;
  return Object.keys(next).length ? next : undefined;
}

/** Un lien déplacé de (dx, dy) : ses extrémités libres et ses points de passage (les accroches suivent leurs formes). */
export function shiftConnector(connector: ConnectorElement, dx: number, dy: number): Pick<ConnectorElement, 'from' | 'to' | 'waypoints'> {
  return {
    from: { ...connector.from, x: connector.from.x + dx, y: connector.from.y + dy },
    to: { ...connector.to, x: connector.to.x + dx, y: connector.to.y + dy },
    waypoints: connector.waypoints?.map((point) => ({ x: point.x + dx, y: point.y + dy })),
  };
}

/** Éléments qui portent un texte qu'on peut lier par un lien (export Mermaid, recherche). */
export function elementText(element: BoardElement): string {
  switch (element.type) {
    case 'shape':
    case 'text':
    case 'sticky':
    case 'mind':
    case 'mockup':
      return element.text;
    case 'frame':
      return element.title;
    case 'connector':
      return element.label;
    case 'fast':
      return element.label;
    case 'table':
      return element.rows.map((row) => row.join(' ')).join('\n');
    case 'chart':
      return element.title;
    case 'image':
      return element.name;
    case 'path':
    case 'icon':
      return '';
  }
}

/** Texte cherchable d'un tableau. */
export function boardSearchText(elements: readonly BoardElement[]): string {
  return elements
    .map(elementText)
    .filter(Boolean)
    .join('\n');
}

/** Nom affiché d'un tableau d'après son chemin. */
export function boardTitle(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

// ---------------------------------------------------------------------------------------------------------------------
// Icônes et fichiers des tableaux
// ---------------------------------------------------------------------------------------------------------------------

/** Format de l'image d'une version étiquetée : SVG (net à tout zoom, par défaut) ou WebP (une image matricielle). */
export const BOARD_VERSION_IMAGE_FORMATS = ['svg', 'webp'] as const;
export type BoardVersionImageFormat = (typeof BOARD_VERSION_IMAGE_FORMATS)[number];

/**
 * Image d'une version étiquetée : le tableau dessiné au moment de l'étiquette, autonome (styles, images et polices
 * intégrés), gardé à côté de son état au cas où une version future de FastBoard ne le dessinerait plus de la même façon.
 */
export const BOARD_VERSION_IMAGE = {
  /** Sa référence parmi les fichiers figés de la version. */
  ref: 'render',
  /** Taille maximale de l'image envoyée. */
  bytes: 64 * 1024 * 1024,
  /** WebP : pixels par point du tableau (réduit pour un très grand tableau, que le navigateur ne saurait pas dessiner). */
  scale: 2,
  /** WebP : qualité de la compression. */
  quality: 0.92,
  mimes: { svg: 'image/svg+xml', webp: 'image/webp' } satisfies Record<BoardVersionImageFormat, string>,
} as const;

export const BOARD_ASSET_LIMITS = {
  /** Taille d'une image ou d'un SVG envoyé dans un espace. */
  bytes: 10 * 1024 * 1024,
  perSpace: 500,
  nameMax: 200,
} as const;

export const BOARD_ICON_LIMITS = {
  /** Taille du SVG d'une icône ajoutée par un administrateur. */
  svgBytes: 200 * 1024,
  nameMax: 80,
  count: 2000,
} as const;

/** Épaisseurs de trait proposées pour les icônes intégrées. */
export const ICON_STROKES = [1, 1.5, 2, 2.5, 3] as const;

/** Image ou SVG d'un espace, réutilisable dans tous ses tableaux. */
export interface BoardAssetDTO {
  id: number;
  spaceId: number;
  /** Clé (aléatoire) du fichier : `/api/board-assets/{key}`. */
  key: string;
  name: string;
  mime: string;
  size: number;
  createdBy: number | null;
  createdAt: string;
}

/** Icône ajoutée par un administrateur, proposée dans tous les tableaux. */
export interface BoardIconDTO {
  id: number;
  name: string;
  createdAt: string;
}

/** Adresse d'une image d'espace. */
export const boardAssetUrl = (key: string): string => `/api/board-assets/${key}`;
/** Adresse du SVG d'une icône ajoutée. */
export const boardIconUrl = (id: number): string => `/api/board-icons/${id}`;

/** Identifiant court et aléatoire d'un nouvel élément. */
export function newElementId(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 12);
}
