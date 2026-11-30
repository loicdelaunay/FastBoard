import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { fieldPositions, metaBindChanges, noteValues, type MetaBindWrite } from '@shared/metaBind';
import { t } from '@/i18n';
import { copyText } from '@/utils/docRender';
import { notify } from '@/utils/notify';
import { metaBindHtml, wireMetaBind } from '@/utils/metaBind';

/**
 * Champs Meta Bind dans l'éditeur (« Lecture et écriture ») : ils lisent le bloc de propriétés de la note et y écrivent,
 * dans le document de l'éditeur (donc partagé, et annulable avec Ctrl Z).
 */

/** Le bloc de propriétés en tête : tout ce dont un champ dépend (au-delà, la note ne compte plus). */
export function frontmatterOf(state: EditorState): string {
  const head = state.doc.sliceString(0, Math.min(state.doc.length, 20_000));
  const match = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n?---[ \t]*(?:\r?\n|$)/.exec(head);
  return match ? match[0] : '';
}

/**
 * Écrit un champ : sa propriété, et la valeur gardée dans son Markdown. Le champ est retrouvé à sa place : le premier
 * de ce texte à partir de l'élément affiché (un bloc peut en contenir plusieurs semblables : leur rang dans le bloc).
 */
export function applyMetaBind(view: EditorView, write: MetaBindWrite & { element: HTMLElement }): void {
  if (view.state.readOnly) return;
  const text = view.state.doc.toString();
  let occurrence = write.occurrence;
  if (write.source) {
    let at = 0;
    try {
      at = view.posAtDOM(write.element);
    } catch {
      // Élément déjà retiré : on garde le rang calculé.
    }
    const first = fieldPositions(text, write.source).findIndex((position) => position >= at);
    occurrence = (first < 0 ? 0 : first) + (write.occurrence ?? 0);
  }
  const changes = metaBindChanges(text, { ...write, occurrence });
  if (!changes.length) return;
  view.dispatch({ changes, userEvent: 'input' });
}

/** « Modifier le Markdown » d'un composant : le curseur y entre, son Markdown réapparaît. */
export function editMetaBind(view: EditorView, element: HTMLElement): void {
  if (view.state.readOnly) return;
  let at: number;
  try {
    at = view.posAtDOM(element);
  } catch {
    return;
  }
  const inline = element.closest('.cm-mb') !== null;
  view.focus();
  view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, at + (inline ? 1 : 0)) }, scrollIntoView: true });
}

/** Fait réagir les champs d'un élément rendu dans l'éditeur. */
export function wireInEditor(view: EditorView, root: HTMLElement, open: (link: string) => void): void {
  wireMetaBind(root, {
    values: () => noteValues(frontmatterOf(view.state)),
    apply: (write) => applyMetaBind(view, write),
    open,
    copy: (markdown) => void copyText(markdown).then(() => notify('success', t('Composant copié'), t('Collez-le dans une note : il garde sa valeur.'))),
    edit: (element) => editMetaBind(view, element),
  });
}

/** Champ `INPUT[…]` ou `VIEW[…]` écrit en code dans une ligne. */
export class MetaBindWidget extends WidgetType {
  readonly source: string;
  readonly frontmatter: string;
  readonly writable: boolean;
  readonly open: (link: string) => void;

  constructor(source: string, frontmatter: string, writable: boolean, open: (link: string) => void) {
    super();
    this.source = source;
    this.frontmatter = frontmatter;
    this.writable = writable;
    this.open = open;
  }

  override eq(other: MetaBindWidget): boolean {
    return other.source === this.source && other.frontmatter === this.frontmatter && other.writable === this.writable;
  }

  override toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('span');
    box.className = 'cm-mb';
    box.innerHTML = metaBindHtml(this.source, noteValues(this.frontmatter), this.writable, this.writable);
    wireInEditor(view, box, this.open);
    return box;
  }

  /** Les champs gèrent eux-mêmes clavier et souris. */
  override ignoreEvent(): boolean {
    return true;
  }
}
