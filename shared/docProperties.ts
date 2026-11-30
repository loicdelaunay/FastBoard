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
 */

export type DocPropertyType =
  | 'text'
  | 'list'
  | 'number'
  | 'checkbox'
  | 'date'
  | 'datetime'
  | 'month'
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
  if (/^"(.*)"$/s.test(text)) return text.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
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

/** Lit le YAML simple des propriétés : `clé: valeur`, listes `[a, b]` ou `- a`, blocs `|` et `>`. */
export function parseProperties(yaml: string): Array<{ key: string; values: string[]; list: boolean }> {
  const rows: Array<{ key: string; values: string[]; list: boolean }> = [];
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
      continue;
    }
    const pair = /^([^\s#:][^:]*?)\s*:(?:[ \t]+(.*))?$/.exec(line);
    if (!pair) continue;
    const key = unquote(pair[1]!);
    const raw = stripComment(pair[2] ?? '').trim();
    // Texte sur plusieurs lignes : `|` garde les retours à la ligne, `>` les replie en espaces.
    if (/^[|>][+-]?$/.test(raw)) {
      const block: string[] = [];
      while (index + 1 < lines.length && (/^\s+\S/.test(lines[index + 1]!) || !lines[index + 1]!.trim())) block.push(lines[(index += 1)]!.trim());
      const text = raw.startsWith('|') ? block.join('\n').trim() : block.join(' ').replace(/\s+/g, ' ').trim();
      rows.push({ key, values: text ? [text] : [], list: false });
      continue;
    }
    const list = /^\[(.*)\]$/.exec(raw);
    rows.push({ key, values: list ? inlineList(list[1]!) : raw && raw !== '~' && raw !== 'null' ? [unquote(raw)] : [], list: Boolean(list) });
  }
  return rows;
}

const RESERVED: Record<string, DocPropertyType> = { tags: 'tags', tag: 'tags', aliases: 'aliases', alias: 'aliases', cssclasses: 'cssclasses', cssclass: 'cssclasses' };

/** Type d'une valeur seule, comme Obsidian le déduit (et quelques formes en plus). */
export function valueType(value: string): Exclude<DocPropertyType, 'list' | 'tags' | 'aliases' | 'cssclasses' | 'empty'> {
  const text = value.trim();
  if (/^(true|false)$/i.test(text)) return 'checkbox';
  if (/^-?\d+(?:[.,]\d+)?$/.test(text)) return 'number';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'date';
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(text)) return 'datetime';
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return 'month';
  if (/^(\d+(?:[.,]\d+)?)?\s*\/\s*(\d{1,2})$/.test(text)) return 'rating';
  if (/^https?:\/\/\S+$/i.test(text)) return 'url';
  if (/^\[\[[^\]]+\]\]$/.test(text)) return 'link';
  return 'text';
}

/** Propriétés en tête du texte (ou `null` sans bloc), et la fin du bloc. */
export function docProperties(text: string): { properties: DocProperty[]; end: number } | null {
  const match = FRONTMATTER.exec(text);
  if (!match) return null;
  const properties = parseProperties(match[1]!).map(({ key, values, list }): DocProperty => {
    const reserved = RESERVED[key.toLowerCase()];
    // Obsidian accepte aussi `tags: a, b` et `tags: #a #b`.
    if (reserved) return { key, type: reserved, values: values.flatMap((value) => value.split(reserved === 'tags' ? /[,\s]+/ : /,/)).map((value) => unquote(value).replace(/^#/, '')).filter(Boolean) };
    if (!values.length) return { key, type: 'empty', values };
    if (list || values.length > 1) return { key, type: 'list', values };
    return { key, type: valueType(values[0]!), values };
  });
  return { properties, end: match[0].length };
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ICONS: Record<DocPropertyType, string> = {
  text: 'pi pi-align-left',
  list: 'pi pi-list',
  number: 'pi pi-hashtag',
  checkbox: 'pi pi-check-square',
  date: 'pi pi-calendar',
  datetime: 'pi pi-clock',
  month: 'pi pi-calendar',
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

/** Tableau des propriétés, comme Obsidian : icône du type, clé, valeur(s) ; repliable (`<details>`). */
export function propertiesHtml(properties: readonly DocProperty[]): string {
  const rows = properties
    .map((property) => {
      const pills = property.type === 'list' || property.type === 'tags' || property.type === 'aliases' || property.type === 'cssclasses';
      const values =
        property.type === 'empty' || !property.values.length
          ? '<span class="md-prop-empty">—</span>'
          : pills
            ? property.values.map((value) => (property.type === 'list' ? `<span class="md-prop-pill">${inlineHtml(value)}</span>` : valueHtml(property.type, value))).join('')
            : valueHtml(property.type, property.values[0]!);
      return `<div class="md-property" data-type="${property.type}"><span class="md-property-key"><i class="${ICONS[property.type]}" aria-hidden="true"></i>${escapeHtml(property.key)}</span><span class="md-property-value">${values}</span></div>`;
    })
    .join('');
  return `<details class="md-properties" open><summary class="md-properties-head">Propriétés</summary><div class="md-properties-body">${rows}</div></details>`;
}

/** Remplace le bloc de propriétés en tête du texte par son tableau. */
export function renderProperties(text: string): string {
  const found = docProperties(text);
  if (!found) return text;
  return `${propertiesHtml(found.properties)}\n\n${text.slice(found.end)}`;
}
