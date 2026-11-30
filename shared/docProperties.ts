import { dateField, isDateTemplate } from './dateTemplates.ts';
/**
 * Propriétés d'une note, comme dans Obsidian : un bloc YAML en tête, entre deux lignes `---`.
 *
 *     ---
 *     type: entretien
 *     date: 2026-11-30
 *     score: 4/5
 *     tags: [rh, recrutement]
 *     ---
 *
 * Chaque valeur prend un type, comme dans Obsidian : texte, liste, nombre, case à cocher, date, date et heure, plus les
 * propriétés réservées `tags`, `aliases` et `cssclasses`. FastBoard en reconnaît quelques autres : mois (`2026-11`),
 * note sur un barème (`4/5`, `/5` à remplir), adresse web, lien vers une note (`[[Note]]`), personne mentionnée.
 * Les propriétés s'affichent en tableau en tête de note, repliable ; le texte reste le YAML, éditable tel quel.
 *
 * FastBoard accepte aussi d'autres blocs de propriétés plus bas dans la note (plusieurs entretiens dans une même page,
 * par exemple) : une ligne `---` après une ligne vide, des lignes `clé: valeur` seulement, puis `---`. Obsidian, lui, n'en
 * lit qu'un, en tête ; ailleurs, il y verrait des traits de séparation.
 */

export type DocPropertyType =
  | 'text'
  | 'list'
  | 'number'
  | 'checkbox'
  | 'date'
  | 'datetime'
  | 'month'
  | 'time'
  | 'rating'
  | 'url'
  | 'link'
  | 'tags'
  | 'aliases'
  | 'cssclasses'
  | 'empty';

export interface DocProperty {
  key: string;
  type: DocPropertyType;
  /** Valeurs, guillemets retirés (une seule, sauf pour une liste). */
  values: string[];
  /**
   * Composant Meta Bind qui affiche et modifie la valeur (`INPUT[slider(maxValue(10))]`, sans la propriété liée) : il
   * s'écrit en commentaire au bout de la ligne de la propriété (`note: 6 # INPUT[slider(maxValue(10))]`), qu'Obsidian
   * ignore.
   */
  component?: string;
}

/** Bloc de propriétés en tête du texte : `---`, le YAML, `---`. `end` : fin du bloc (saut de ligne compris). */
export const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n?---[ \t]*(?:\r?\n|$)/;

/** Propriétés qu'Obsidian (et FastBoard) proposent d'emblée, avec leur type. */
export const KNOWN_PROPERTIES: ReadonlyArray<{ key: string; type: DocPropertyType }> = [
  { key: 'tags', type: 'tags' },
  { key: 'aliases', type: 'aliases' },
  { key: 'cssclasses', type: 'cssclasses' },
  { key: 'type', type: 'text' },
  { key: 'status', type: 'text' },
  { key: 'date', type: 'date' },
  { key: 'created', type: 'datetime' },
  { key: 'updated', type: 'datetime' },
  { key: 'author', type: 'text' },
  { key: 'description', type: 'text' },
  { key: 'source', type: 'url' },
  { key: 'url', type: 'url' },
  { key: 'score', type: 'rating' },
  { key: 'priority', type: 'number' },
  { key: 'done', type: 'checkbox' },
  { key: 'related', type: 'list' },
  { key: 'publish', type: 'checkbox' },
  { key: 'permalink', type: 'text' },
];

