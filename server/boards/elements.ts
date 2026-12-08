import * as Y from 'yjs';
import {
  BOARD_COLORS,
  BOARD_LIMITS,
  CHART_KINDS,
  CONNECTOR_ANIMATIONS,
  CONNECTOR_JUMPS,
  CONNECTOR_ROUTES,
  CONNECTOR_WEIGHTS,
  FILL_STYLES,
  GROUP_ID_MAX,
  MOCKUP_KINDS,
  MOCKUP_VARIANTS,
  SHAPE_KINDS,
  TEXT_FONTS,
  TEXT_SIZES,
  FORMAT_SIZE_LIMITS,
  WAYPOINTS_MAX,
  withGroup,
  type BoardColor,
  type BoardElement,
  type ConnectorAnimation,
  type ConnectorEnd,
  type ConnectorLook,
  type ElementLook,
  type RichLine,
  type RichRun,
  type ConnectorJump,
  type ConnectorWeight,
  type FastRefKind,
  type Side,
  type TemplateLink,
  type TextFont,
  type TextFormat,
} from '../../shared/boards.ts';

/**
 * Éléments d'un tableau tels que le serveur les accepte : tout ce qui arrive (API, document Yjs écrit par un
 * navigateur) est relu ici, borné et nettoyé. Un élément illisible est écarté plutôt que de bloquer le tableau.
 */

type Raw = Record<string, unknown>;

const COORD = 1_000_000;
const num = (value: unknown, fallback: number, min = -COORD, max = COORD): number => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, Math.round(number * 100) / 100));
};
const text = (value: unknown, max: number = BOARD_LIMITS.textMax): string => (typeof value === 'string' ? value.slice(0, max) : '');
const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const color = (value: unknown): BoardColor => pick(value, BOARD_COLORS, 'default');
const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];
const FAST_KINDS: readonly FastRefKind[] = ['ticket', 'note', 'folder', 'space', 'board'];

function grid(value: unknown): string[][] {
  if (!Array.isArray(value)) return [['']];
  const rows = value.slice(0, 200).map((row) => (Array.isArray(row) ? row.slice(0, 50).map((cell) => text(cell, 500)) : ['']));
  const width = Math.max(1, ...rows.map((row) => row.length));
  if (rows.length * width > BOARD_LIMITS.tableCells) return [['']];
  return rows.length ? rows.map((row) => [...row, ...Array<string>(width - row.length).fill('')]) : [['']];
}

function end(value: unknown): ConnectorEnd {
  const raw = (value && typeof value === 'object' ? value : {}) as Raw;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 40) : null,
    side: SIDES.includes(raw.side as Side) ? (raw.side as Side) : null,
    x: num(raw.x, 0),
    y: num(raw.y, 0),
    ...(typeof raw.t === 'number' && Number.isFinite(raw.t) && raw.t !== 0.5 ? { t: num(raw.t, 0.5, 0, 1) } : {}),
  };
}

/** Points de passage d'un lien (absents s'il n'y en a pas). */
function waypoints(value: unknown): { waypoints?: Array<{ x: number; y: number }> } {
  if (!Array.isArray(value)) return {};
  const points = value
    .filter((point): point is Raw => Boolean(point) && typeof point === 'object')
    .slice(0, WAYPOINTS_MAX)
    .map((point) => ({ x: num(point.x, 0), y: num(point.y, 0) }));
  return points.length ? { waypoints: points } : {};
}

const shortId = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 40) : '');

/** Lien d'une copie avec son modèle ; absent s'il est incomplet. */
function templateLink(value: unknown): { tpl: TemplateLink } | Record<string, never> {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Raw;
  const link = { id: raw.id, inst: shortId(raw.inst), key: shortId(raw.key), v: shortId(raw.v) };
  return Number.isInteger(link.id) && (link.id as number) > 0 && link.inst && link.key ? { tpl: link as TemplateLink } : {};
}

/** Groupe de l'élément ; absent s'il n'est pas lisible. */
function groupId(value: unknown): { group: string } | Record<string, never> {
  const group = typeof value === 'string' ? value.trim().slice(0, GROUP_ID_MAX) : '';
  return group ? { group } : {};
}

