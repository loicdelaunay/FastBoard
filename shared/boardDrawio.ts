import {
  BOARD_LIMITS,
  newElementId,
  type BoardColor,
  type BoardElement,
  type ConnectorElement,
  type ConnectorEnd,
  type ConnectorLook,
  type ElementLook,
  type FillStyle,
  type FrameElement,
  type ImageElement,
  type RichLine,
  type RichRun,
  type ShapeElement,
  type ShapeKind,
  type Side,
  type StickyElement,
  type TextElement,
  type TextSize,
} from './boards.ts';
import { richPlainText } from './boards.ts';

/**
 * Import de diagrammes draw.io (diagrams.net) : un fichier `.drawio`, le XML exporté, ou ce que draw.io met dans le
 * presse-papiers. Les formes, textes, conteneurs et liens deviennent des éléments du tableau blanc, avec leurs couleurs,
 * points de passage, accroches, sauts et animations. Fonctionne côté navigateur comme côté serveur (tests).
 */

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** Décode les entités XML et HTML courantes. */
export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

const TAG = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>/g;
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Petit lecteur XML : assez pour le format de draw.io (balises, attributs, texte des nœuds `diagram`). */
function parseXml(text: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  let last = 0;
  for (const match of text.matchAll(TAG)) {
    const parent = stack[stack.length - 1]!;
    const between = text.slice(last, match.index);
    if (between.trim()) parent.children.push({ name: '#text', attrs: { value: decodeEntities(between) }, children: [] });
    last = match.index! + match[0].length;
    if (match[5] !== undefined) {
      parent.children.push({ name: '#text', attrs: { value: match[5] }, children: [] });
      continue;
    }
    if (!match[2]) continue; // commentaire, déclaration
    if (match[1]) {
      // Balise fermante : on remonte jusqu'à la balise ouverte correspondante.
      const at = stack.map((node) => node.name).lastIndexOf(match[2]);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attribute of match[3]!.matchAll(ATTRIBUTE)) attrs[attribute[1]!] = decodeEntities(attribute[2] ?? attribute[3] ?? '');
    const node: XmlNode = { name: match[2], attrs, children: [] };
    parent.children.push(node);
    if (!match[4]) stack.push(node);
  }
  return root;
}

function* walk(node: XmlNode): Generator<XmlNode> {
  yield node;
  for (const child of node.children) yield* walk(child);
}

const find = (node: XmlNode, name: string): XmlNode | undefined => {
  for (const entry of walk(node)) if (entry.name === name && entry !== node) return entry;
  return undefined;
};

/** Contenu compressé d'un nœud `diagram` : base64, deflate brut, puis texte encodé en URL. */
async function inflateDiagram(data: string): Promise<string> {
  const binary = atob(data.replace(/\s+/g, ''));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const text = await new Response(stream).text();
  return decodeURIComponent(text);
}

/** Le texte ressemble-t-il à un diagramme draw.io ? */
export function looksLikeDrawio(text: string): boolean {
  const head = text.trimStart().slice(0, 400);
  return /<mxfile|<mxGraphModel/.test(head) || /^%3C(mxfile|mxGraphModel)/i.test(head);
}

export interface DrawioPage {
  name: string;
  model: string;
}

/** Les pages d'un fichier draw.io (le XML de chaque `mxGraphModel`, décompressé). */
export async function drawioPages(text: string): Promise<DrawioPage[]> {
  let source = text.trim();
  if (/^%3C/i.test(source)) source = decodeURIComponent(source);
  const root = parseXml(source);
  const pages: DrawioPage[] = [];
  const diagrams = [...walk(root)].filter((node) => node.name === 'diagram');
  if (!diagrams.length) {
    if (find(root, 'mxGraphModel') || root.children.some((node) => node.name === 'mxGraphModel')) pages.push({ name: '', model: source });
    return pages;
  }
  for (const [position, diagram] of diagrams.entries()) {
    const name = diagram.attrs.name ?? `Page ${position + 1}`;
    if (diagram.children.some((node) => node.name === 'mxGraphModel')) {
      // Page non compressée : on la reprend telle quelle depuis le texte.
      const start = source.indexOf('<mxGraphModel', nthIndex(source, '<diagram', position));
      const end = source.indexOf('</mxGraphModel>', start);
      if (start >= 0 && end > start) pages.push({ name, model: source.slice(start, end + '</mxGraphModel>'.length) });
      continue;
    }
    const data = diagram.children.find((node) => node.name === '#text')?.attrs.value?.trim();
    if (data) pages.push({ name, model: await inflateDiagram(data) });
  }
  return pages;
}