const unquote = (value: string): string => {
  const text = value.trim();
  if (/^"(.*)"$/s.test(text)) return text.slice(1, -1).replace(/\\(["\\n])/g, (_all, char: string) => (char === 'n' ? '\n' : char));
  if (/^'(.*)'$/s.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  return text;
};

/** `[a, "b, c", d]` → les éléments, en respectant les guillemets. */
function inlineList(body: string): string[] {
  const items: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const char of body) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
      current += char;
    } else if (char === ',') {
      items.push(current);
      current = '';
    } else current += char;
  }
  items.push(current);
  return items.map(unquote).filter((item) => item !== '');
}

/** Valeur d'une ligne, sans un commentaire final (` # …` hors guillemets). */
const stripComment = (value: string): string => (/^["']/.test(value.trim()) ? value : value.replace(/\s+#.*$/, ''));

/** Commentaire final d'une ligne de propriété qui porte un composant (` # INPUT[…]`), même après une valeur entre guillemets. */
const COMPONENT_COMMENT = /(?:^|\s+)#\s*(INPUT\[.*\])\s*$/;

/** Sépare la valeur d'une ligne et le composant écrit en commentaire au bout. */
export function splitComponent(raw: string): { value: string; component?: string } {
  const found = COMPONENT_COMMENT.exec(raw);
  return found ? { value: raw.slice(0, found.index), component: found[1]! } : { value: raw };
}

/** Le composant d'une propriété, relié à elle : `INPUT[slider(maxValue(10))]` → `INPUT[slider(maxValue(10)):note]`. */
export function boundComponent(component: string, key: string): string {
  const declaration = component.trim().replace(/^INPUT\[/, '').replace(/\]$/, '');
  return `INPUT[${declaration}:${key}]`;
}

/** Une propriété lue dans le YAML, avec ses lignes (`start` à `end`, comprises, comptées depuis 0 dans le YAML). */
export interface PropertyRow {
  key: string;
  values: string[];
  list: boolean;
  start: number;
  end: number;
  /** Composant écrit en commentaire sur la ligne de la propriété. */
  component?: string;
}

/** Lit le YAML simple des propriétés : `clé: valeur`, listes `[a, b]` ou `- a`, blocs `|` et `>`. */
export function parseProperties(yaml: string): PropertyRow[] {
  const rows: PropertyRow[] = [];
  const lines = yaml.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const item = /^\s*-\s*(.*)$/.exec(line);
    if (item && rows.length) {
      const last = rows.at(-1)!;
      last.list = true;
      const value = unquote(stripComment(item[1]!));
      if (value) last.values.push(value);
      last.end = index;
      continue;
    }
    // Clé simple, ou entre guillemets (elle peut alors contenir « : »).
    const pair = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#:"'][^:]*?)\s*:(?:[ \t]+(.*))?$/.exec(line);
    if (!pair) continue;
    const key = unquote(pair[1]!);
    const { value: rest, component } = splitComponent(pair[2] ?? '');
    const raw = stripComment(rest).trim();
    const extra = component ? { component } : {};
    // Texte sur plusieurs lignes : `|` garde les retours à la ligne, `>` les replie en espaces.
    if (/^[|>][+-]?$/.test(raw)) {
      const start = index;
      const block: string[] = [];
      while (index + 1 < lines.length && (/^\s+\S/.test(lines[index + 1]!) || !lines[index + 1]!.trim())) block.push(lines[(index += 1)]!.trim());
      const text = raw.startsWith('|') ? block.join('\n').trim() : block.join(' ').replace(/\s+/g, ' ').trim();
      rows.push({ key, values: text ? [text] : [], list: false, start, end: index, ...extra });
      continue;
    }
    const list = /^\[(.*)\]$/.exec(raw);
    rows.push({ key, values: list ? inlineList(list[1]!) : raw && raw !== '~' && raw !== 'null' ? [unquote(raw)] : [], list: Boolean(list), start: index, end: index, ...extra });
  }
  return rows;
}

const RESERVED: Record<string, DocPropertyType> = { tags: 'tags', tag: 'tags', aliases: 'aliases', alias: 'aliases', cssclasses: 'cssclasses', cssclass: 'cssclasses' };

/** Type d'une valeur seule, comme Obsidian le déduit (et quelques formes en plus). */
export function valueType(value: string): Exclude<DocPropertyType, 'list' | 'tags' | 'aliases' | 'cssclasses' | 'empty'> {
  // Date ou heure dans un autre format (30/11/2026, 14:30), ou gabarit à remplir (YYYY-MM, DD/MM/YYYY, HH:mm).
  const dated = (): DocPropertyType | null => dateField(value)?.kind ?? null;
  const text = value.trim();
  if (/^(true|false)$/i.test(text)) return 'checkbox';
  if (/^-?\d+(?:[.,]\d+)?$/.test(text)) return 'number';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'date';
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(text)) return 'datetime';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return 'month';
  if (/^(\d+(?:[.,]\d+)?)?\s*\/\s*(\d{1,2})$/.test(text)) return 'rating';
  const date = dated();
  if (date) return date as 'date' | 'month' | 'datetime' | 'time';
  if (/^https?:\/\/\S+$/i.test(text)) return 'url';
  if (/^\[\[[^\]]+\]\]$/.test(text)) return 'link';
  return 'text';
}