// --- Apparence exacte (diagrammes importés) ------------------------------------------------------------------------

const HEX = /^#[0-9a-f]{6}$/i;
/** Couleur exacte : `#rrggbb`, `default` (celle du thème), ou `none` (aucune) là où c'est permis. */
const hex = (value: unknown, allowNone = true): string | undefined => (typeof value === 'string' && (HEX.test(value) || value === 'default' || (allowNone && value === 'none')) ? value.toLowerCase() : undefined);
const ALIGNS = ['left', 'center', 'right'] as const;
/** Police : lettres, chiffres, espaces, virgules et tirets seulement (aucune autre syntaxe CSS). */
const font = (value: unknown): string | undefined => (typeof value === 'string' && /^[\w ,.-]{1,80}$/.test(value) ? value : undefined);
/** Pointillés : des nombres séparés par des espaces. */
const dash = (value: unknown): string | undefined => (typeof value === 'string' && /^\d+(?:\.\d+)?(?: \d+(?:\.\d+)?){1,7}$/.test(value) ? value : undefined);
const safeLink = (value: unknown): string | undefined => (typeof value === 'string' && /^(https?:|mailto:)/i.test(value) && value.length <= 2000 ? value : undefined);
const optional = <T>(key: string, value: T | undefined | false): Record<string, T> => (value === undefined || value === false ? {} : { [key]: value });

/** Texte enrichi : 400 lignes, 200 morceaux par ligne au plus, dans la limite de longueur d'un texte. */
function richLines(value: unknown): RichLine[] | undefined {
  if (!Array.isArray(value)) return undefined;
  let budget = BOARD_LIMITS.textMax;
  const lines: RichLine[] = [];
  for (const rawLine of value.slice(0, 400)) {
    if (!rawLine || typeof rawLine !== 'object') continue;
    const line = rawLine as Raw;
    const runs: RichRun[] = [];
    for (const rawRun of Array.isArray(line.r) ? line.r.slice(0, 200) : []) {
      if (!rawRun || typeof rawRun !== 'object' || budget <= 0) continue;
      const run = rawRun as Raw;
      const t = text(run.t, budget);
      if (!t) continue;
      budget -= t.length;
      runs.push({
        t,
        ...optional('b', run.b === true ? (true as const) : undefined),
        ...optional('i', run.i === true ? (true as const) : undefined),
        ...optional('u', run.u === true ? (true as const) : undefined),
        ...optional('s', run.s === true ? (true as const) : undefined),
        ...optional('c', typeof run.c === 'string' && HEX.test(run.c) ? run.c.toLowerCase() : undefined),
        ...optional('z', typeof run.z === 'number' && Number.isFinite(run.z) ? num(run.z, 12, 1, 200) : undefined),
        ...optional('f', font(run.f)),
        ...optional('href', safeLink(run.href)),
      });
    }
    lines.push({ ...(ALIGNS.includes(line.a as (typeof ALIGNS)[number]) ? { a: line.a as RichLine['a'] } : {}), r: runs });
  }
  return lines.length ? lines : undefined;
}

