import type { BoardColor, BoardElement, ConnectorElement, ElementLook, FrameElement, ShapeKind } from './boards.ts';
import { elementText } from './boards.ts';
import { exportGraph, isNode, type ExportEdge, type ExportGraph, type NodeElement } from './boardMermaid.ts';
import { BOARD_PALETTE } from './boardPreview.ts';

/**
 * Export D2 (https://d2lang.com) d'éléments d'un tableau blanc. Même lecture que l'export Mermaid (nœuds dans l'ordre
 * de lecture, sections qui les contiennent, liens accrochés, sens général), écrite en D2 : formes natives, sections en
 * conteneurs imbriqués, couleurs de la palette (thème clair), liens pointillés ou colorés. Une carte mentale devient un
 * arbre aux branches sans flèche. Rien n'est exécuté : le texte est entre guillemets, échappé.
 */

/** Formes D2 ; `null` : le rectangle par défaut (D2 n'a pas de triangle). */
const D2_SHAPES: Record<ShapeKind, string | null> = {
  rect: null,
  rounded: null,
  ellipse: 'oval',
  diamond: 'diamond',
  parallelogram: 'parallelogram',
  hexagon: 'hexagon',
  cylinder: 'cylinder',
  triangle: null,
  callout: 'callout',
};

/**
 * Chaîne D2 entre guillemets : `\`, `"` et les retours à la ligne échappés, `${` aussi (D2 y verrait une variable).
 * Jamais vide : D2 afficherait sinon le nom du nœud.
 */
