import { WidgetType, type EditorView } from '@codemirror/view';
import { boundComponent, parseProperties, propertyBlocks, propertyYaml, PROPERTY_ICONS, typedProperty, valueType, type DocProperty, type DocPropertyType } from '@shared/docProperties';
import { parseMetaBind, propertyOfValue } from '@shared/metaBind';
import { t } from '@/i18n';
import { metaBindHtml, wireMetaBind } from '@/utils/metaBind';
import { componentTypes, type ComponentKind } from './metaBindTypes';
import { dateField, formatWith, fromPicker, PICKER_INPUT, pickerValue, type DateKind } from '@shared/dateTemplates';
import type { TextRange } from './commands';

/**
 * Propriétés éditables en « Lecture et écriture », comme dans Obsidian : chaque propriété a son nom et un champ selon son
 * type (texte, nombre, case à cocher, date, date et heure, mois, liste en étiquettes, note en étoiles), un type à choisir,
 * et se supprime ; « Ajouter une propriété » en crée une. Chaque modification réécrit seulement les lignes YAML de la
 * propriété : le reste du bloc (commentaires, mise en forme) reste tel quel. Le bloc s'ouvre aussi en Markdown.
 *
 * Dans le bloc de tête, une propriété peut aussi s'afficher par un composant Meta Bind (curseur, interrupteur, liste
 * déroulante…), choisi dans la liste des types ou par « Ajouter un composant » : le composant s'écrit en commentaire
 * sur la ligne de la propriété (`note: 6 # INPUT[slider(maxValue(10))]`) et en modifie la valeur.
 */

export interface PropertiesOptions {
  /** Ouvre le bloc en Markdown. */
  openRaw: (view: EditorView, range: TextRange) => void;
  /** Compose le composant d'une propriété (existante, ou nouvelle si `key` est nul) ; absent : pas de composants. */
  component?: ((kind: ComponentKind | null, key: string | null) => void) | undefined;
}

/** Composants qui montrent et modifient une valeur : ceux qu'une propriété peut prendre. */
const propertyComponents = () => componentTypes().filter((type) => type.id !== 'view' && type.id !== 'button');

interface Row extends DocProperty {
  start: number;
  end: number;
}

/** Champ à reprendre après la réécriture du bloc (une modification refait son affichage). */
let pendingFocus: { from: number; index: number; field: 'key' | 'value' } | null = null;

const LIST_TYPES = new Set<DocPropertyType>(['list', 'tags', 'aliases', 'cssclasses']);
const RESERVED = new Set(['tags', 'tag', 'aliases', 'alias', 'cssclasses', 'cssclass']);
/** Types proposés au choix, comme dans Obsidian (plus le mois et la note en étoiles). */
const CHOSEN: DocPropertyType[] = ['text', 'list', 'number', 'checkbox', 'date', 'datetime', 'month', 'time', 'rating'];
const TYPE_LABELS = (): Record<string, string> => ({
  text: t('Texte'),
  list: t('Liste'),
  number: t('Nombre'),
  checkbox: t('Case à cocher'),
  date: t('Date'),
  datetime: t('Date et heure'),
  month: t('Mois'),
  time: t('Heure'),
  rating: t('Note sur un barème'),
});