/** Apparence exacte d'un élément posé ; absente si rien n'est lisible. */
function elementLook(value: unknown): { look: ElementLook } | Record<string, never> {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Raw;
  const numberIn = (key: string, min: number, max: number) => (typeof raw[key] === 'number' && Number.isFinite(raw[key]) ? num(raw[key], 0, min, max) : undefined);
  const pad = Array.isArray(raw.pad) && raw.pad.length === 4 && raw.pad.every((side) => typeof side === 'number' && Number.isFinite(side)) ? (raw.pad.map((side) => num(side, 0, -500, 500)) as [number, number, number, number]) : undefined;
  const callout = Array.isArray(raw.callout) && raw.callout.length === 4 && raw.callout.every((part) => typeof part === 'number' && Number.isFinite(part)) ? ([num(raw.callout[0], 30, 0, 20_000), num(raw.callout[1], 0.5, 0, 1), num(raw.callout[2], 0.5, 0, 1), num(raw.callout[3], 20, 0, 20_000)] as [number, number, number, number]) : undefined;
  const look: ElementLook = {
    ...optional('fill', hex(raw.fill)),
    ...optional('stroke', hex(raw.stroke)),
    ...optional('text', hex(raw.text, false)),
    ...optional('width', numberIn('width', 0, 50)),
    ...optional('dash', dash(raw.dash)),
    ...optional('rotate', numberIn('rotate', -360, 360)),
    ...optional('flipH', raw.flipH === true ? (true as const) : undefined),
    ...optional('flipV', raw.flipV === true ? (true as const) : undefined),
    ...optional('opacity', numberIn('opacity', 0, 1)),
    ...optional('radius', numberIn('radius', 0, 10_000)),
    ...optional('callout', callout),
    ...optional('fontSize', numberIn('fontSize', 1, 200)),
    ...optional('font', font(raw.font)),
    ...optional('bold', raw.bold === true ? (true as const) : undefined),
    ...optional('italic', raw.italic === true ? (true as const) : undefined),
    ...optional('underline', raw.underline === true ? (true as const) : undefined),
    ...optional('align', ALIGNS.includes(raw.align as (typeof ALIGNS)[number]) ? (raw.align as ElementLook['align']) : undefined),
    ...optional('valign', raw.valign === 'top' || raw.valign === 'middle' || raw.valign === 'bottom' ? raw.valign : undefined),
    ...optional('pad', pad),
    ...optional('nowrap', raw.nowrap === true ? (true as const) : undefined),
    ...optional('rich', richLines(raw.rich)),
    ...optional('stretch', raw.stretch === true ? (true as const) : undefined),
  };
  return Object.keys(look).length ? { look } : {};
}

/** Mise en forme du texte (barre « A ») ; absente si rien n'est lisible. */
function textFormat(value: unknown): { format: TextFormat } | Record<string, never> {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Raw;
  const ink = typeof raw.color === 'string' && (HEX.test(raw.color) || BOARD_COLORS.includes(raw.color as BoardColor)) ? raw.color.toLowerCase() : undefined;
  const format: TextFormat = {
    ...optional('bold', raw.bold === true ? (true as const) : undefined),
    ...optional('italic', raw.italic === true ? (true as const) : undefined),
    ...optional('underline', raw.underline === true ? (true as const) : undefined),
    ...optional('strike', raw.strike === true ? (true as const) : undefined),
    ...optional('color', ink),
    ...optional('size', typeof raw.size === 'number' && Number.isFinite(raw.size) ? Math.round(num(raw.size, 15, FORMAT_SIZE_LIMITS.min, FORMAT_SIZE_LIMITS.max)) : undefined),
    ...optional('font', TEXT_FONTS.includes(raw.font as TextFont) ? (raw.font as TextFont) : undefined),
    ...optional('align', ALIGNS.includes(raw.align as (typeof ALIGNS)[number]) ? (raw.align as TextFormat['align']) : undefined),
  };
  return Object.keys(format).length ? { format } : {};
}

/** Apparence exacte d'un lien ; absente si rien n'est lisible. */
function connectorLook(value: unknown): { look: ConnectorLook } | Record<string, never> {
  if (!value || typeof value !== 'object') return {};
  const raw = value as Raw;
  const look: ConnectorLook = {
    ...optional('stroke', hex(raw.stroke)),
    ...optional('width', typeof raw.width === 'number' && Number.isFinite(raw.width) ? num(raw.width, 1, 0, 50) : undefined),
    ...optional('dash', dash(raw.dash)),
    ...optional('text', hex(raw.text, false)),
  };
  return Object.keys(look).length ? { look } : {};
}

/** `lucide:nom` ou `custom:12`. */
const ICON_ID = /^(lucide:[a-z0-9-]{1,80}|custom:\d{1,9})$/;
/** Clé d'une image d'espace. */
const ASSET_KEY = /^[A-Za-z0-9_-]{16,64}$/;