export function d2String(text: string): string {
  const escaped = text.replace(/\r\n?/g, '\n').replace(/[\\"\n\t]|\$\{/g, (match) => (match === '\n' ? '\\n' : match === '\t' ? ' ' : `\\${match}`));
  return `"${escaped || ' '}"`;
}

const HEX = /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i;
/** Couleur exacte d'une apparence importée (`#rrggbb`), sinon rien. */
const exact = (value: string | undefined): string | null => (value && HEX.test(value) ? value : null);
/** Fond ou trait d'une apparence importée : sa couleur, ou transparent pour `none` (aucun). */
const lookPaint = (value: string | undefined): string | null => (value === 'none' ? 'transparent' : exact(value));

type Style = Array<readonly [string, string | number | boolean]>;

/** Réglages D2 d'un nœud ou d'une section : forme, puis `style.*`. */
function nodeAttributes(item: NodeElement | FrameElement): Style {
  const attributes: Style = [];
  const look: ElementLook | undefined = item.look;
  const tint = (color: BoardColor, fill: string | null): void => {
    const palette = color === 'default' ? null : BOARD_PALETTE[color];
    const chosenFill = lookPaint(look?.fill) ?? fill ?? palette?.fill ?? null;
    const chosenStroke = lookPaint(look?.stroke) ?? palette?.stroke ?? null;
    const chosenFont = exact(look?.text);
    if (chosenFill) attributes.push(['style.fill', chosenFill]);
    if (chosenStroke) attributes.push(['style.stroke', chosenStroke]);
    if (chosenFont) attributes.push(['style.font-color', chosenFont]);
  };
  switch (item.type) {
    case 'shape': {
      // Sans fond ni contour, c'est un texte.
      if (item.fill === 'none' && !exact(look?.fill) && !exact(look?.stroke)) {
        attributes.push(['shape', 'text']);
        if (item.color !== 'default') attributes.push(['style.font-color', BOARD_PALETTE[item.color].text]);
        break;
      }
      const shape = D2_SHAPES[item.shape];
      if (shape) attributes.push(['shape', shape]);
      if (item.shape === 'rounded') attributes.push(['style.border-radius', 8]);
      tint(item.color, item.fill === 'outline' && item.color !== 'default' ? '#ffffff' : null);
      if (look?.dash) attributes.push(['style.stroke-dash', 3]);
      break;
    }
    case 'sticky':
      // Un post-it a toujours sa couleur (jaune par défaut), et une ombre.
      attributes.push(['style.fill', BOARD_PALETTE[item.color].sticky], ['style.stroke', BOARD_PALETTE[item.color === 'default' ? 'yellow' : item.color].stroke], ['style.shadow', true]);
      break;
    case 'text': {
      attributes.push(['shape', 'text']);
      const font = exact(look?.text) ?? (item.color === 'default' ? null : BOARD_PALETTE[item.color].text);
      if (font) attributes.push(['style.font-color', font]);
      break;
    }
    case 'mind':
      if (!item.parent) attributes.push(['style.border-radius', 8]);
      tint(item.color, null);
      break;
    case 'frame':
      tint(item.color, null);
      break;
    case 'fast':
      break;
  }
  // Mise en forme du texte (barre « A ») : ce que D2 sait en rendre.
  const format = item.type === 'frame' || item.type === 'fast' ? undefined : item.format;
  if (format) {
    const ink = format.color ? (exact(format.color) ?? (format.color === 'default' ? BOARD_PALETTE.default.text : (BOARD_PALETTE[format.color as BoardColor]?.stroke ?? null))) : null;
    if (ink) {
      const at = attributes.findIndex(([key]) => key === 'style.font-color');
      if (at >= 0) attributes.splice(at, 1);
      attributes.push(['style.font-color', ink]);
    }
    if (format.size) attributes.push(['style.font-size', Math.min(100, Math.max(8, format.size))]);
    if (format.bold) attributes.push(['style.bold', true]);
    if (format.italic) attributes.push(['style.italic', true]);
    if (format.underline) attributes.push(['style.underline', true]);
    if (format.font === 'mono') attributes.push(['style.font', 'mono']);
  }
  return attributes;
}

function edgeAttributes(edge: ExportEdge): Style {
  const attributes: Style = [];
  const stroke = lookPaint(edge.look?.stroke) ?? (edge.color && edge.color !== 'default' ? BOARD_PALETTE[edge.color].stroke : null);
  if (edge.dashed || edge.look?.dash) attributes.push(['style.stroke-dash', 3]);
  if (stroke) attributes.push(['style.stroke', stroke]);
  const font = exact(edge.look?.text);
  if (font) attributes.push(['style.font-color', font]);
  return attributes;
}

/** Valeur d'un réglage : une couleur entre guillemets (`#` ouvrirait un commentaire), le reste tel quel. */
const value = (raw: string | number | boolean): string => (typeof raw === 'string' && raw.startsWith('#') ? d2String(raw) : String(raw));

/**
 * Déclaration d'un nœud, d'un lien ou d'une section : `tête: "libellé"`, puis ses réglages, sur la ligne s'il n'y en a
 * qu'un, sinon dans un bloc ; `inside` remplit le bloc d'une section (ses nœuds), qui s'ouvre alors toujours.
 */
function declaration(head: string, label: string | null, attributes: Style, depth: number, inside?: () => string[]): string[] {
  const indent = '  '.repeat(depth);
  const text = label === null ? '' : ` ${d2String(label)}`;
  if (!inside && !attributes.length) return [`${indent}${head}${label === null ? '' : `:${text}`}`];
  if (!inside && attributes.length === 1) {
    const [name, raw] = attributes[0]!;
    return [`${indent}${head}:${text} { ${name}: ${value(raw)} }`];
  }
  return [`${indent}${head}:${text} {`, ...attributes.map(([name, raw]) => `${indent}  ${name}: ${value(raw)}`), ...(inside?.() ?? []), `${indent}}`];
}

function d2Text(graph: ExportGraph): string {
  const block = (frame: string | null, depth: number): string[] =>
    graph
      .content(frame)
      .flatMap((item) =>
        item.type === 'frame'
          ? declaration(graph.key(item.id), item.title.trim(), nodeAttributes(item), depth, () => block(item.id, depth + 1))
          : declaration(graph.key(item.id), elementText(item).trim(), nodeAttributes(item), depth),
      );
  const lines = [`direction: ${graph.horizontal ? 'right' : 'down'}`, ...block(null, 0)];
  // Un lien vise un nœud par son chemin depuis la racine : `g1.n2`.
  const path = (id: string): string => [...graph.ancestors(id), id].map(graph.key).join('.');
  for (const edge of graph.edges) {
    const arrow = edge.arrowStart && edge.arrowEnd ? '<->' : edge.arrowEnd ? '->' : edge.arrowStart ? '<-' : '--';
    lines.push(...declaration(`${path(edge.from)} ${arrow} ${path(edge.to)}`, edge.label.trim() || null, edgeAttributes(edge), 0));
  }
  return lines.join('\n');
}

/**
 * Texte D2 d'éléments (ceux de `ids` s'il est donné) : formes, post-it, textes, nœuds de carte mentale et Fast Elements
 * deviennent des nœuds, les sections des conteneurs, les liens accrochés des flèches. Chaîne vide s'il n'y a aucun nœud.
 */
export function exportD2(elements: readonly BoardElement[], ids?: ReadonlySet<string>): string {
  const picked = (element: BoardElement): boolean => !ids || ids.has(element.id);
  const nodes = elements.filter((element): element is NodeElement => isNode(element) && picked(element));
  if (!nodes.length) return '';
  const frames = elements.filter((element): element is FrameElement => element.type === 'frame' && picked(element));
  const connectors = elements.filter((element): element is ConnectorElement => element.type === 'connector' && picked(element));
  return d2Text(exportGraph(nodes, frames, connectors));
}
