import { docProperties, FRONTMATTER, parseProperties, propertyYaml, typedProperty, valueType, type DocProperty, type DocPropertyType } from './docProperties.ts';

/**
 * Champs liés aux propriétés, comme le module Meta Bind d'Obsidian (même syntaxe, pour qu'un coffre s'ouvre tel quel) :
 *
 * - `` `INPUT[toggle:fait]` `` : un champ (interrupteur, texte, nombre, curseur, liste déroulante, date…) qui lit et écrit
 *   la propriété `fait` du bloc `---` en tête de note ;
 * - `` `VIEW[{prix} * {quantité}]` `` : une valeur calculée d'après les propriétés (`[text]` pour un simple texte) ;
 * - un bloc ```` ```meta-bind ```` qui contient un champ, et un bloc ```` ```meta-bind-button ```` : un bouton dont les
 *   actions changent des propriétés (`updateMetadata`) ou ouvrent un lien (`open`).
 */

export const META_BIND_INPUT_TYPES = [
  'toggle',
  'text',
  'textArea',
  'number',
  'slider',
  'inlineSelect',
  'select',
  'multiSelect',
  'suggester',
  'date',
  'datePicker',
  'time',
  'progressBar',
  'list',
  'inlineList',
  'editor',
] as const;
export type MetaBindInputType = (typeof META_BIND_INPUT_TYPES)[number];

export interface MetaBindArgument {
  name: string;
  values: string[];
}

export interface MetaBindInput {
  kind: 'input';
  type: string;
  args: MetaBindArgument[];
  /** Propriété liée (`null` : champ libre, rien n'est enregistré). */
  target: string | null;
  /** Le type n'est pas (encore) pris en charge par FastBoard. */
  unsupported: boolean;
}

export interface MetaBindView {
  kind: 'view';
  template: string;
  render: 'math' | 'text' | 'markdown' | 'link';
}

export type MetaBindField = MetaBindInput | MetaBindView;