/** Élément nettoyé, ou `null` s'il n'est pas reconnu. */
export function sanitizeElement(value: unknown): BoardElement | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Raw;
  const id = typeof raw.id === 'string' ? raw.id.slice(0, 40) : '';
  if (!id) return null;
  const z = num(raw.z, 0, -1e9, 1e9);
  const flags = { ...(raw.locked === true ? { locked: true } : {}), ...templateLink(raw.tpl), ...groupId(raw.group) };
  if (raw.type === 'connector') {
    return {
      id,
      type: 'connector',
      z,
      from: end(raw.from),
      to: end(raw.to),
      label: text(raw.label, 500),
      route: pick(raw.route, CONNECTOR_ROUTES, 'elbow'),
      dashed: raw.dashed === true,
      arrowStart: raw.arrowStart === true,
      arrowEnd: raw.arrowEnd !== false,
      color: color(raw.color),
      ...(raw.weight !== 'm' && CONNECTOR_WEIGHTS.includes(raw.weight as ConnectorWeight) ? { weight: raw.weight as ConnectorWeight } : {}),
      ...waypoints(raw.waypoints),
      ...(CONNECTOR_JUMPS.includes(raw.jump as ConnectorJump) ? { jump: raw.jump as ConnectorJump } : {}),
      ...(CONNECTOR_ANIMATIONS.includes(raw.animation as ConnectorAnimation)
        ? {
            animation: raw.animation as ConnectorAnimation,
            ...(raw.animationReverse === true ? { animationReverse: true } : {}),
            ...(BOARD_COLORS.includes(raw.animationColor as BoardColor) ? { animationColor: raw.animationColor as BoardColor } : {}),
            ...(raw.animationSpeed === 'slow' || raw.animationSpeed === 'fast' ? { animationSpeed: raw.animationSpeed } : {}),
          }
        : {}),
      ...flags,
      ...connectorLook(raw.look),
    };
  }
  const box = { id, z, x: num(raw.x, 0), y: num(raw.y, 0), w: num(raw.w, 160, 4, 20_000), h: num(raw.h, 80, 4, 20_000), ...flags, ...elementLook(raw.look) };
  // Seuls les éléments à texte se mettent en forme.
  const formatted = { ...box, ...textFormat(raw.format) };
  switch (raw.type) {
    case 'shape':
      return { ...formatted, type: 'shape', shape: pick(raw.shape, SHAPE_KINDS, 'rect'), text: text(raw.text), color: color(raw.color), fill: pick(raw.fill, FILL_STYLES, 'solid'), size: pick(raw.size, TEXT_SIZES, 'm') };
    case 'text':
      return { ...formatted, type: 'text', text: text(raw.text), color: color(raw.color), size: pick(raw.size, TEXT_SIZES, 'm'), align: pick(raw.align, ['left', 'center', 'right'] as const, 'left') };
    case 'sticky':
      return { ...formatted, type: 'sticky', text: text(raw.text), color: pick(raw.color, BOARD_COLORS, 'yellow'), votes: Array.isArray(raw.votes) ? [...new Set(raw.votes.filter((vote): vote is number => Number.isInteger(vote)))].slice(0, 500) : [] };
    case 'frame':
      return { ...box, type: 'frame', title: text(raw.title, 200), color: color(raw.color) };
    case 'mind':
      // Un nœud de carte mentale ne se groupe pas : sa carte le range.
      return withGroup({ ...formatted, type: 'mind', text: text(raw.text, 2000), color: color(raw.color), parent: typeof raw.parent === 'string' && raw.parent ? raw.parent.slice(0, 40) : null, direction: raw.direction === 'left' ? 'left' : 'right' }, null);
    case 'path': {
      const points = Array.isArray(raw.points) ? raw.points.slice(0, BOARD_LIMITS.pathPoints * 2).map((point) => num(point, 0)) : [];
      return { ...box, type: 'path', points: points.length % 2 ? points.slice(0, -1) : points, color: color(raw.color), width: num(raw.width, 3, 1, 60), highlighter: raw.highlighter === true };
    }
    case 'fast': {
      const ref = (raw.ref && typeof raw.ref === 'object' ? raw.ref : {}) as Raw;
      if (!FAST_KINDS.includes(ref.kind as FastRefKind) || !Number.isInteger(ref.id)) return null;
      return { ...box, type: 'fast', ref: { kind: ref.kind as FastRefKind, id: ref.id as number }, label: text(raw.label, 300) };
    }
    case 'table':
      return { ...box, type: 'table', rows: grid(raw.rows), color: color(raw.color) };
    case 'icon': {
      const icon = typeof raw.icon === 'string' ? raw.icon : '';
      if (!ICON_ID.test(icon)) return null;
      return { ...box, type: 'icon', icon, color: color(raw.color), stroke: num(raw.stroke, 2, 0.5, 4), ...(raw.fill === 'tint' || raw.fill === 'solid' ? { fill: raw.fill } : {}) };
    }
    case 'image': {
      const asset = typeof raw.asset === 'string' ? raw.asset : '';
      if (!ASSET_KEY.test(asset)) return null;
      return { ...box, type: 'image', asset, name: text(raw.name, 200) };
    }
    case 'mockup':
      return {
        ...box,
        type: 'mockup',
        kind: pick(raw.kind, MOCKUP_KINDS, 'button'),
        text: text(raw.text, 2000),
        color: color(raw.color),
        variant: pick(raw.variant, MOCKUP_VARIANTS, 'primary'),
        checked: raw.checked === true,
        value: Math.round(num(raw.value, 50, 0, 100)),
        size: pick(raw.size, TEXT_SIZES, 'm'),
      };
    case 'chart':
      return {
        ...box,
        type: 'chart',
        chart: pick(raw.chart, CHART_KINDS, 'bar'),
        title: text(raw.title, 200),
        source: typeof raw.source === 'string' && raw.source ? raw.source.slice(0, 40) : null,
        rows: grid(raw.rows),
      };
    default:
      return null;
  }
}

