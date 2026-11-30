import { WidgetType, type EditorView } from '@codemirror/view';
import type { EditorState } from '@codemirror/state';
import { noteValues, setPropertyChange, type MetaBindValue } from '@shared/metaBind';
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

export function applyMetaBind(view: EditorView, target: string, value: MetaBindValue): void {
  if (view.state.readOnly) return;
  const change = setPropertyChange(view.state.doc.toString(), target, value);
  if (view.state.sliceDoc(change.from, change.to) === change.insert) return;
  view.dispatch({ changes: change, userEvent: 'input' });
}

/** Fait réagir les champs d'un élément rendu dans l'éditeur. */
export function wireInEditor(view: EditorView, root: HTMLElement, open: (link: string) => void): void {
  wireMetaBind(root, { values: () => noteValues(frontmatterOf(view.state)), apply: (target, value) => applyMetaBind(view, target, value), open });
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
    box.innerHTML = metaBindHtml(this.source, noteValues(this.frontmatter), this.writable);
    wireInEditor(view, box, this.open);
    return box;
  }

  /** Les champs gèrent eux-mêmes clavier et souris. */
  override ignoreEvent(): boolean {
    return true;
  }
}