/** Découpe aux virgules (ou autre séparateur) de premier niveau, hors parenthèses et guillemets. */
function splitTop(text: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (const char of text) {
    if (quote) {
      current += char;
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
    else if (char === separator && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts;
}

const unquote = (text: string): string => {
  const value = text.trim();
  return /^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value;
};

/** `nom(a, b)` → { nom, [a, b] } ; `nom` seul → { nom, [] }. */
function parseCall(text: string): { name: string; values: string[] } | null {
  const match = /^\s*([A-Za-z][\w-]*)\s*(?:\(([\s\S]*)\))?\s*$/.exec(text);
  if (!match) return null;
  return { name: match[1]!, values: match[2] === undefined ? [] : splitTop(match[2], ',').map(unquote).filter((value) => value !== '') };
}

/** Contenu entre crochets à partir de `start` (le `[` ouvrant), en respectant les crochets imbriqués ; et la fin. */
function bracketed(text: string, start: number): { body: string; end: number } | null {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;
      if (depth === 0) return { body: text.slice(start + 1, index), end: index + 1 };
    }
  }
  return null;
}

/** Lit un champ Meta Bind écrit seul (`INPUT[…]` ou `VIEW[…][…]`), ou `null`. */
export function parseMetaBind(source: string): MetaBindField | null {
  const text = source.trim();
  if (text.startsWith('INPUT[')) {
    const found = bracketed(text, 5);
    if (!found || text.slice(found.end).trim()) return null;
    const parts = splitTop(found.body, ':');
    const declaration = parts[0]!.trim();
    const target = parts.length > 1 ? parts.slice(1).join(':').trim() || null : null;
    const call = parseCall(declaration);
    if (!call) return null;
    const args = call.values.map(parseCall).filter((arg): arg is MetaBindArgument => arg !== null);
    return { kind: 'input', type: call.name, args, target, unsupported: !(META_BIND_INPUT_TYPES as readonly string[]).includes(call.name) };
  }
  if (text.startsWith('VIEW[')) {
    const found = bracketed(text, 4);
    if (!found) return null;
    const rest = text.slice(found.end).trim();
    const kind = rest ? /^\[(\w+)\]$/.exec(rest)?.[1] : 'math';
    if (!kind) return null;
    const render = kind === 'text' || kind === 'markdown' || kind === 'link' ? kind : 'math';
    return { kind: 'view', template: found.body, render };
  }
  return null;
}

/** Valeur d'un argument (`minValue(0)` → '0'), ou celle par défaut. */
export function argument(field: MetaBindInput, name: string, fallback = ''): string {
  return field.args.find((arg) => arg.name === name)?.values[0] ?? fallback;
}

/** Options d'une liste déroulante : `option(valeur)` ou `option(valeur, libellé)`. */
export function options(field: MetaBindInput): Array<{ value: string; label: string }> {
  return field.args.filter((arg) => arg.name === 'option' && arg.values.length).map((arg) => ({ value: arg.values[0]!, label: arg.values[1] ?? arg.values[0]! }));
}

// --- Valeurs ------------------------------------------------------------------------------------------------------------

/** Propriétés en tête de note, par nom. */
export function noteValues(text: string): Map<string, DocProperty> {
  return new Map((docProperties(text)?.properties ?? []).map((property) => [property.key, property]));
}

/** Valeur d'une propriété pour un champ : nom exact, sinon sans tenir compte de la casse. */
export function boundValue(values: ReadonlyMap<string, DocProperty>, target: string | null): DocProperty | undefined {
  if (!target) return undefined;
  const key = target.replace(/^memory\^/, '');
  if (values.has(key)) return values.get(key);
  const lower = key.toLowerCase();
  return [...values.values()].find((property) => property.key.toLowerCase() === lower);
}

export type MetaBindValue = string | number | boolean | string[] | null;

/** Type et valeurs YAML d'une valeur de champ ; une liste garde son type actuel (tags, alias…). */
export function propertyOfValue(name: string, value: MetaBindValue, current?: DocPropertyType): { type: DocPropertyType; values: string[] } {
  const listLike = (type: DocPropertyType | undefined) => type === 'list' || type === 'tags' || type === 'aliases' || type === 'cssclasses';
  if (Array.isArray(value)) return { type: listLike(current) ? current! : name.toLowerCase() === 'tags' ? 'tags' : 'list', values: value };
  if (typeof value === 'boolean') return { type: 'checkbox', values: [String(value)] };
  if (typeof value === 'number') return { type: 'number', values: [Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6) : '0'] };
  return { type: value ? valueType(value) : 'text', values: [value ?? ''] };
}

/**
 * Valeur d'une propriété ramenée à ce qu'un composant sait montrer : un curseur veut un nombre, une liste des éléments,
 * une date le format AAAA-MM-JJ. `null` : rien d'utilisable (le composant part de sa valeur de départ).
 */
export function componentValue(type: string, value: MetaBindValue): MetaBindValue {
  const text = (Array.isArray(value) ? value.join(', ') : value === null ? '' : String(value)).trim();
  switch (type) {
    case 'toggle':
      return value === true || /^(true|1|oui|yes)$/i.test(text);
    case 'number':
    case 'slider':
    case 'progressBar': {
      const number = Number(text.replace(',', '.'));
      return text !== '' && Number.isFinite(number) ? number : null;
    }
    case 'multiSelect':
    case 'inlineList':
    case 'list':
      return Array.isArray(value) ? value : text ? text.split(/\s*,\s*/).filter(Boolean) : [];
    case 'date':
    case 'datePicker':
      return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
    case 'time':
      return /^\d{2}:\d{2}/.test(text) ? text.slice(0, 5) : null;
    default:
      return text || null;
  }
}

/**
 * Nouvelle valeur d'une propriété : le changement à faire dans le texte de la note (bloc de tête créé au besoin).
 * `component` : composant écrit sur la ligne de la propriété ; absent, celui qu'elle a déjà est gardé, `null` le retire.
 */
