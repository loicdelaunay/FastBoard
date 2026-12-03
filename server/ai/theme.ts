import { randomUUID } from 'node:crypto';
import { FONT_CHOICES, SURFACE_PALETTES, THEME_COLORS, THEME_PRESETS, isHexColor, normalizeCustomTheme, type CustomThemeDef, type ThemeColorKey } from '../../shared/themes.ts';
import type { AppContext } from '../context.ts';
import type { AuthUser } from '../services/access.ts';
import { AiError, chatCompletion } from './agent.ts';
import { aiConfig, resolveModel } from './settings.ts';

/**
 * Thème personnalisé proposé par l'IA d'après une description (« sombre, tons forêt, titres à empattement »), ou
 * retouche du thème en cours d'édition. Rien n'est enregistré : la personne voit l'aperçu dans l'éditeur, ajuste et
 * enregistre elle-même. Le thème est validé comme un thème importé, et ses contrastes sont corrigés au besoin.
 */
export async function generateTheme(ctx: AppContext, user: AuthUser, input: { description: string; theme?: unknown; model?: string }, signal?: AbortSignal): Promise<CustomThemeDef> {
  const config = aiConfig(ctx);
  if (!config) throw new AiError("L'assistant IA est désactivé.");
  const resolved = resolveModel(config, input.model);
  if (!resolved) throw new AiError("Aucun modèle d'IA n'est proposé.");
  const { endpoint, model } = resolved;
  const current = input.theme === undefined ? null : normalizeCustomTheme(input.theme, 'custom-actuel');
  const messages = [
    { role: 'system', content: themePrompt() },
    {
      role: 'user',
      content: current
        ? `Thème actuel, à retoucher selon la demande (garde ce qu'elle ne concerne pas) :\n${JSON.stringify(withoutId(current))}\n\nDemande : ${input.description}`
        : `Demande : ${input.description}`,
    },
  ];
  const started = Date.now();
  const reply = await chatCompletion(endpoint, model.id, { messages }, signal);
  const text = typeof reply.content === 'string' ? reply.content : '';
  const theme = normalizeCustomTheme(parseObject(text), `custom-${randomUUID().replace(/-/g, '').slice(0, 12)}`);
  if (!theme) throw new AiError("L'IA n'a pas renvoyé de thème lisible : reformulez la demande ou réessayez.");
  if (!theme.label || theme.label === 'Mon thème') theme.label = current?.label || input.description.trim().slice(0, 40);
  readable(theme);
  ctx.logger.info('ai', 'Assistant IA : thème proposé', { provider: endpoint.name, model: model.id, refine: Boolean(current), ms: Date.now() - started }, user.id);
  return theme;
}

const withoutId = ({ id: _id, ...rest }: CustomThemeDef): Omit<CustomThemeDef, 'id'> => rest;

function themePrompt(): string {
  const colors = THEME_COLORS.map((entry) => `${entry.key} (${entry.label})`).join(', ');
  const fonts = FONT_CHOICES.map((font) => `${font.value}`).join(' | ');
  return [
    "Tu crées des thèmes de couleurs pour FastBoard, une application web de suivi de projet et de documentation. Réponds uniquement par un objet JSON, sans texte autour.",
    'Format : {"label": nom court (40 caractères au plus, dans la langue de la demande), "mode": "light" ou "dark", "preset": un style de composants parmi ' +
      THEME_PRESETS.join(', ') +
      ', "primary": couleur principale "#rrggbb" (boutons, liens, sélection), "surface": palette de gris parmi ' +
      SURFACE_PALETTES.join(', ') +
      ' ou une teinte "#rrggbb" dont sont tirés les fonds et bordures, "colors": {clé: "#rrggbb"} pour les couleurs à régler une à une (les autres viennent du mode et de la surface), "fonts": {"body", "heading", "mono", "doc"} : piles de polices CSS, ou "" pour garder la police par défaut}.',
    `Clés de "colors" : ${colors}.`,
    `Polices disponibles partout : ${fonts}. Tu peux nommer une autre police répandue, toujours suivie d'une police générique (sans-serif, serif ou monospace).`,
    'Règles : le texte doit rester très lisible (contraste d’au moins 4.5:1 entre "text" et "background" ou "panel", et entre "mdText" et "panel") ; en mode "dark" les fonds sont sombres, en mode "light" ils sont clairs ; "panel" (cartes) se distingue légèrement de "background" ; reste harmonieux (3 ou 4 teintes au plus).',
    "Règle seulement les couleurs utiles à l'effet demandé ; pour une simple ambiance, primary, surface et quelques couleurs de fond suffisent.",
  ].join('\n');
}

/** Le premier objet JSON de la réponse (le modèle a pu l'entourer d'un bloc de code ou d'une phrase). */
function parseObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const INK = { light: '#0f172a', dark: '#f1f5f9' };

/**
 * Garde-fous de lisibilité : le mode suit la clarté du fond choisi, et un texte trop peu contrasté sur son fond est
 * remplacé par un texte presque noir ou presque blanc.
 */
export function readable(theme: CustomThemeDef): void {
  const colors = theme.colors;
  if (colors.background) theme.mode = luminance(colors.background) < 0.18 ? 'dark' : 'light';
  const pairs: Array<[ThemeColorKey, ThemeColorKey[]]> = [
    ['text', ['background', 'panel']],
    ['muted', ['panel']],
    ['mdText', ['panel', 'background']],
  ];
  for (const [ink, grounds] of pairs) {
    const ground = grounds.map((key) => colors[key]).find(isHexColor);
    const value = colors[ink];
    if (!ground || !value) continue;
    const needed = ink === 'muted' ? 3 : 4.5;
    if (contrast(value, ground) < needed) {
      colors[ink] = contrast(INK.light, ground) >= contrast(INK.dark, ground) ? INK.light : INK.dark;
    }
  }
}