const pad = (value: number): string => String(value).padStart(2, '0');
function today(kind: 'date' | 'datetime' | 'month' | 'time'): string {
  const now = new Date();
  if (kind === 'time') return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  if (kind === 'month') return date;
  const day = `${date}-${pad(now.getDate())}`;
  return kind === 'date' ? day : `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Valeurs d'une propriété quand on lui donne un autre type. */
function convert(property: DocProperty, type: DocPropertyType): string[] {
  const values = property.values;
  const first = values[0] ?? '';
  switch (type) {
    case 'list':
      return LIST_TYPES.has(property.type) ? values : first.split(/\s*,\s*/).filter(Boolean);
    case 'checkbox':
      return [/^(true|1|oui|yes)$/i.test(first.trim()) ? 'true' : 'false'];
    case 'number':
      return [/^-?\d+(?:[.,]\d+)?$/.test(first.trim()) ? first.trim() : ''];
    case 'date':
    case 'datetime':
    case 'month':
    case 'time':
      return [valueType(first) === type ? first : today(type)];
    case 'rating':
      return [valueType(first) === 'rating' ? first : '/5'];
    default:
      return [LIST_TYPES.has(property.type) ? values.join(', ') : first];
  }
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

class PropertiesEditor {
  readonly dom: HTMLElement;
  view: EditorView;
  source: string;
  options: PropertiesOptions;
  rows: Row[] = [];
  /** Reconstruction en cours : un champ retiré du DOM perd le focus et signale un changement, à ignorer. */
  private rebuilding = false;

  constructor(view: EditorView, source: string, options: PropertiesOptions) {
    this.view = view;
    this.source = source;
    this.options = options;
    this.dom = element('div', 'cm-props-editor markdown');
    this.dom.contentEditable = 'false';
    (this.dom as HTMLElement & { propsEditor?: PropertiesEditor }).propsEditor = this;
    this.build();
  }

  /** YAML du bloc affiché. */
  private yaml(): string {
    return propertyBlocks(this.source)[0]?.yaml ?? '';
  }

  /** Bloc actuel dans le document : là où le widget est affiché. */
  private locate(): { from: number; to: number; yaml: string; head: boolean } | null {
    let from: number;
    try {
      from = this.view.posAtDOM(this.dom);
    } catch {
      return null;
    }
    const text = this.view.state.doc.toString();
    return propertyBlocks(text).find((block) => block.from === from) ?? null;
  }

  /** Réécrit les lignes du bloc ; `focus` : champ à reprendre une fois le bloc refait. */
  private write(edit: (lines: string[], rows: Row[]) => void, focus: { index: number; field: 'key' | 'value' } | null = null): void {
    if (this.rebuilding) return;
    const block = this.locate();
    if (!block) return;
    const lines = block.yaml === '' ? [] : block.yaml.split('\n');
    const rows = parseProperties(block.yaml).map((row) => ({ ...typedProperty(row), start: row.start, end: row.end }));
    edit(lines, rows);
    const { doc } = this.view.state;
    let change: { from: number; to: number; insert: string };
    if (!lines.some((line) => line.trim())) {
      // Plus aucune propriété : le bloc disparaît, avec la ligne vide qui le séparait.
      const end = block.to < doc.length && doc.sliceString(block.to, block.to + 1) === '\n' ? block.to + 1 : block.to;
      change = { from: block.from, to: end, insert: '' };
    } else change = { from: block.from, to: block.to, insert: `---\n${lines.join('\n')}\n---` };
    pendingFocus = focus ? { from: block.from, ...focus } : null;
    if (this.view.state.sliceDoc(change.from, change.to) === change.insert) return;
    this.view.dispatch({ changes: change, userEvent: 'input' });
  }

  /** Réécrit une propriété ; `component` absent : elle garde son composant, `null` : elle le perd. */
  private setRow(index: number, key: string, type: DocPropertyType, values: string[], focus: 'key' | 'value' | null = null, component?: string | null): void {
    this.write((lines, rows) => {
      const row = rows[index];
      if (!row) return;
      lines.splice(row.start, row.end - row.start + 1, ...propertyYaml(key, type, values, component === undefined ? row.component : (component ?? undefined)));
    }, focus ? { index, field: focus } : null);
  }

  private removeRow(index: number): void {
    this.write((lines, rows) => {
      const row = rows[index];
      if (row) lines.splice(row.start, row.end - row.start + 1);
    });
  }

  private addRow(): void {
    const used = new Set(this.rows.map((row) => row.key.toLowerCase()));
    let key = t('propriété');
    for (let number = 2; used.has(key.toLowerCase()); number += 1) key = `${t('propriété')} ${number}`;
    this.write((lines, rows) => {
      // Après la dernière propriété (avant un éventuel commentaire final).
      const at = rows.length ? rows[rows.length - 1]!.end + 1 : lines.length;
      lines.splice(at, 0, ...propertyYaml(key, 'text', ['']));
    }, { index: this.rows.length, field: 'key' });
  }

  build(): void {
    this.rows = parseProperties(this.yaml()).map((row) => ({ ...typedProperty(row), start: row.start, end: row.end }));
    this.rebuilding = true;
    try {
      this.dom.replaceChildren();
    } finally {
      this.rebuilding = false;
    }
    const box = element('div', 'md-properties cm-props');
    const head = element('div', 'cm-props-head');
    head.append(element('span', 'md-properties-head', t('Propriétés')));
    const raw = element('button', 'cm-props-raw');
    raw.type = 'button';
    raw.title = t('Modifier le Markdown');
    raw.setAttribute('aria-label', t('Modifier le Markdown'));
    raw.innerHTML = '<i class="pi pi-code" aria-hidden="true"></i>';
    raw.addEventListener('click', () => {
      const block = this.locate();
      if (block) this.options.openRaw(this.view, { from: block.from, to: block.to });
    });
    head.append(raw);
    const body = element('div', 'md-properties-body');
    this.rows.forEach((row, index) => body.append(this.rowElement(row, index)));
    const add = element('button', 'cm-props-add');
    add.type = 'button';
    add.innerHTML = `<i class="pi pi-plus" aria-hidden="true"></i>`;
    add.append(document.createTextNode(` ${t('Ajouter une propriété')}`));
    add.addEventListener('click', () => this.addRow());
    const actions = element('div', 'cm-props-actions');
    actions.append(add);
    if (this.options.component) {
      const addComponent = element('button', 'cm-props-add cm-props-add-component');
      addComponent.type = 'button';
      addComponent.innerHTML = `<i class="pi pi-sliders-h" aria-hidden="true"></i>`;
      addComponent.append(document.createTextNode(` ${t('Ajouter un composant')}`));
      addComponent.title = t('Une propriété affichée par un composant : curseur, interrupteur, liste…');
      addComponent.addEventListener('click', () => this.options.component?.(null, null));
      actions.append(addComponent);
    }
    box.append(head, body, actions);
    this.dom.append(box);
    this.restoreFocus();
  }

  private restoreFocus(): void {
    const wanted = pendingFocus;
    if (!wanted) return;
    const block = this.locate();
    if (!block || block.from !== wanted.from) return;
    pendingFocus = null;
    const target = this.dom.querySelector<HTMLElement>(`[data-index="${wanted.index}"][data-field="${wanted.field}"]`);
    if (!target) return;
    requestAnimationFrame(() => {
      target.focus();
      if (target instanceof HTMLInputElement && target.type === 'text') target.select();
    });
  }

  private rowElement(row: Row, index: number): HTMLElement {
    const line = element('div', 'md-property cm-prop');
    line.dataset.type = row.type;
    const keyCell = element('span', 'md-property-key');
    // L'icône du type ; un menu par-dessus pour en changer (sauf les propriétés réservées).
    const icon = element('span', 'cm-prop-type');
    const shown = this.componentOf(row);
    icon.innerHTML = `<i class="${shown?.icon ?? PROPERTY_ICONS[row.type]}" aria-hidden="true"></i>`;
    if (!RESERVED.has(row.key.toLowerCase())) {
      const select = element('select', 'cm-prop-type-select');
      select.title = t('Type de la propriété');
      select.setAttribute('aria-label', t('Type de la propriété'));
      const labels = TYPE_LABELS();
      const basic = this.options.component ? element('optgroup') : select;
      if (basic instanceof HTMLOptGroupElement) basic.label = t('Types');
      for (const type of CHOSEN) {
        const option = element('option', '', labels[type]);
        option.value = type;
        option.selected = !shown && (type === row.type || (row.type === 'empty' && type === 'text') || ((row.type === 'url' || row.type === 'link') && type === 'text'));
        basic.append(option);
      }
      if (basic !== select) select.append(basic);
      // Les composants : choisir l'un d'eux ouvre le dialogue, la propriété garde son nom (et sa valeur si elle convient).
      if (this.options.component) {
        const group = element('optgroup');
        group.label = t('Composants');
        for (const type of propertyComponents()) {
          const option = element('option', '', type.label);
          option.value = `component:${type.id}`;
          option.selected = shown?.id === type.id;
          group.append(option);
        }
        select.append(group);
      }
      const before = select.value;
      select.addEventListener('change', () => {
        if (select.value.startsWith('component:')) {
          const kind = select.value.slice('component:'.length) as ComponentKind;
          // Le choix ne vaut qu'une fois le dialogue validé : la liste revient au type actuel en attendant.
          select.value = before;
          this.options.component?.(kind, row.key);
          return;
        }
        const type = select.value as DocPropertyType;
        // Un type simple : la propriété perd son composant.
        this.setRow(index, row.key, type, convert(row, type), 'value', null);
      });
      icon.append(select);
    }
    const key = element('input', 'cm-prop-key');
    key.type = 'text';
    key.value = row.key;
    key.dataset.index = String(index);
    key.dataset.field = 'key';
    key.setAttribute('aria-label', t('Nom de la propriété'));
    key.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        const name = key.value.trim();
        key.dataset.committed = '1';
        if (name && name !== row.key) this.setRow(index, name, row.type, row.values, 'value');
        else this.dom.querySelector<HTMLElement>(`[data-index="${index}"][data-field="value"]`)?.focus();
      } else if (event.key === 'Escape') {
        key.value = row.key;
        key.blur();
      }
    });
    key.addEventListener('change', () => {
      if (key.dataset.committed) return;
      const name = key.value.trim();
      if (!name) key.value = row.key;
      else if (name !== row.key) this.setRow(index, name, row.type, row.values);
    });
    keyCell.append(icon, key);

    const valueCell = element('span', 'md-property-value');
    valueCell.append(shown ? this.componentEditor(row, index) : this.valueEditor(row, index));
    const remove = element('button', 'cm-prop-remove');
    remove.type = 'button';
    remove.title = t('Supprimer la propriété');
    remove.setAttribute('aria-label', t('Supprimer la propriété'));
    remove.innerHTML = '<i class="pi pi-times" aria-hidden="true"></i>';
    remove.addEventListener('click', () => this.removeRow(index));
    valueCell.append(remove);
    line.append(keyCell, valueCell);
    return line;
  }

  /** Composant d'une propriété (bloc de tête seulement), avec son type parmi ceux proposés. */
  private componentOf(row: Row): { id: ComponentKind; icon: string } | null {
    if (!row.component || !this.options.component) return null;
    const field = parseMetaBind(boundComponent(row.component, row.key));
    if (!field || field.kind !== 'input') return null;
    const type = componentTypes().find((entry) => entry.id === field.type);
    return { id: (type?.id ?? field.type) as ComponentKind, icon: type?.icon ?? 'pi pi-sliders-h' };
  }

  /** La valeur montrée par le composant de la propriété ; le manipuler réécrit la propriété (composant gardé). */
  private componentEditor(row: Row, index: number): HTMLElement {
    const values = new Map<string, DocProperty>([[row.key, row]]);
    const box = element('span', 'cm-prop-component');
    box.innerHTML = metaBindHtml(boundComponent(row.component!, row.key), values, !this.view.state.readOnly);
    wireMetaBind(box, {
      values: () => values,
      apply: ({ value }) => {
        const next = propertyOfValue(row.key, value, row.type);
        this.setRow(index, row.key, next.type, next.values);
      },
      copy: (markdown) => void navigator.clipboard?.writeText(markdown),
      open: () => undefined,
    });
    return box;
  }

  private valueEditor(row: Row, index: number): HTMLElement {
    const first = row.values[0] ?? '';
    const commit = (values: string[], type: DocPropertyType = row.type) => this.setRow(index, row.key, type, values);
    const mark = (input: HTMLElement) => {
      input.dataset.index = String(index);
      input.dataset.field = 'value';
      return input;
    };

    if (row.type === 'checkbox') {
      const box = mark(element('input', 'cm-prop-check'));
      (box as HTMLInputElement).type = 'checkbox';
      (box as HTMLInputElement).checked = /^true$/i.test(first.trim());
      box.addEventListener('change', () => commit([(box as HTMLInputElement).checked ? 'true' : 'false']));
      return box;
    }

    if (row.type === 'rating') {
      const match = /^(\d+(?:[.,]\d+)?)?\s*\/\s*(\d{1,2})$/.exec(first.trim());
      const max = Math.min(10, Number(match?.[2] ?? 5));
      const score = match?.[1] === undefined ? 0 : Number(match[1].replace(',', '.'));
      const stars = mark(element('span', 'md-prop-rating cm-prop-rating'));
      stars.tabIndex = 0;
      for (let value = 1; value <= max; value += 1) {
        const star = element('button', 'cm-prop-star');
        star.type = 'button';
        star.title = `${value} / ${max}`;
        star.innerHTML = `<i class="pi ${value <= score ? 'pi-star-fill' : value - 0.5 <= score ? 'pi-star-half-fill' : 'pi-star'}" aria-hidden="true"></i>`;
        // Recliquer sur la note actuelle la retire.
        star.addEventListener('click', () => commit([value === score ? `/${max}` : `${value}/${max}`]));
        stars.append(star);
      }
      stars.append(element('span', 'md-prop-rating-text', `${match?.[1] ?? '—'} / ${max}`));
      return stars;
    }

    if (LIST_TYPES.has(row.type)) {
      const list = element('span', 'cm-prop-list');
      row.values.forEach((value, position) => {
        const pill = element('span', row.type === 'tags' ? 'md-tag md-prop-pill' : 'md-prop-pill', row.type === 'tags' ? `#${value}` : value);
        const remove = element('button', 'cm-prop-pill-remove');
        remove.type = 'button';
        remove.setAttribute('aria-label', t('Retirer {name}', { name: value }));
        remove.innerHTML = '<i class="pi pi-times" aria-hidden="true"></i>';
        remove.addEventListener('click', () => commit(row.values.filter((_entry, at) => at !== position)));
        pill.append(remove);
        list.append(pill);
      });
      const input = mark(element('input', 'cm-prop-input cm-prop-list-input')) as HTMLInputElement;
      input.type = 'text';
      input.placeholder = row.values.length ? '' : t('Ajouter…');
      const add = () => {
        const added = input.value.split(row.type === 'tags' ? /[,\s]+/ : /,/).map((value) => value.trim().replace(row.type === 'tags' ? /^#/ : /^$/, '')).filter(Boolean);
        if (!added.length) return false;
        input.value = '';
        this.write((lines, rows) => {
          const current = rows[index];
          if (current) lines.splice(current.start, current.end - current.start + 1, ...propertyYaml(row.key, row.type, [...row.values, ...added], current.component));
        }, { index, field: 'value' });
        return true;
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || (event.key === ',' && row.type !== 'list')) {
          event.preventDefault();
          add();
        } else if (event.key === 'Backspace' && !input.value && row.values.length) {
          event.preventDefault();
          this.setRow(index, row.key, row.type, row.values.slice(0, -1), 'value');
        }
      });
      input.addEventListener('change', () => void add());
      list.append(input);
      return list;
    }

    const dated = dateEditor(row, first, commit, mark);
    if (dated) return dated;

    const input = mark(element('input', 'cm-prop-input')) as HTMLInputElement;
    const picker = row.type === 'date' ? 'date' : row.type === 'datetime' ? 'datetime-local' : row.type === 'month' ? 'month' : null;
    const shown = row.type === 'datetime' ? first.replace(' ', 'T').slice(0, 16) : first;
    input.type = picker ?? 'text';
    input.value = shown;
    // Une valeur que le sélecteur ne sait pas lire reste modifiable en texte.
    if (picker && input.value !== shown) {
      input.type = 'text';
      input.value = first;
    }
    if (row.type === 'number') input.inputMode = 'decimal';
    if (!first) input.placeholder = t('Vide');
    const save = () => {
      const value = input.value;
      if (value === first) return;
      // Le type suit la valeur saisie (une date tapée devient une date), sauf un type choisi explicitement.
      commit([value], picker || row.type === 'number' ? row.type : value.trim() ? valueType(value) : 'text');
    };
    input.addEventListener('change', save);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        input.blur();
      } else if (event.key === 'Escape') {
        input.value = shown;
        input.blur();
      }
    });
    if (row.type === 'url' || row.type === 'link') {
      const wrap = element('span', 'cm-prop-linked');
      wrap.append(input);
      if (row.type === 'url') {
        const open = element('a', 'cm-prop-open');
        open.href = first;
        open.target = '_blank';
        open.rel = 'noopener noreferrer';
        open.title = t('Ouvrir');
        open.innerHTML = '<i class="pi pi-external-link" aria-hidden="true"></i>';
        wrap.append(open);
      }
      return wrap;
    }
    return input;
  }
}