export function setPropertyChange(text: string, key: string, value: MetaBindValue, component?: string | null): { from: number; to: number; insert: string } {
  const current = boundValue(noteValues(text), key);
  const name = current?.key ?? key;
  const { type, values } = propertyOfValue(name, value, current?.type);
  const lines = propertyYaml(name, type, values, component === undefined ? current?.component : (component ?? undefined));
  const head = FRONTMATTER.exec(text);
  if (!head) return { from: 0, to: 0, insert: `---\n${lines.join('\n')}\n---\n${text.startsWith('\n') || !text ? '' : '\n'}` };
  const yaml = head[1]!;
  const rows = parseProperties(yaml);
  const row = rows.find((entry) => entry.key === name);
  const bodyFrom = head[0].indexOf('\n') + 1;
  const yamlLines = yaml === '' ? [] : yaml.split('\n');
  if (row) yamlLines.splice(row.start, row.end - row.start + 1, ...lines);
  else yamlLines.splice(rows.length ? rows.at(-1)!.end + 1 : yamlLines.length, 0, ...lines);
  return { from: bodyFrom, to: bodyFrom + yaml.length, insert: yamlLines.join('\n') };
}

/** Valeur d'une propriété telle qu'un champ la lit : nombre, booléen, liste ou texte. */
export function propertyValue(property: DocProperty | undefined): MetaBindValue {
  if (!property || !property.values.length) return property && (property.type === 'list' || property.type === 'tags' || property.type === 'aliases' || property.type === 'cssclasses') ? [] : null;
  if (property.type === 'list' || property.type === 'tags' || property.type === 'aliases' || property.type === 'cssclasses') return property.values;
  if (property.type === 'checkbox') return /^true$/i.test(property.values[0]!);
  if (property.type === 'number') return Number(property.values[0]!.replace(',', '.'));
  return property.values[0]!;
}

// --- VIEW : calcul ----------------------------------------------------------------------------------------------------

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  round: (value, digits = 0) => Math.round(value * 10 ** digits) / 10 ** digits,
  floor: Math.floor,
  ceil: Math.ceil,
  abs: Math.abs,
  sqrt: Math.sqrt,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
};

/** Calcule une expression arithmétique (nombres, + - * / % ^, parenthèses, quelques fonctions) ; `null` si invalide. */
export function evaluateMath(expression: string): number | null {
  const tokens = expression.match(/\d+(?:[.,]\d+)?|[A-Za-z_]\w*|[-+*/%^(),]|\S/g) ?? [];
  let index = 0;
  const peek = () => tokens[index];
  const fail = (): never => {
    throw new Error('invalide');
  };
  const primary = (): number => {
    const token = tokens[index++];
    if (token === undefined) return fail();
    if (/^\d/.test(token)) return Number(token.replace(',', '.'));
    if (token === '(') {
      const value = sum();
      if (tokens[index++] !== ')') fail();
      return value;
    }
    if (token === '-') return -unary();
    if (token === '+') return unary();
    if (token === 'true' || token === 'false') return token === 'true' ? 1 : 0;
    const fn = FUNCTIONS[token];
    if (fn && peek() === '(') {
      index += 1;
      const args: number[] = [];
      if (peek() !== ')') {
        args.push(sum());
        while (peek() === ',') {
          index += 1;
          args.push(sum());
        }
      }
      if (tokens[index++] !== ')') fail();
      return fn(...args);
    }
    return fail();
  };
  const unary = (): number => {
    const base = primary();
    if (peek() === '^') {
      index += 1;
      return base ** unary();
    }
    return base;
  };
  const product = (): number => {
    let value = unary();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const operator = tokens[index++];
      const right = unary();
      value = operator === '*' ? value * right : operator === '/' ? value / right : value % right;
    }
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (peek() === '+' || peek() === '-') {
      const operator = tokens[index++];
      const right = product();
      value = operator === '+' ? value + right : value - right;
    }
    return value;
  };
  try {
    const value = sum();
    return index === tokens.length && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

const shown = (value: MetaBindValue): string => (Array.isArray(value) ? value.join(', ') : value === null ? '' : String(value));

/** Résultat d'un `VIEW[…]` d'après les propriétés : un calcul, sinon le texte (variables remplacées). */
export function viewResult(field: MetaBindView, values: ReadonlyMap<string, DocProperty>): string {
  const text = field.template.replace(/\{([^{}]+)\}/g, (_all, name: string) => shown(propertyValue(boundValue(values, name.trim()))));
  if (field.render !== 'math') return text;
  const number = evaluateMath(text);
  if (number === null) return text;
  return String(Math.round(number * 1e6) / 1e6).replace('.', ',');
}

// --- Boutons ------------------------------------------------------------------------------------------------------------

export interface MetaBindAction {
  type: string;
  bindTarget?: string;
  evaluate?: boolean;
  value?: string;
  link?: string;
}

export interface MetaBindButton {
  label: string;
  style: 'default' | 'primary' | 'destructive' | 'plain';
  tooltip: string;
  actions: MetaBindAction[];
}

/** Lit le YAML d'un bloc `meta-bind-button` : `label`, `style`, `tooltip`, `action` ou `actions` (liste). */
export function parseButton(yaml: string): MetaBindButton {
  const top: Record<string, string> = {};
  const actions: Array<Record<string, string>> = [];
  let current: Record<string, string> | null = null;
  let inActions = false;
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = /^\s*/.exec(line)![0].length;
    const item = /^\s*-\s+(.*)$/.exec(line);
    const pair = /^\s*([\w-]+)\s*:\s*(.*)$/.exec(item ? item[1]! : line);
    if (indent === 0 && !item && pair) {
      inActions = pair[1] === 'actions' || pair[1] === 'action';
      if (pair[1] === 'action') actions.push((current = {}));
      else if (!inActions) top[pair[1]!] = unquote(pair[2]!);
      continue;
    }
    if (!inActions || !pair) continue;
    if (item) actions.push((current = {}));
    if (current) current[pair[1]!] = unquote(pair[2]!);
  }
  const style = top.style === 'primary' || top.style === 'destructive' || top.style === 'plain' ? top.style : 'default';
  return {
    label: top.label ?? 'Bouton',
    style,
    tooltip: top.tooltip ?? '',
    actions: actions.map((entry) => ({ type: entry.type ?? '', bindTarget: entry.bindTarget, evaluate: /^true$/i.test(entry.evaluate ?? ''), value: entry.value, link: entry.link })),
  };
}