function nthIndex(text: string, search: string, n: number): number {
  let at = -1;
  for (let count = 0; count <= n; count += 1) {
    at = text.indexOf(search, at + 1);
    if (at < 0) return -1;
  }
  return at;
}

/** Style draw.io (`rounded=1;fillColor=#dae8fc;ellipse;`) : ses réglages, et le premier mot nu (la forme). */
function parseStyle(style: string): { values: Record<string, string>; base: string } {
  const values: Record<string, string> = {};
  let base = '';
  for (const part of style.split(';')) {
    const entry = part.trim();
    if (!entry) continue;
    const equal = entry.indexOf('=');
    if (equal < 0) {
      if (!base) base = entry;
      values[entry] = '1';
    } else values[entry.slice(0, equal)] = entry.slice(equal + 1);
  }
  return { values, base };
}

/** Texte d'un libellé draw.io (souvent du HTML) : les sauts de ligne gardés, les balises retirées. */
export function drawioText(value: string): string {
  return decodeEntities(
    value
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(div|p|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/ /g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Couleur du tableau la plus proche d'une couleur draw.io. */
export function nearestColor(hex: string | undefined, orangeLimit = 40): BoardColor | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const saturation = max === min ? 0 : (max - min) / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.18) return lightness < 0.35 ? 'default' : 'gray';
  let hue = 0;
  if (max === r) hue = ((g - b) / (max - min)) % 6;
  else if (max === g) hue = (b - r) / (max - min) + 2;
  else hue = (r - g) / (max - min) + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < orangeLimit) return 'orange';
  if (hue < 70) return 'yellow';
  if (hue < 170) return 'green';
  if (hue < 255) return 'blue';
  if (hue < 290) return 'purple';
  return 'pink';
}

// --- Texte enrichi des libellés HTML ----------------------------------------------------------------------------------

const NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  gray: '#808080',
  grey: '#808080',
};

/**
 * Couleur CSS de draw.io en `#rrggbb` ; `hidden` : transparente (le texte ne se voit pas) ; `null` : la couleur par
 * défaut (noir, `default`, `light-dark(noir, blanc)` : celle du thème) ou une couleur illisible.
 */
export function cssColor(value: string | undefined): string | 'hidden' | null {
  if (!value) return null;
  let text = value.trim().toLowerCase();
  // `light-dark(clair, sombre)` : la couleur du thème clair.
  const adaptive = /^light-dark\((.*)\)$/.exec(text);
  if (adaptive) {
    let depth = 0;
    let cut = -1;
    for (let at = 0; at < adaptive[1]!.length; at += 1) {
      const char = adaptive[1]![at];
      if (char === '(') depth += 1;
      else if (char === ')') depth -= 1;
      else if (char === ',' && depth === 0) {
        cut = at;
        break;
      }
    }
    text = (cut >= 0 ? adaptive[1]!.slice(0, cut) : adaptive[1]!).trim();
  }
  if (text === 'transparent') return 'hidden';
  if (text === 'default' || text === 'inherit' || text === 'initial' || text === 'currentcolor' || text === 'none') return null;
  let hex: string | null = NAMED_COLORS[text] ?? null;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) hex = `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
  if (/^#[0-9a-f]{6}$/.test(text)) hex = text;
  const rgb = /^rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(text);
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) === 0) return 'hidden';
    hex = `#${[rgb[1], rgb[2], rgb[3]].map((part) => Math.min(255, Math.round(Number(part))).toString(16).padStart(2, '0')).join('')}`;
  }
  // Le noir est l'encre par défaut de draw.io : celle du thème (lisible aussi en sombre).
  return hex && hex !== '#000000' ? hex : null;
}

type Align = 'left' | 'center' | 'right';

/** Mise en forme en cours dans le HTML d'un libellé. */
interface Inline {
  b: boolean;
  i: boolean;
  u: boolean;
  s: boolean;
  c: string | null;
  z: number;
  f: string | null;
  href: string | null;
  hidden: boolean;
  pre: boolean;
  align: Align;
}