const ISO: Record<DateKind, string> = { date: 'YYYY-MM-DD', month: 'YYYY-MM', datetime: 'YYYY-MM-DDTHH:mm', time: 'HH:mm' };

/**
 * Date, mois, date et heure ou heure : le sélecteur du navigateur qui va avec le format demandé (un gabarit à remplir
 * comme `YYYY-MM` ou `DD/MM/YYYY HH:mm`, ou celui de la valeur déjà écrite). La valeur choisie est réécrite dans ce
 * format ; vider le champ remet le gabarit, pour qu'il reste à remplir.
 */
function dateEditor(row: Row, first: string, commit: (values: string[], type?: DocPropertyType) => void, mark: (input: HTMLElement) => HTMLElement): HTMLElement | null {
  const field = dateField(first);
  const kind = field?.kind ?? (row.type === 'date' || row.type === 'month' || row.type === 'datetime' || row.type === 'time' ? row.type : null);
  if (!kind) return null;
  const format = field?.format ?? ISO[kind];
  const template = field !== null && field.parts === null;
  const wrap = element('span', 'cm-prop-dated');
  const input = mark(element('input', 'cm-prop-input cm-prop-picker')) as HTMLInputElement;
  input.type = PICKER_INPUT[kind];
  input.value = pickerValue(kind, field?.parts ?? null);
  input.addEventListener('change', () => {
    const parts = fromPicker(kind, input.value);
    // Vidé : le format revient comme gabarit à remplir (la note garde la forme demandée).
    const next = parts ? formatWith(parts, format) : field ? format : '';
    if (next !== first) commit([next], kind);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    }
  });
  wrap.append(input);
  // Le format gardé, quand ce n'est pas celui du sélecteur : la note s'écrit comme demandé.
  if (format !== ISO[kind] || template) {
    const chip = element('span', template ? 'cm-prop-format to-fill' : 'cm-prop-format', template ? t('{format} à remplir', { format }) : format);
    chip.title = t('Format de la valeur écrite dans la note');
    wrap.append(chip);
  }
  return wrap;
}