/** Valeur que donne une action `updateMetadata`, d'après la valeur actuelle (`x` dans un calcul). */
export function actionValue(action: MetaBindAction, current: MetaBindValue): MetaBindValue {
  const raw = action.value ?? '';
  if (action.evaluate) {
    const number = typeof current === 'number' ? current : typeof current === 'boolean' ? Number(current) : Number(shown(current).replace(',', '.')) || 0;
    if (/^\s*!\s*x\s*$/.test(raw)) return !current;
    const result = evaluateMath(raw.replace(/\bx\b/g, `(${number})`));
    return result === null ? current : result;
  }
  if (/^(true|false)$/i.test(raw)) return /^true$/i.test(raw);
  if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

// --- Valeur gardée dans le Markdown du champ (copiable, réutilisable) ----------------------------------------------------

const LIST_INPUTS = new Set(['multiSelect', 'list', 'inlineList']);
const NUMBER_INPUTS = new Set(['number', 'slider', 'progressBar']);

/**
 * Valeur écrite dans le champ lui-même (`defaultValue(…)`, comme dans Meta Bind) : celle qu'il montre tant que sa
 * propriété n'existe pas, et la seule pour un champ sans propriété. FastBoard la tient à jour à chaque choix : le champ
 * copié dans une autre note (ou ailleurs dans celle-ci) emporte sa valeur.
 */
export function fieldDefault(field: MetaBindInput): MetaBindValue | undefined {
  const arg = field.args.find((entry) => entry.name === 'defaultValue');
  if (!arg) return undefined;
  if (LIST_INPUTS.has(field.type)) return arg.values;
  const raw = arg.values[0] ?? '';
  if (field.type === 'toggle') return /^true$/i.test(raw);
  if (NUMBER_INPUTS.has(field.type)) return raw === '' || !Number.isFinite(Number(raw.replace(',', '.'))) ? null : Number(raw.replace(',', '.'));
  return raw;
}

/** Valeur montrée par un champ : sa propriété si elle existe, sinon celle écrite dans le champ. */
export function fieldValue(field: MetaBindInput, values: ReadonlyMap<string, DocProperty>): MetaBindValue {
  const property = boundValue(values, field.target);
  if (property) return propertyValue(property);
  return fieldDefault(field) ?? null;
}

/** Le champ, réécrit avec cette valeur (`defaultValue(…)` ajouté, remplacé, ou retiré pour une valeur vide). */
export function withFieldValue(source: string, value: MetaBindValue): string {
  const field = parseMetaBind(source);
  if (!field || field.kind !== 'input') return source;
  const values = value === null ? [] : Array.isArray(value) ? value : [String(value)];
  const args = field.args.filter((arg) => arg.name !== 'defaultValue');
  if (values.length && !(values.length === 1 && values[0] === '')) args.push({ name: 'defaultValue', values });
  return inputSource(field.type, args, field.target ?? '');
}

/** Débuts des champs `source` dans le texte, hors des blocs de code (sauf ceux de Meta Bind). */
export function fieldPositions(text: string, source: string): number[] {
  const positions: number[] = [];
  let fence: { char: string; size: number; metaBind: boolean } | null = null;
  let offset = 0;
  for (const line of text.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})\s*([\w-]*)/.exec(line);
    if (fence) {
      if (marker && marker[1]![0] === fence.char && marker[1]!.length >= fence.size && !line.trim().slice(marker[1]!.length)) fence = null;
      else if (fence.metaBind) for (let at = line.indexOf(source); at >= 0; at = line.indexOf(source, at + 1)) positions.push(offset + at);
    } else if (marker) {
      fence = { char: marker[1]![0]!, size: marker[1]!.length, metaBind: marker[2] === 'meta-bind' };
    } else {
      for (let at = line.indexOf(source); at >= 0; at = line.indexOf(source, at + 1)) positions.push(offset + at);
    }
    offset += line.length + 1;
  }
  return positions;
}