/** Type et valeurs d'une propriété lue. */
export function typedProperty(row: Pick<PropertyRow, 'key' | 'values' | 'list' | 'component'>): DocProperty {
  const property = basicProperty(row);
  return row.component && !RESERVED[row.key.toLowerCase()] ? { ...property, component: row.component } : property;
}

function basicProperty({ key, values, list }: Pick<PropertyRow, 'key' | 'values' | 'list'>): DocProperty {
  const reserved = RESERVED[key.toLowerCase()];
  // Obsidian accepte aussi `tags: a, b` et `tags: #a #b`.
  if (reserved) return { key, type: reserved, values: values.flatMap((value) => value.split(reserved === 'tags' ? /[,\s]+/ : /,/)).map((value) => unquote(value).replace(/^#/, '')).filter(Boolean) };
  if (!values.length) return { key, type: list ? 'list' : 'empty', values };
  if (list || values.length > 1) return { key, type: 'list', values };
  return { key, type: valueType(values[0]!), values };
}

/** Propriétés en tête du texte (ou `null` sans bloc), et la fin du bloc. */
export function docProperties(text: string): { properties: DocProperty[]; end: number } | null {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  return { properties: parseProperties(match[1]!).map(typedProperty), end: match[0].length };
}

/** Bloc de propriétés dans le texte : de sa première ligne `---` à la fin de la dernière (saut de ligne exclu). */
export interface PropertyBlock {
  from: number;
  to: number;
  /** Le YAML, entre les deux lignes `---`. */
  yaml: string;
  /** Bloc en tête de note : les propriétés de la note, au sens d'Obsidian. */
  head: boolean;
}

const FENCE_LINE = /^---[ \t]*$/;
/** Ligne de propriété d'un bloc placé dans la note : `clé: valeur` (pas une adresse `https://…`), élément `- x` ou suite indentée. */
const KEY_LINE = /^[^\s#:>|`*-][^:\n]{0,80}:(?:[ \t]|$)/;
const MORE_LINE = /^(?:\s+-\s|\s+\S|-\s)/;
const BODY_BLOCK_MAX = 200;

/** Tous les blocs de propriétés : celui de tête, puis ceux placés plus bas (hors des blocs de code). */
export function propertyBlocks(text: string): PropertyBlock[] {
  const blocks: PropertyBlock[] = [];
  const head = FRONTMATTER.exec(text);
  let start = 0;
  if (head) {
    const end = head[0].replace(/\r?\n$/, '').length;
    blocks.push({ from: 0, to: end, yaml: head[1]!, head: true });
    start = head[0].length;
  }
  const lines: Array<{ from: number; text: string }> = [];
  for (let offset = start; offset <= text.length; ) {
    const newline = text.indexOf('\n', offset);
    const end = newline < 0 ? text.length : newline;
    lines.push({ from: offset, text: text.slice(offset, end).replace(/\r$/, '') });
    if (newline < 0) break;
    offset = newline + 1;
  }
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.text;
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length)) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    if (!FENCE_LINE.test(line)) continue;
    // Après une ligne vide (ou en tête, sans bloc de tête) : sinon « --- » souligne un titre.
    if (index > 0 ? lines[index - 1]!.text.trim() !== '' : start !== 0 || head !== null) continue;
    if (!KEY_LINE.test(lines[index + 1]?.text ?? '')) continue;
    let close = -1;
    for (let next = index + 1; next < lines.length && next <= index + BODY_BLOCK_MAX; next += 1) {
      const inner = lines[next]!.text;
      if (FENCE_LINE.test(inner)) {
        close = next;
        break;
      }
      if (!KEY_LINE.test(inner) && !MORE_LINE.test(inner)) break;
    }
    if (close < 0) continue;
    const from = lines[index]!.from;
    const to = lines[close]!.from + lines[close]!.text.length;
    blocks.push({ from, to, yaml: lines.slice(index + 1, close).map((entry) => entry.text).join('\n'), head: false });
    index = close;
  }
  return blocks;
}

const KEY_NEEDS_QUOTES = /^[\s\-?:,[\]{}#&*!|>'"%@`]|:|\s$|^$/;
const VALUE_NEEDS_QUOTES = /^[\s\-?:,[\]{}#&*!|>'"%@`]|: | #|\s$|^(?:~|null)$/i;
const quoted = (value: string): string => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const yamlKey = (key: string): string => (KEY_NEEDS_QUOTES.test(key) ? quoted(key) : key);
const yamlValue = (value: string): string => (VALUE_NEEDS_QUOTES.test(value) ? quoted(value) : value);

/** Lignes YAML d'une propriété, comme Obsidian les écrit (listes en `- élément`, texte sur plusieurs lignes en `|`). */
export function propertyYaml(key: string, type: DocPropertyType, values: readonly string[], component?: string): string[] {
  const lines = yamlLines(key, type, values);
  // Le composant, en commentaire au bout de la ligne de la propriété.
  if (component?.trim()) lines[0] = `${lines[0]} # ${component.trim()}`;
  return lines;
}

function yamlLines(key: string, type: DocPropertyType, values: readonly string[]): string[] {
  const name = yamlKey(key.trim() || 'propriété');
  const kept = values.map((value) => value.trim()).filter(Boolean);
  if (type === 'list' || type === 'tags' || type === 'aliases' || type === 'cssclasses') return [`${name}:`, ...kept.map((value) => `  - ${yamlValue(value)}`)];
  const value = values[0] ?? '';
  if (type === 'checkbox') return [`${name}: ${/^true$/i.test(value.trim()) ? 'true' : 'false'}`];
  if (!value.trim()) return [`${name}:`];
  if (value.includes('\n')) return [`${name}: |`, ...value.split('\n').map((line) => `  ${line}`)];
  return [`${name}: ${yamlValue(value.trim())}`];
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const PROPERTY_ICONS: Record<DocPropertyType, string> = {
  text: 'pi pi-align-left',
  list: 'pi pi-list',
  number: 'pi pi-hashtag',
  checkbox: 'pi pi-check-square',
  date: 'pi pi-calendar',
  datetime: 'pi pi-clock',
  month: 'pi pi-calendar',
  time: 'pi pi-clock',
  rating: 'pi pi-star',
  url: 'pi pi-globe',
  link: 'pi pi-file',
  tags: 'pi pi-tags',
  aliases: 'pi pi-directions',
  cssclasses: 'pi pi-palette',
  empty: 'pi pi-align-left',
};

/** `[[Note|alias]]` → lien vers la note (le rendu le relie à l'espace) ; adresses web cliquables ; le reste échappé. */
function inlineHtml(text: string): string {
  return text
    .split(/(\[\[[^\]\n]+\]\]|https?:\/\/[^\s<>"]+)/g)
    .map((part, index) => {
      if (index % 2 === 0) return escapeHtml(part);
      if (part.startsWith('[[')) {
        const [target = '', alias] = part.slice(2, -2).split('|');
        return `<a href="${escapeHtml(encodeURI(target.trim()))}" class="md-prop-link">${escapeHtml((alias ?? target).trim())}</a>`;
      }
      return `<a href="${escapeHtml(part)}" target="_blank" rel="noopener noreferrer">${escapeHtml(part)}</a>`;
    })
    .join('');
}

function ratingHtml(value: string): string {
  const match = /^(\d+(?:[.,]\d+)?)?\s*\/\s*(\d{1,2})$/.exec(value.trim())!;
  const max = Math.min(10, Number(match[2]));
  const score = match[1] === undefined ? null : Number(match[1].replace(',', '.'));
  const stars = Array.from({ length: max }, (_, index) => `<i class="pi ${score !== null && index + 0.5 < score ? 'pi-star-fill' : score !== null && index < score ? 'pi-star-half-fill' : 'pi-star'}"></i>`).join('');
  return `<span class="md-prop-rating" title="${escapeHtml(value.trim())}">${stars}<span class="md-prop-rating-text">${score === null ? '—' : escapeHtml(match[1]!)} / ${max}</span></span>`;
}

function valueHtml(type: DocPropertyType, value: string): string {
  switch (type) {
    case 'checkbox':
      return `<input type="checkbox"${/^true$/i.test(value.trim()) ? ' checked' : ''} tabindex="-1" data-readonly="1">`;
    case 'number':
      return `<span class="md-prop-number">${escapeHtml(value)}</span>`;
    case 'date':
    case 'datetime':
    case 'month':
    case 'time':
      // Gabarit à remplir (YYYY-MM…) : montré comme tel ; une date au format ISO est mise en forme à la lecture.
      if (isDateTemplate(value)) return `<span class="md-prop-template" title="À remplir">${escapeHtml(value.trim())}</span>`;
      if (type === 'time' || !/^\d{4}-\d{2}/.test(value.trim())) return `<span class="md-prop-date-text">${escapeHtml(value.trim())}</span>`;
      return `<time class="md-prop-date" datetime="${escapeHtml(value.trim())}" data-kind="${type}">${escapeHtml(value.trim())}</time>`;
    case 'rating':
      return ratingHtml(value);
    case 'tags':
      return `<span class="md-tag md-prop-pill">#${escapeHtml(value)}</span>`;
    case 'aliases':
    case 'cssclasses':
      return `<span class="md-prop-pill">${escapeHtml(value)}</span>`;
    default:
      return inlineHtml(value);
  }
}

/** Icône d'une propriété affichée par un composant, selon son type (les mêmes que dans « Insérer → Composant »). */
const COMPONENT_ICONS: Record<string, string> = {
  toggle: 'pi pi-power-off',
  text: 'pi pi-pencil',
  textArea: 'pi pi-align-left',
  number: 'pi pi-hashtag',
  slider: 'pi pi-sliders-h',
  progressBar: 'pi pi-chart-bar',
  inlineSelect: 'pi pi-chevron-circle-down',
  select: 'pi pi-list',
  multiSelect: 'pi pi-check-square',
  date: 'pi pi-calendar',
  time: 'pi pi-clock',
  inlineList: 'pi pi-tags',
};

/** Tableau des propriétés, comme Obsidian : icône du type, clé, valeur(s) ; repliable (`<details>`). */
export function propertiesHtml(properties: readonly DocProperty[], components = false): string {
  const rows = properties
    .map((property) => {
      // Un composant : son champ `INPUT[…]`, que l'affichage de la note rend actif (comme dans le texte).
      if (components && property.component) {
        return `<div class="md-property md-property-component" data-type="${property.type}"><span class="md-property-key"><i class="${COMPONENT_ICONS[/^INPUT\[(\w+)/.exec(property.component)?.[1] ?? ''] ?? 'pi pi-sliders-h'}" aria-hidden="true"></i>${escapeHtml(property.key)}</span><span class="md-property-value"><code>${escapeHtml(boundComponent(property.component, property.key))}</code></span></div>`;
      }
      const pills = property.type === 'list' || property.type === 'tags' || property.type === 'aliases' || property.type === 'cssclasses';
      const values =
        property.type === 'empty' || !property.values.length
          ? '<span class="md-prop-empty">—</span>'
          : pills
            ? property.values.map((value) => (property.type === 'list' ? `<span class="md-prop-pill">${inlineHtml(value)}</span>` : valueHtml(property.type, value))).join('')
            : valueHtml(property.type, property.values[0]!);
      return `<div class="md-property" data-type="${property.type}"><span class="md-property-key"><i class="${PROPERTY_ICONS[property.type]}" aria-hidden="true"></i>${escapeHtml(property.key)}</span><span class="md-property-value">${values}</span></div>`;
    })
    .join('');
  return `<details class="md-properties" open><summary class="md-properties-head">Propriétés</summary><div class="md-properties-body">${rows}</div></details>`;
}

/**
 * Remplace les blocs de propriétés par leur tableau : celui de tête, et ceux placés plus bas, qui gardent leur nombre de
 * lignes (les lignes suivantes ne se décalent pas).
 */
export function renderProperties(text: string): string {
  let result = text;
  for (const block of propertyBlocks(text).reverse()) {
    // Les composants ne s'affichent que dans le bloc de tête : c'est lui que lisent les champs de la note.
    const html = propertiesHtml(parseProperties(block.yaml).map(typedProperty), block.head);
    if (block.head) {
      const found = docProperties(result)!;
      result = `${html}\n\n${result.slice(found.end)}`;
    } else {
      const lines = text.slice(block.from, block.to).split('\n').length;
      result = `${result.slice(0, block.from)}${html}${'\n'.repeat(lines - 1)}${result.slice(block.to)}`;
    }
  }
  return result;
}
