/**
 * Dates et heures d'une propriété selon un format : un gabarit à remplir (`date: YYYY-MM`, `rdv: DD/MM/YYYY HH:mm`,
 * `heure: HH:mm`) ou une valeur déjà écrite dans un format connu (`30/11/2026`). Le sélecteur proposé suit le format
 * (jour, mois, date et heure, heure), et la valeur choisie est réécrite dans ce même format.
 */

export type DateKind = 'date' | 'month' | 'datetime' | 'time';

export interface DateParts {
  year?: number;
  month?: number;
  day?: number;
  hour?: number;
  minute?: number;
  second?: number;
}

export interface DateField {
  /** Format, en jetons : YYYY, MM, DD, HH, mm, ss (et séparateurs). */
  format: string;
  kind: DateKind;
  /** Valeur lue ; `null` : gabarit encore à remplir. */
  parts: DateParts | null;
}

const TOKENS = /YYYY|MM|DD|HH|mm|ss/g;
const TEMPLATE = /^(?:YYYY|MM|DD|HH|mm|ss|[-/. :T]){2,}$/;

/** Formats reconnus pour une valeur déjà remplie, du plus précis au plus simple. */
const KNOWN_FORMATS = [
  'YYYY-MM-DDTHH:mm:ss',
  'YYYY-MM-DDTHH:mm',
  'YYYY-MM-DD HH:mm',
  'YYYY-MM-DD',
  'YYYY-MM',
  'DD/MM/YYYY HH:mm',
  'DD/MM/YYYY',
  'DD-MM-YYYY',
  'DD.MM.YYYY',
  'YYYY/MM/DD',
  'MM/YYYY',
  'HH:mm:ss',
  'HH:mm',
];

function kindOf(format: string): DateKind | null {
  const has = (token: string) => format.includes(token);
  if (has('YYYY') && has('MM') && has('DD') && has('HH')) return 'datetime';
  if (has('YYYY') && has('MM') && has('DD')) return 'date';
  if (has('YYYY') && has('MM') && !has('DD')) return 'month';
  if (has('HH') && has('mm') && !has('YYYY') && !has('DD')) return 'time';
  return null;
}

/** Le texte est un gabarit de date (`YYYY-MM`, `DD/MM/YYYY`, `HH:mm`…) que le sélecteur sait remplir. */
export function isDateTemplate(value: string): boolean {
  const text = value.trim();
  return TEMPLATE.test(text) && kindOf(text) !== null && text.replace(TOKENS, '').length < text.length;
}

function regexOf(format: string): RegExp {
  const escaped = format.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/YYYY/g, '(?<year>\\d{4})').replace(/MM/g, '(?<month>\\d{2})').replace(/DD/g, '(?<day>\\d{2})').replace(/HH/g, '(?<hour>\\d{2})').replace(/mm/g, '(?<minute>\\d{2})').replace(/ss/g, '(?<second>\\d{2})')}$`);
}

/** Lit une valeur écrite dans `format` (ou `null` si elle n'y correspond pas, ou n'est pas une date valide). */
export function parseWithFormat(value: string, format: string): DateParts | null {
  const groups = regexOf(format).exec(value.trim())?.groups;
  if (!groups) return null;
  const parts: DateParts = {};
  for (const [name, raw] of Object.entries(groups)) parts[name as keyof DateParts] = Number(raw);
  if (parts.month !== undefined && (parts.month < 1 || parts.month > 12)) return null;
  if (parts.day !== undefined && (parts.day < 1 || parts.day > 31)) return null;
  if (parts.hour !== undefined && parts.hour > 23) return null;
  if (parts.minute !== undefined && parts.minute > 59) return null;
  return parts;
}

const pad = (value: number | undefined, size = 2): string => String(value ?? 0).padStart(size, '0');

/** Écrit des parties de date dans `format`. */
export function formatWith(parts: DateParts, format: string): string {
  return format.replace(TOKENS, (token) => {
    switch (token) {
      case 'YYYY':
        return pad(parts.year, 4);
      case 'MM':
        return pad(parts.month);
      case 'DD':
        return pad(parts.day);
      case 'HH':
        return pad(parts.hour);
      case 'mm':
        return pad(parts.minute);
      default:
        return pad(parts.second);
    }
  });
}

/** Date ou heure d'une valeur de propriété : gabarit à remplir, ou valeur dans un format connu ; sinon `null`. */
export function dateField(value: string): DateField | null {
  const text = value.trim();
  if (!text) return null;
  if (isDateTemplate(text)) return { format: text, kind: kindOf(text)!, parts: null };
  for (const format of KNOWN_FORMATS) {
    const parts = parseWithFormat(text, format);
    if (parts) return { format, kind: kindOf(format)!, parts };
  }
  return null;
}

/** Valeur du sélecteur du navigateur (`<input type=date|month|datetime-local|time>`) pour ces parties. */
export function pickerValue(kind: DateKind, parts: DateParts | null): string {
  if (!parts) return '';
  if (kind === 'date') return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}`;
  if (kind === 'month') return `${pad(parts.year, 4)}-${pad(parts.month)}`;
  if (kind === 'time') return `${pad(parts.hour)}:${pad(parts.minute)}`;
  return `${pad(parts.year, 4)}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** Parties lues dans la valeur d'un sélecteur du navigateur. */
export function fromPicker(kind: DateKind, value: string): DateParts | null {
  if (!value) return null;
  const formats: Record<DateKind, string> = { date: 'YYYY-MM-DD', month: 'YYYY-MM', time: 'HH:mm', datetime: 'YYYY-MM-DDTHH:mm' };
  return parseWithFormat(value.slice(0, kind === 'datetime' ? 16 : value.length), formats[kind]);
}

/** Type d'input du navigateur pour un genre de date. */
export const PICKER_INPUT: Record<DateKind, string> = { date: 'date', month: 'month', datetime: 'datetime-local', time: 'time' };