export interface MetaBindWrite {
  /** Propriété liée (`null` : champ sans propriété). */
  target: string | null;
  value: MetaBindValue;
  /** Champ tel qu'écrit, et lequel parmi ses semblables (dans l'ordre du texte) ; absent pour un bouton. */
  source?: string;
  occurrence?: number;
}

/**
 * Changements à faire dans le texte de la note : la propriété (bloc de tête), et la valeur gardée dans le champ.
 * Positions dans le texte d'origine, dans l'ordre croissant (les appliquer de la fin vers le début).
 */
export function metaBindChanges(text: string, write: MetaBindWrite): Array<{ from: number; to: number; insert: string }> {
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  if (write.target) changes.push(setPropertyChange(text, write.target, write.value));
  if (write.source) {
    const at = fieldPositions(text, write.source)[write.occurrence ?? 0];
    const next = withFieldValue(write.source, write.value);
    if (at !== undefined && next !== write.source) changes.push({ from: at, to: at + write.source.length, insert: next });
  }
  return changes.sort((a, b) => a.from - b.from);
}

// --- Écriture d'un champ (dialogue « Insérer un composant ») ------------------------------------------------------------

const argText = (value: string): string => (/[,()[\]:]/.test(value) ? `"${value.replace(/"/g, '')}"` : value);

/** Déclaration `INPUT[…]` d'un champ : type, arguments, propriété. */
export function inputSource(type: string, args: MetaBindArgument[], target: string): string {
  const list = args.map((arg) => (arg.values.length ? `${arg.name}(${arg.values.map(argText).join(', ')})` : arg.name));
  return `INPUT[${type}${list.length ? `(${list.join(', ')})` : ''}${target ? `:${target}` : ''}]`;
}

/** Bloc `meta-bind-button` : libellé, style, et une action. */
export function buttonSource(button: MetaBindButton): string {
  const lines = [`label: ${button.label}`, `style: ${button.style}`];
  if (button.tooltip) lines.push(`tooltip: ${button.tooltip}`);
  lines.push('actions:');
  for (const action of button.actions) {
    lines.push(`  - type: ${action.type}`);
    if (action.bindTarget) lines.push(`    bindTarget: ${action.bindTarget}`);
    if (action.type === 'updateMetadata') lines.push(`    evaluate: ${action.evaluate ? 'true' : 'false'}`, `    value: ${action.value ?? ''}`);
    if (action.link) lines.push(`    link: ${action.link}`);
  }
  return `\`\`\`meta-bind-button\n${lines.join('\n')}\n\`\`\``;
}

export { typedProperty };