/** Réglages de base d'un libellé (style de la cellule). */
export interface RichBase {
  size: number;
  color: string | null;
  font: string | null;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  align: Align;
}

const BLOCKS = new Set(['div', 'p', 'li', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'tr', 'section', 'article', 'header', 'footer']);
const FONT_SIZES = [10, 13, 16, 18, 24, 32, 48];
const HTML_ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

/** Police lisible et sans syntaxe CSS (la première de la liste suffit à la reconnaître). */
const fontName = (value: string): string | null => {
  const clean = value.replace(/["']/g, '').trim();
  return /^[\w ,.-]{1,80}$/.test(clean) ? clean : null;
};

/** Applique le style CSS en ligne d'une balise à la mise en forme en cours. */
function applyCss(css: string, context: Inline, block: boolean): void {
  for (const declaration of css.split(';')) {
    const colon = declaration.indexOf(':');
    if (colon < 0) continue;
    const name = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    const lower = value.toLowerCase();
    switch (name) {
      case 'font-size': {
        const size = /^([\d.]+)(px|pt)?$/.exec(lower);
        if (size) {
          const px = Number(size[1]) * (size[2] === 'pt' ? 4 / 3 : 1);
          // Une taille nulle cache le texte (draw.io y garde parfois des restes de copier-coller).
          if (px <= 0) context.hidden = true;
          else context.z = Math.round(px * 100) / 100;
        }
        break;
      }
      case 'color': {
        const color = cssColor(value);
        if (color === 'hidden') context.hidden = true;
        else context.c = color;
        break;
      }
      case 'font-weight':
        context.b = lower === 'bold' || lower === 'bolder' || Number(lower) >= 600;
        break;
      case 'font-style':
        context.i = lower === 'italic' || lower === 'oblique';
        break;
      case 'text-decoration':
      case 'text-decoration-line':
        if (lower.includes('underline')) context.u = true;
        if (lower.includes('line-through')) context.s = true;
        if (lower === 'none') context.u = context.s = false;
        break;
      case 'font-family':
        context.f = fontName(value) ?? context.f;
        break;
      case 'white-space':
        context.pre = lower.startsWith('pre') || lower === 'break-spaces';
        break;
      case 'white-space-collapse':
        context.pre = lower === 'preserve' || lower === 'break-spaces';
        break;
      case 'display':
        if (lower === 'none') context.hidden = true;
        break;
      case 'visibility':
        if (lower === 'hidden') context.hidden = true;
        break;
      case 'text-align':
        if (block && (lower === 'left' || lower === 'center' || lower === 'right')) context.align = lower;
        break;
    }
  }
}

/**
 * Lignes de texte enrichi d'un libellé draw.io : le HTML (`html=1`) devient des lignes de morceaux (gras, italique,
 * couleur, taille, police, lien), comme le navigateur l'affiche — blocs et `<br>` changent de ligne, les espaces se
 * regroupent hors `white-space: pre`, le texte invisible (taille nulle, transparent, caché) disparaît.
 */
export function drawioRich(value: string, base: RichBase, html: boolean): RichLine[] {
  const root: Inline = { b: base.bold, i: base.italic, u: base.underline, s: false, c: base.color, z: base.size, f: base.font, href: null, hidden: false, pre: !html, align: base.align };
  const lines: RichLine[] = [];
  let current: RichLine = { r: [] };
  const endLine = (force: boolean): void => {
    if (!current.r.length && !force) return;
    const last = current.r[current.r.length - 1];
    if (last && !/\S|\u00a0/.test(last.t.slice(-1))) last.t = last.t.replace(/ +$/, '');
    current.r = current.r.filter((run) => run.t);
    lines.push(current);
    current = { r: [] };
  };
  const add = (raw: string, context: Inline): void => {
    if (context.hidden) return;
    let text = raw;
    if (!context.pre) {
      text = text.replace(/[ \t\n\r\f]+/g, ' ');
      const previous = current.r[current.r.length - 1];
      // Un espace en début de ligne, ou après un autre espace, ne s'affiche pas.
      if (!previous || previous.t.endsWith(' ')) text = text.replace(/^ /, '');
    }
    if (!text) return;
    if (!current.r.length && context.align !== base.align) current.a = context.align;
    else if (!current.r.length && lines.length && context.align === base.align) delete current.a;
    const run: RichRun = { t: text };
    if (context.b) run.b = true;
    if (context.i) run.i = true;
    if (context.u) run.u = true;
    if (context.s) run.s = true;
    if (context.c && context.c !== base.color) run.c = context.c;
    if (context.z !== base.size) run.z = context.z;
    if (context.f && context.f !== base.font) run.f = context.f;
    if (context.href) run.href = context.href;
    const previous = current.r[current.r.length - 1];
    const same = previous && JSON.stringify({ ...previous, t: '' }) === JSON.stringify({ ...run, t: '' });
    if (same) previous.t += text;
    else current.r.push(run);
  };

  if (!html) {
    for (const line of decodeEntities(value).split(/\r?\n/)) {
      add(line, root);
      endLine(true);
    }
    return lines;
  }

  const stack: Array<{ name: string; context: Inline }> = [{ name: '#root', context: root }];
  const TOKEN = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<!--[\s\S]*?-->|([^<]+)|</g;
  for (const match of value.matchAll(TOKEN)) {
    const context = stack[stack.length - 1]!.context;
    if (match[4] !== undefined || match[0] === '<') {
      add(decodeEntities(match[4] ?? '<'), context);
      continue;
    }
    if (!match[2]) continue;
    const name = match[2].toLowerCase();
    if (match[1]) {
      const at = stack.map((entry) => entry.name).lastIndexOf(name);
      if (at > 0) stack.length = at;
      if (BLOCKS.has(name)) endLine(false);
      continue;
    }
    if (name === 'br') {
      endLine(true);
      continue;
    }
    if (name === 'img' || name === 'hr' || name === 'input' || name === 'wbr') continue;
    const attrs: Record<string, string> = {};
    for (const attribute of (match[3] ?? '').matchAll(HTML_ATTRIBUTE)) attrs[attribute[1]!.toLowerCase()] = decodeEntities(attribute[2] ?? attribute[3] ?? attribute[4] ?? '');
    const block = BLOCKS.has(name);
    if (block) endLine(false);
    const next: Inline = { ...context };
    if (name === 'b' || name === 'strong' || /^h[1-6]$/.test(name)) next.b = true;
    if (name === 'i' || name === 'em') next.i = true;
    if (name === 'u') next.u = true;
    if (name === 's' || name === 'strike' || name === 'del') next.s = true;
    if (name === 'pre') next.pre = true;
    if (name === 'a' && /^(https?:|mailto:)/i.test(attrs.href ?? '')) next.href = attrs.href!.slice(0, 2000);
    if (name === 'font') {
      if (attrs.color) {
        const color = cssColor(attrs.color);
        if (color === 'hidden') next.hidden = true;
        else next.c = color;
      }
      if (attrs.face) next.f = fontName(attrs.face) ?? next.f;
      const size = Number(attrs.size);
      if (Number.isInteger(size) && size >= 1 && size <= 7) next.z = FONT_SIZES[size - 1]!;
    }
    if (attrs.align && block && (attrs.align === 'left' || attrs.align === 'center' || attrs.align === 'right')) next.align = attrs.align;
    if (attrs.style) applyCss(attrs.style, next, block);
    stack.push({ name, context: next });
  }
  endLine(false);
  return lines;
}

const textSize = (fontSize: string | undefined): TextSize => {
  const size = Number(fontSize ?? 12);
  return size <= 10 ? 's' : size <= 14 ? 'm' : size <= 20 ? 'l' : 'xl';
};

const SHAPES: Record<string, ShapeKind> = {
  ellipse: 'ellipse',
  doubleEllipse: 'ellipse',
  rhombus: 'diamond',
  parallelogram: 'parallelogram',
  hexagon: 'hexagon',
  cylinder: 'cylinder',
  cylinder3: 'cylinder',
  datastore: 'cylinder',
  triangle: 'triangle',
};

/** Côté et position d'une accroche draw.io (`exitX`, `exitY` de 0 à 1). */
function sideOf(x: string | undefined, y: string | undefined): Pick<ConnectorEnd, 'side' | 't'> {
  if (x === undefined || y === undefined) return { side: null };
  const u = Number(x);
  const v = Number(y);
  if (!Number.isFinite(u) || !Number.isFinite(v)) return { side: null };
  const candidates: Array<[Side, number, number]> = [
    ['left', u, v],
    ['right', 1 - u, v],
    ['top', v, u],
    ['bottom', 1 - v, u],
  ];
  const [side, , t] = candidates.sort((a, b) => a[1] - b[1])[0]!;
  const clamped = Math.round(Math.min(1, Math.max(0, t)) * 1000) / 1000;
  return clamped === 0.5 ? { side } : { side, t: clamped };
}

interface Cell {
  id: string;
  value: string;
  style: { values: Record<string, string>; base: string };
  vertex: boolean;
  edge: boolean;
  parent: string | null;
  source: string | null;
  target: string | null;
  geometry: XmlNode | undefined;
}

/** Image d'un diagramme draw.io, à envoyer dans l'espace avant de poser son élément. */
export interface DrawioImage {
  /** Élément `image` qui l'affichera (sa clé `asset` est vide tant que l'image n'est pas envoyée). */
  elementId: string;
  /** Adresse `data:` (image intégrée au fichier) ou URL de l'image. */
  source: string;
  name: string;
}

export interface DrawioImport {
  elements: BoardElement[];
  /** Images du diagramme : chacune s'envoie dans l'espace, puis sa clé va dans l'élément `elementId`. */
  images: DrawioImage[];
  /** Cellules non reprises (liens sans extrémité…). */
  skipped: number;
}

/**
 * Contenu d'une image intégrée à un fichier draw.io. draw.io écrit `data:image/png,<base64>` (sans « ;base64 », le
 * point-virgule séparant les réglages d'un style) ; un SVG peut aussi être encodé en URL. `null` : ce n'est pas une
 * adresse `data:` lisible.
 */
export function drawioImageData(source: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:(image\/[a-z0-9.+-]+)((?:;[^,;]*)*),(.*)$/is.exec(source.trim());
  if (!match) return null;
  const mime = match[1]!.toLowerCase();
  const body = match[3]!;
  const base64 = /;base64/i.test(match[2]!) || /^[A-Za-z0-9+/=\s]+$/.test(body);
  try {
    if (base64) {
      const binary = atob(body.replace(/\s+/g, ''));
      return { mime, bytes: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
    }
    return { mime, bytes: new TextEncoder().encode(decodeURIComponent(body)) };
  } catch {
    return null;
  }
}

const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
/** Nom de fichier d'une image importée, d'après son libellé (ou « image ») et son type. */
export function drawioImageName(label: string, mime: string): string {
  const base = label.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 60) || 'image';
  return `${base}.${IMAGE_EXTENSIONS[mime] ?? 'png'}`;
}

/**
 * Couleur de remplissage ou de trait d'un style draw.io : `#rrggbb`, `none`, ou `default` (la couleur par défaut de
 * draw.io — fond blanc, trait et texte noirs —, rendue par celles du thème pour rester lisible en sombre). `fallback` :
 * la valeur quand le style n'en dit rien.
 */
function styleColor(value: string | undefined, fallback: 'default' | 'none' = 'default'): string {
  if (value === undefined) return fallback;
  if (value.trim().toLowerCase() === 'none') return 'none';
  const color = cssColor(value);
  return color === 'hidden' ? 'none' : (color ?? 'default');
}

/** Pointillés draw.io (`dashPattern`, en multiples de l'épaisseur du trait sauf `fixDash`) en `stroke-dasharray`. */
function dashOf(values: Record<string, string>, width: number): string | undefined {
  if (values.dashed !== '1') return undefined;
  const pattern = (values.dashPattern ?? '3 3').split(/\s+/).map(Number).filter((part) => Number.isFinite(part) && part >= 0);
  if (pattern.length < 2) return undefined;
  const scale = values.fixDash === '1' ? 1 : Math.max(1, width);
  return pattern
    .slice(0, 8)
    .map((part) => Math.round(part * scale * 100) / 100)
    .join(' ');
}

/** Convertit une page draw.io (`mxGraphModel`) en éléments du tableau, aux coordonnées de draw.io. */
export function drawioToElements(model: string, options: { zStart?: number } = {}): DrawioImport {
  const root = parseXml(model);
  const cells: Cell[] = [];
  // Un objet draw.io (`object`, `UserObject`) enveloppe sa cellule et porte son identifiant et son libellé.
  const wrappers = new Map<XmlNode, XmlNode>();
  for (const node of walk(root)) if (node.name === 'object' || node.name === 'UserObject') for (const child of node.children) wrappers.set(child, node);
  for (const node of walk(root)) {
    if (node.name !== 'mxCell') continue;
    const wrapper = wrappers.get(node);
    const id = wrapper?.attrs.id ?? node.attrs.id;
    if (!id) continue;
    cells.push({
      id,
      value: wrapper?.attrs.label ?? node.attrs.value ?? '',
      style: parseStyle(node.attrs.style ?? ''),
      vertex: node.attrs.vertex === '1',
      edge: node.attrs.edge === '1',
      parent: node.attrs.parent ?? null,
      source: node.attrs.source ?? null,
      target: node.attrs.target ?? null,
      geometry: node.children.find((child) => child.name === 'mxGeometry'),
    });
  }
  const byId = new Map(cells.map((cell) => [cell.id, cell]));
  const num = (value: string | undefined, fallback = 0): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  /** Origine absolue d'une cellule (les formes d'un groupe ou d'un conteneur sont placées par rapport à lui). */
  const origin = (id: string | null, depth = 0): { x: number; y: number } => {
    const cell = id ? byId.get(id) : undefined;
    if (!cell || !cell.vertex || depth > 50) return { x: 0, y: 0 };
    const parent = origin(cell.parent, depth + 1);
    return { x: parent.x + num(cell.geometry?.attrs.x), y: parent.y + num(cell.geometry?.attrs.y) };
  };
  const exact = (value: number) => Math.round(value * 100) / 100;

  let skipped = 0;
  const ids = new Map<string, string>();
  const groups = new Map<string, string>();
  // Chaque élément garde le rang de sa cellule : l'empilement reste celui de draw.io (ordre du fichier).
  const placed: Array<{ order: number; element: BoardElement }> = [];
  const images: DrawioImage[] = [];
  const edgeLabels = new Map<string, string[]>();
  const order = new Map(cells.map((cell, position) => [cell.id, position]));

  for (const cell of cells) {
    if (!cell.vertex) continue;
    const { values, base } = cell.style;
    const shape = values.shape ?? base;
    // Libellé posé sur un lien : il rejoint le lien.
    if (values.edgeLabel === '1' || base === 'edgeLabel') {
      if (cell.parent) edgeLabels.set(cell.parent, [...(edgeLabels.get(cell.parent) ?? []), drawioText(cell.value)]);
      continue;
    }
    // Groupe draw.io : invisible, ses formes forment un groupe du tableau.
    if (base === 'group') {
      groups.set(cell.id, newElementId());
      continue;
    }
    const at = origin(cell.id);
    // Position et taille exactes (au centième), comme dans draw.io.
    const box = { x: exact(at.x), y: exact(at.y), w: Math.max(4, exact(num(cell.geometry?.attrs.width, 120))), h: Math.max(4, exact(num(cell.geometry?.attrs.height, 60))) };
    const id = newElementId();
    const group = cell.parent ? groups.get(cell.parent) : undefined;
    const html = values.html === '1';
    const fontStyle = num(values.fontStyle);
    const fontSize = num(values.fontSize, 12);
    const align: 'left' | 'center' | 'right' = values.align === 'left' || values.align === 'right' ? values.align : 'center';
    const baseColor = cssColor(values.fontColor);
    const rich = drawioRich(cell.value, { size: fontSize, color: baseColor === 'hidden' ? null : baseColor, font: values.fontFamily ? fontName(values.fontFamily) : null, bold: (fontStyle & 1) === 1, italic: (fontStyle & 2) === 2, underline: (fontStyle & 4) === 4, align }, html);
    const text = richPlainText(rich).replace(/\u00a0/g, ' ').trim();
    const stroke = values.strokeColor;
    const fillColor = values.fillColor;
    // La couleur du fond d'abord (celle qu'on voit) ; un fond blanc ou gris laisse parler le contour.
    const fromFill = nearestColor(fillColor);
    const fromStroke = nearestColor(stroke, 44);
    const color = fromFill && fromFill !== 'gray' && fromFill !== 'default' ? fromFill : (fromStroke ?? fromFill ?? 'default');
    const width = values.strokeWidth === undefined ? 1 : num(values.strokeWidth, 1);
    const spacing = num(values.spacing, 2);
    // Apparence exacte : couleurs, trait, rotation, miroirs, texte mis en forme, alignements et marges de draw.io.
    const look: ElementLook = {
      fontSize,
      pad: [spacing + num(values.spacingTop), spacing + num(values.spacingRight), spacing + num(values.spacingBottom), spacing + num(values.spacingLeft)],
      align,
      valign: values.verticalAlign === 'top' || values.verticalAlign === 'bottom' ? values.verticalAlign : 'middle',
    };
    // Le style « text » de draw.io n'a ni fond ni contour.
    const textCell = base === 'text' || shape === 'text';
    const fillLook = styleColor(fillColor, textCell ? 'none' : 'default');
    const strokeLook = styleColor(stroke, textCell ? 'none' : 'default');
    look.fill = fillLook;
    look.stroke = strokeLook;
    look.text = baseColor && baseColor !== 'hidden' ? baseColor : 'default';
    look.width = width;
    const dash = dashOf(values, width);
    if (dash) look.dash = dash;
    const rotation = num(values.rotation);
    if (rotation % 360 !== 0) look.rotate = exact(((rotation % 360) + 540) % 360 - 180);
    if (values.flipH === '1') look.flipH = true;
    if (values.flipV === '1') look.flipV = true;
    if (values.opacity !== undefined && num(values.opacity, 100) < 100) look.opacity = Math.max(0, num(values.opacity, 100)) / 100;
    if (fontStyle & 1) look.bold = true;
    if (fontStyle & 2) look.italic = true;
    if (fontStyle & 4) look.underline = true;
    if (values.fontFamily && fontName(values.fontFamily)) look.font = fontName(values.fontFamily)!;
    if (values.whiteSpace !== 'wrap' && html) look.nowrap = true;
    if (rich.some((line) => line.a || line.r.some((run) => Object.keys(run).length > 1)) || rich.length > 1) look.rich = rich;
    let element: BoardElement | null = null;
    if (values.image && (shape === 'image' || base === 'image' || values.imageAspect !== undefined || !SHAPES[shape])) {
      // Image : un élément `image`, dont le fichier s'envoie dans l'espace à l'import (clé `asset` remplie alors).
      const name = text || 'image';
      const imageLook: ElementLook = {};
      if (look.rotate !== undefined) imageLook.rotate = look.rotate;
      if (look.flipH) imageLook.flipH = true;
      if (look.flipV) imageLook.flipV = true;
      if (look.opacity !== undefined) imageLook.opacity = look.opacity;
      if (values.imageAspect === '0') imageLook.stretch = true;
      element = { id, type: 'image', z: 0, ...box, asset: '', name: name.slice(0, 200), ...(Object.keys(imageLook).length ? { look: imageLook } : {}) } satisfies ImageElement;
      images.push({ elementId: id, source: values.image, name });
    } else if ((textCell || (!SHAPES[shape] && shape !== 'callout')) && fillLook === 'none' && strokeLook === 'none') {
      element = { id, type: 'text', z: 0, ...box, text, color: nearestColor(values.fontColor) ?? 'default', size: textSize(values.fontSize), align, look } satisfies TextElement;
    } else if (base === 'swimlane' || values.swimlane === '1' || (values.container === '1' && !SHAPES[shape] && shape !== 'callout')) {
      element = { id, type: 'frame', z: 0, ...box, title: text, color: nearestColor(fillColor) ?? nearestColor(stroke) ?? 'gray' } satisfies FrameElement;
    } else if (shape === 'note' || base === 'note') {
      const sticky = nearestColor(fillColor);
      element = { id, type: 'sticky', z: 0, ...box, text, color: sticky && sticky !== 'default' && sticky !== 'gray' ? sticky : 'yellow', votes: [] } satisfies StickyElement;
    } else if (shape === 'image' || base === 'image') {
      // Cadre d'image sans image.
      skipped += 1;
      continue;
    } else {
      const kind: ShapeKind = shape === 'callout' ? 'callout' : (SHAPES[shape] ?? (values.rounded === '1' ? 'rounded' : 'rect'));
      if (kind === 'callout') look.callout = [num(values.size, 30), num(values.position, 0.5), num(values.position2, 0.5), num(values.base, 20)];
      if (kind === 'rounded') {
        // Coins de draw.io : `arcSize` % du plus petit côté (15 par défaut), ou en pixels avec `absoluteArcSize`.
        const arc = num(values.arcSize, values.absoluteArcSize === '1' ? 20 : 15);
        look.radius = exact(values.absoluteArcSize === '1' ? arc / 2 : (Math.min(box.w, box.h) * arc) / 100);
      }
      const fill: FillStyle = fillLook === 'none' ? (strokeLook === 'none' ? 'none' : 'outline') : 'solid';
      element = { id, type: 'shape', z: 0, ...box, shape: kind, text, color, fill, size: textSize(values.fontSize), look } satisfies ShapeElement;
    }
    if (group) element = { ...element, group };
    ids.set(cell.id, id);
    placed.push({ order: order.get(cell.id)!, element });
  }

  for (const cell of cells) {
    if (!cell.edge) continue;
    const { values } = cell.style;
    const geometry = cell.geometry;
    const base = origin(cell.parent);
    const point = (as: string): { x: number; y: number } | null => {
      const node = geometry?.children.find((child) => child.name === 'mxPoint' && child.attrs.as === as);
      return node ? { x: base.x + num(node.attrs.x), y: base.y + num(node.attrs.y) } : null;
    };
    const waypoints = (geometry?.children.find((child) => child.name === 'Array' && child.attrs.as === 'points')?.children ?? [])
      .filter((child) => child.name === 'mxPoint')
      .map((child) => ({ x: exact(base.x + num(child.attrs.x)), y: exact(base.y + num(child.attrs.y)) }));
    const end = (cellId: string | null, as: string, x: string | undefined, y: string | undefined): ConnectorEnd | null => {
      const target = cellId ? ids.get(cellId) : undefined;
      if (target) return { id: target, ...sideOf(x, y), x: 0, y: 0 };
      const free = point(as);
      return free ? { id: null, side: null, x: exact(free.x), y: exact(free.y) } : null;
    };
    const from = end(cell.source, 'sourcePoint', values.exitX, values.exitY);
    const to = end(cell.target, 'targetPoint', values.entryX, values.entryY);
    // Sans extrémité, ou réduit à un point (deux bouts libres confondus, sans détour) : draw.io n'en montre rien.
    if (!from || !to || (from.id === null && to.id === null && !waypoints.length && Math.hypot(from.x - to.x, from.y - to.y) < 1)) {
      skipped += 1;
      continue;
    }
    const style = values.edgeStyle ?? '';
    const width = values.strokeWidth === undefined ? 1 : num(values.strokeWidth, 1);
    const jump = values.jumpStyle;
    const label = [drawioText(cell.value), ...(edgeLabels.get(cell.id) ?? [])].filter(Boolean).join('\n');
    const look: ConnectorLook = { width, stroke: styleColor(values.strokeColor) };
    const dash = dashOf(values, width);
    if (dash) look.dash = dash;
    const labelColor = cssColor(values.fontColor);
    look.text = labelColor && labelColor !== 'hidden' ? labelColor : 'default';
    const connector: ConnectorElement = {
      id: newElementId(),
      type: 'connector',
      z: 0,
      from,
      to,
      label: label.slice(0, 500),
      route: values.curved === '1' ? 'curve' : /orthogonal|elbow|entityRelation|isometric/i.test(style) ? 'elbow' : 'straight',
      dashed: values.dashed === '1',
      arrowStart: values.startArrow !== undefined && values.startArrow !== 'none',
      arrowEnd: values.endArrow !== 'none',
      color: nearestColor(values.strokeColor, 44) ?? 'default',
      ...(width >= 5 ? { weight: 'xl' as const } : width >= 2.5 ? { weight: 'l' as const } : width < 1 ? { weight: 's' as const } : {}),
      ...(waypoints.length ? { waypoints } : {}),
      ...(jump === 'arc' || jump === 'gap' || jump === 'sharp' ? { jump } : {}),
      ...(values.flowAnimation === '1' ? { animation: 'flow' as const } : {}),
      look,
    };
    placed.push({ order: order.get(cell.id)!, element: connector });
  }

  // L'ordre du fichier fait l'empilement : ce qui vient après est devant.
  let z = options.zStart ?? 1;
  const elements = placed.sort((a, b) => a.order - b.order).map(({ element }) => ({ ...element, z: z++ }) as BoardElement);
  const kept = elements.slice(0, BOARD_LIMITS.elements);
  const keptIds = new Set(kept.map((element) => element.id));
  return { elements: kept, images: images.filter((image) => keptIds.has(image.elementId)), skipped };
}