export class PropertiesWidget extends WidgetType {
  readonly source: string;
  readonly version: number;
  readonly options: PropertiesOptions;

  constructor(source: string, version: number, options: PropertiesOptions) {
    super();
    this.source = source;
    this.version = version;
    this.options = options;
  }

  override eq(other: PropertiesWidget): boolean {
    return other.source === this.source && other.version === this.version;
  }

  override toDOM(view: EditorView): HTMLElement {
    return new PropertiesEditor(view, this.source, this.options).dom;
  }

  /** Le même bloc, réécrit (ici ou par quelqu'un d'autre) : refait sur place, en gardant le champ en cours de saisie. */
  override updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const editor = (dom as HTMLElement & { propsEditor?: PropertiesEditor }).propsEditor;
    if (!editor) return false;
    editor.view = view;
    editor.options = this.options;
    if (editor.source === this.source) return true;
    const active = document.activeElement instanceof HTMLInputElement && dom.contains(document.activeElement) ? document.activeElement : null;
    const typing = active && !pendingFocus ? { index: active.dataset.index, field: active.dataset.field, value: active.value, at: active.selectionStart } : null;
    editor.source = this.source;
    editor.build();
    if (typing) {
      const again = dom.querySelector<HTMLInputElement>(`input[data-index="${typing.index}"][data-field="${typing.field}"]`);
      if (again && again.type !== 'checkbox') {
        again.value = typing.value;
        again.focus();
        if (typing.at !== null && again.type === 'text') again.setSelectionRange(typing.at, typing.at);
      }
    }
    return true;
  }

  /** Les champs gèrent eux-mêmes clavier et souris. */
  override ignoreEvent(): boolean {
    return true;
  }
}