/** L'élément sans son lien de copie de modèle. */
export function withoutTemplateLink(element: BoardElement): BoardElement {
  if (!element.tpl) return element;
  const { tpl: _tpl, ...rest } = element;
  return rest as BoardElement;
}

/** Éléments nettoyés, dans l'ordre d'empilement, sans doublon d'identifiant et dans la limite. */
export function sanitizeElements(values: readonly unknown[]): BoardElement[] {
  const seen = new Set<string>();
  const elements: BoardElement[] = [];
  for (const value of values) {
    const element = sanitizeElement(value);
    if (!element || seen.has(element.id)) continue;
    seen.add(element.id);
    elements.push(element);
    if (elements.length >= BOARD_LIMITS.elements) break;
  }
  return elements.sort((a, b) => a.z - b.z);
}

// --- Document Yjs ------------------------------------------------------------------------------------------------------

export const ELEMENTS_KEY = 'elements';

/** Éléments d'un document Yjs (carte id → élément). */
export function elementsOf(doc: Y.Doc): BoardElement[] {
  const map = doc.getMap<unknown>(ELEMENTS_KEY);
  return sanitizeElements([...map.values()]);
}

/** Remplace les éléments d'un document en ne touchant que ce qui change. */
export function replaceElements(doc: Y.Doc, elements: readonly BoardElement[], origin: unknown): void {
  const map = doc.getMap<unknown>(ELEMENTS_KEY);
  const next = new Map(elements.map((element) => [element.id, element]));
  doc.transact(() => {
    for (const key of [...map.keys()]) if (!next.has(key)) map.delete(key);
    for (const [id, element] of next) {
      if (JSON.stringify(map.get(id)) !== JSON.stringify(element)) map.set(id, element);
    }
  }, origin);
}

/** Document Yjs d'un tableau : son état enregistré, sinon ses éléments (tableau créé par l'API ou dupliqué). */
export function boardDoc(state: Uint8Array | null, elements: readonly BoardElement[]): Y.Doc {
  const doc = new Y.Doc();
  if (state?.length) Y.applyUpdate(doc, new Uint8Array(state));
  else if (elements.length) replaceElements(doc, elements, 'server');
  return doc;
}

/** État Yjs à enregistrer pour une liste d'éléments. */
export function stateOf(elements: readonly BoardElement[]): Uint8Array {
  const doc = boardDoc(null, elements);
  const state = Y.encodeStateAsUpdate(doc);
  doc.destroy();
  return state;
}
