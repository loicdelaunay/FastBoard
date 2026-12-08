import { BOARD_COLORS, TEXT_FONT_FAMILIES, type BoardColor, type ConnectorElement, type ElementLook, type ImageElement, type RichRun, type ShapeElement, type TextElement, type TextFormat } from '@shared/boards';
import { exactTextBox, type Rect } from '@shared/boardGeometry';
import { textPx } from './model';

/**
 * Dessin de l'apparence exacte d'un élément (diagrammes importés de draw.io) : couleurs, trait, rotation, miroirs et
 * texte mis en forme. Une couleur `default` prend celle du thème (fond, trait ou encre) ; absente, celle de la palette.
 */

type Css = Record<string, string | number | undefined>;

/** Police de draw.io par défaut. */
export const EXACT_FONT = 'Helvetica, Arial, sans-serif';

export function lookColor(value: string | undefined, role: 'fill' | 'stroke' | 'text'): string | undefined {
  if (value === undefined) return undefined;
  if (value === 'default') return role === 'fill' ? 'var(--board-default-fill)' : 'var(--board-default-text)';
  if (value === 'none') return role === 'fill' ? 'transparent' : 'none';
  return value;
}

/** Contour et fond d'une forme. */
export function bodyStyle(element: ShapeElement): Css {
  const look = element.look!;
  return {
    fill: lookColor(look.fill, 'fill') ?? (element.fill === 'solid' ? 'var(--el-fill)' : element.fill === 'outline' ? 'var(--board-canvas)' : 'transparent'),
    stroke: lookColor(look.stroke, 'stroke') ?? (element.fill === 'none' ? 'transparent' : 'var(--el-stroke)'),
    strokeWidth: look.width ?? 1.6,
    strokeDasharray: look.dash,
    // Le trait grossit avec le zoom, comme dans draw.io.
    vectorEffect: 'none',
    opacity: look.opacity,
  };
}

/** Rotation autour du centre de l'élément, à ajouter à un `transform` en coordonnées locales (0,0 = coin). */
export const localRotation = (element: { w: number; h: number; look?: ElementLook }): string => (element.look?.rotate ? ` rotate(${element.look.rotate} ${element.w / 2} ${element.h / 2})` : '');

/** Rotation autour du centre, pour un élément dessiné à ses coordonnées du tableau. */
export const worldRotation = (element: { x: number; y: number; w: number; h: number; look?: ElementLook }): string | undefined =>
  element.look?.rotate ? `rotate(${element.look.rotate} ${element.x + element.w / 2} ${element.y + element.h / 2})` : undefined;

/** Miroir de la forme (le texte reste à l'endroit), en coordonnées locales. */
export function flipTransform(w: number, h: number, look: ElementLook | undefined): string | undefined {
  if (!look?.flipH && !look?.flipV) return undefined;
  return `translate(${look.flipH ? w : 0},${look.flipV ? h : 0}) scale(${look.flipH ? -1 : 1},${look.flipV ? -1 : 1})`;
}

/** Zone du texte (coordonnées locales). */
export const exactBox = (element: ShapeElement | TextElement): Rect => exactTextBox(element.type === 'shape' ? element.shape : null, element.w, element.h, element.look!);

/**
 * Encre lisible sur un fond imposé (`#rrggbb`) : foncée sur un fond clair, claire sur un fond foncé — le texte « par
 * défaut » d'une forme violet pâle reste lisible en thème sombre.
 */
export function inkOn(fill: string | undefined): string | undefined {
  if (!fill || !/^#[0-9a-f]{6}$/i.test(fill)) return undefined;
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(fill.slice(at, at + 2), 16) / 255);
  const luminance = 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  return luminance > 0.5 ? '#0f172a' : '#f8fafc';
}

/** Texte : couleur, taille, graisse, alignements, retour à la ligne. */
export function textStyle(element: ShapeElement | TextElement): Css {
  const look = element.look!;
  const decorations = [look.underline ? 'underline' : ''].filter(Boolean).join(' ');
  return {
    color: (look.text === 'default' ? inkOn(look.fill) : undefined) ?? lookColor(look.text, 'text') ?? 'var(--el-text)',
    fontSize: `${look.fontSize ?? textPx(element.size)}px`,
    fontWeight: look.bold ? 700 : 400,
    fontStyle: look.italic ? 'italic' : undefined,
    textDecoration: decorations || undefined,
    textAlign: look.align ?? (element.type === 'text' ? element.align : 'center'),
    fontFamily: look.font ? `${look.font}, ${EXACT_FONT}` : EXACT_FONT,
    whiteSpace: look.nowrap ? 'pre' : 'pre-wrap',
    opacity: look.opacity,
    ...formatStyle(element.format),
  };
}

/** Couleur du texte choisie dans la barre « A » : une couleur de la palette (qui suit le thème) ou `#rrggbb`. */
export function formatColor(color: string): string {
  if (color === 'default') return 'var(--board-default-text)';
  return (BOARD_COLORS as readonly string[]).includes(color) ? `var(--board-${color as BoardColor}-stroke)` : color;
}

/** Style d'un texte mis en forme depuis la barre « A » (les réglages absents gardent ceux de l'élément). */
export function formatStyle(format: TextFormat | undefined): Css {
  if (!format) return {};
  const decorations = [format.underline ? 'underline' : '', format.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  const css: Css = {
    fontWeight: format.bold ? 700 : undefined,
    fontStyle: format.italic ? 'italic' : undefined,
    textDecoration: decorations || undefined,
    color: format.color ? formatColor(format.color) : undefined,
    fontSize: format.size ? `${format.size}px` : undefined,
    fontFamily: format.font ? TEXT_FONT_FAMILIES[format.font] : undefined,
    textAlign: format.align,
    justifyContent: format.align ? { left: 'flex-start', center: 'center', right: 'flex-end' }[format.align] : undefined,
  };
  return Object.fromEntries(Object.entries(css).filter(([, value]) => value !== undefined));
}

/** Un morceau de texte enrichi. */
export function runStyle(run: RichRun): Css {
  const decorations = [run.u ? 'underline' : '', run.s ? 'line-through' : ''].filter(Boolean).join(' ');
  return {
    fontWeight: run.b ? 700 : undefined,
    fontStyle: run.i ? 'italic' : undefined,
    textDecoration: decorations || undefined,
    color: run.c,
    fontSize: run.z ? `${run.z}px` : undefined,
    fontFamily: run.f ? `${run.f}, ${EXACT_FONT}` : undefined,
  };
}

/** Image : rotation, miroirs, transparence ; étirée ou non. */
export const imageFit = (element: ImageElement): string => (element.look?.stretch ? 'none' : 'xMidYMid meet');

export function imageTransform(element: ImageElement): string | undefined {
  const parts = [worldRotation(element)];
  const look = element.look;
  if (look?.flipH || look?.flipV) parts.push(`translate(${look.flipH ? element.x * 2 + element.w : 0},${look.flipV ? element.y * 2 + element.h : 0}) scale(${look.flipH ? -1 : 1},${look.flipV ? -1 : 1})`);
  const transform = parts.filter(Boolean).join(' ');
  return transform || undefined;
}

/** Trait d'un lien à l'apparence exacte. */
export function connectorLineStyle(connector: ConnectorElement, line: number): Css {
  const look = connector.look;
  if (!look) return {};
  return { stroke: lookColor(look.stroke, 'stroke'), strokeWidth: line, strokeDasharray: look.dash, vectorEffect: 'none' };
}

export const connectorHeadStyle = (connector: ConnectorElement): Css => (connector.look?.stroke ? { fill: lookColor(connector.look.stroke, 'stroke') } : {});
