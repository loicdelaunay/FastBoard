import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { RangeSetBuilder, type Extension, type Text } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { docProperties, FRONTMATTER, KNOWN_PROPERTIES, propertyBlocks, type DocPropertyType, type PropertyBlock } from '@shared/docProperties';
import { t } from '@/i18n';

/**
 * Propriétés en tête de note dans l'éditeur, comme Obsidian : le bloc `---` est présenté à part (clés repérées, jamais
 * pris pour un titre), ses clés et certaines valeurs se complètent, et « / Propriétés » l'ajoute ou y place le curseur.
 */

/** Étendue du bloc de propriétés en tête du texte, ou `null`. */
function frontmatterRange(doc: Text): { from: number; to: number } | null {
  const head = doc.sliceString(0, Math.min(doc.length, 20_000));
  const match = FRONTMATTER.exec(head);
  return match ? { from: 0, to: match[0].replace(/\r?\n$/, '').length } : null;
}

/** Blocs de propriétés du texte : en tête, et plus bas dans la note. */
const allBlocks = (doc: Text): PropertyBlock[] => propertyBlocks(doc.toString());

const lineDecoration = Decoration.line({ class: 'cm-frontmatter-line' });
const fenceDecoration = Decoration.line({ class: 'cm-frontmatter-line cm-frontmatter-fence' });
const keyMark = Decoration.mark({ class: 'cm-frontmatter-key' });

function decorate(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  for (const range of allBlocks(doc)) {
    const first = doc.lineAt(range.from).number;
    const last = doc.lineAt(range.to).number;
    for (let number = first; number <= last; number += 1) {
      const line = doc.line(number);
      const fence = number === first || number === last;
      builder.add(line.from, line.from, fence ? fenceDecoration : lineDecoration);
      const key = fence ? null : /^([^\s#:-][^:]*?)\s*:/.exec(line.text);
      if (key) builder.add(line.from, line.from + key[1]!.length, keyMark);
    }
  }
  return builder.finish();
}

const frontmatterLines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorate(view);
    }
    update(update: ViewUpdate): void {
      if (update.docChanged) this.decorations = decorate(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const TYPE_LABELS = (): Record<DocPropertyType, string> => ({
  text: t('Texte'),
  list: t('Liste'),
  number: t('Nombre'),
  checkbox: t('Case à cocher'),
  date: t('Date'),
  datetime: t('Date et heure'),
  month: t('Mois'),
  time: t('Heure'),
  rating: t('Note sur un barème'),
  url: t('Adresse web'),
  link: t('Lien vers une note'),
  tags: t('Étiquettes'),
  aliases: t('Alias'),
  cssclasses: t('Classes CSS'),
  empty: t('Vide'),
});

const pad = (value: number): string => String(value).padStart(2, '0');
const today = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};
const nowIso = (): string => {
  const now = new Date();
  return `${today()}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
};

/** Valeurs proposées après `clé: ` selon le type connu de la propriété. */
function valueOptions(type: DocPropertyType | undefined): Completion[] {
  switch (type) {
    case 'checkbox':
      return [
        { label: 'true', detail: t('coché') },
        { label: 'false', detail: t('décoché') },
      ];
    // La date du jour, ou un gabarit à remplir plus tard avec le sélecteur (en « Lecture et écriture »).
    case 'date':
      return [{ label: today(), detail: t('aujourd’hui') }, { label: 'YYYY-MM-DD', detail: t('à remplir') }, { label: 'DD/MM/YYYY', detail: t('à remplir') }, { label: 'YYYY-MM', detail: t('mois à remplir') }];
    case 'datetime':
      return [{ label: nowIso(), detail: t('maintenant') }, { label: 'YYYY-MM-DD HH:mm', detail: t('à remplir') }, { label: 'DD/MM/YYYY HH:mm', detail: t('à remplir') }];
    case 'rating':
      return [{ label: '/5', detail: t('à noter sur 5') }, { label: '/10', detail: t('à noter sur 10') }];
    case 'tags':
    case 'aliases':
    case 'cssclasses':
    case 'list':
      return [{ label: '[]', detail: t('liste'), apply: (view, _completion, from, to) => view.dispatch({ changes: { from, to, insert: '[]' }, selection: { anchor: from + 1 } }) }];
    default:
      return [];
  }
}

/** Complétion dans le bloc de propriétés : les clés d'Obsidian et de FastBoard, puis des valeurs selon leur type. */
export function propertyCompletions(context: CompletionContext): CompletionResult | null {
  const { doc } = context.state;
  // Le bloc où se trouve le curseur, entre ses deux lignes « --- ».
  const range = allBlocks(doc).find((block) => context.pos > doc.lineAt(block.from).to && context.pos < doc.lineAt(block.to).from);
  if (!range) return null;
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const value = /^([^\s#:-][^:]*?)\s*:\s*(\S*)$/.exec(before);
  if (value) {
    const known = KNOWN_PROPERTIES.find((entry) => entry.key.toLowerCase() === value[1]!.toLowerCase());
    const options = valueOptions(known?.type);
    return options.length ? { from: context.pos - value[2]!.length, options, validFor: /^\S*$/ } : null;
  }
  const key = /^[\p{L}\p{N}_-]*$/u.exec(before);
  if (!key || (!key[0] && !context.explicit)) return null;
  const used = new Set((docProperties(context.state.doc.sliceString(range.from, range.to))?.properties ?? []).map((entry) => entry.key.toLowerCase()));
  const labels = TYPE_LABELS();
  const options: Completion[] = KNOWN_PROPERTIES.filter((entry) => !used.has(entry.key)).map((entry, index) => ({
    label: entry.key,
    detail: labels[entry.type],
    boost: -index,
    apply: `${entry.key}: `,
  }));
  return { from: line.from, options, validFor: /^[\p{L}\p{N}_-]*$/u };
}

/** « / Propriétés » : ajoute le bloc en tête de note, ou place le curseur à la fin de celui qui existe. */
export function insertProperties(view: EditorView): void {
  const range = frontmatterRange(view.state.doc);
  if (range) {
    const closing = view.state.doc.lineAt(range.to);
    const at = closing.from - 1;
    view.dispatch({ changes: { from: at, insert: '\n' }, selection: { anchor: at + 1 }, scrollIntoView: true });
  } else {
    const insert = '---\n\n---\n';
    const lead = view.state.doc.length && !view.state.doc.sliceString(0, 1).startsWith('\n') ? '\n' : '';
    view.dispatch({ changes: { from: 0, insert: insert + lead }, selection: { anchor: 4 }, scrollIntoView: true });
  }
  view.focus();
}

export function propertiesEditing(): Extension {
  return [
    frontmatterLines,
    EditorView.theme({
      '.cm-frontmatter-line': { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: '0.88em', backgroundColor: 'color-mix(in srgb, var(--fb-text) 3%, transparent)' },
      // Le Markdown lirait la dernière propriété comme un titre (« --- » en dessous) : pas dans le bloc.
      '.cm-frontmatter-line *': { fontSize: 'inherit !important', fontWeight: 'inherit !important', color: 'inherit !important', textDecoration: 'none !important' },
      '.cm-frontmatter-fence': { color: 'var(--fb-muted)' },
      '.cm-frontmatter-key, .cm-frontmatter-key *': { color: 'var(--fb-accent) !important', fontWeight: '600 !important' },
    }),
  ];
}
