import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view';

/**
 * Numéros de ligne centrés sur la première ligne de texte en face d'eux. CodeMirror les pose en haut de chaque ligne,
 * dans leur propre petite police : à côté d'un texte plus grand (« Lecture et écriture »), d'un titre ou d'un bloc rendu
 * (tableau, code, propriétés), ils paraissaient trop hauts. Le décalage est mesuré puis appliqué en `translateY`, qui ne
 * change pas la mise en page de la gouttière.
 */

/** Centre vertical de la première ligne de texte visible d'une ligne (ou d'un bloc rendu), ou `null`. */
function firstTextCenter(line: HTMLElement): number | null {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  });
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? '';
    const start = text.search(/\S/);
    range.setStart(node, start);
    range.setEnd(node, start + 1);
    const rect = [...range.getClientRects()].find((entry) => entry.height > 0);
    if (rect) return (rect.top + rect.bottom) / 2;
  }
  return null;
}

interface Shift {
  element: HTMLElement;
  shift: number;
}

function measure(view: EditorView): Shift[] {
  const lines = [...view.contentDOM.children] as HTMLElement[];
  const tops = lines.map((line) => line.getBoundingClientRect().top);
  const shifts: Shift[] = [];
  for (const element of view.dom.querySelectorAll<HTMLElement>('.cm-lineNumbers .cm-gutterElement')) {
    const number = [...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
    if (!number) continue;
    const top = element.getBoundingClientRect().top - Number(element.dataset.shift ?? 0);
    const index = tops.findIndex((value) => Math.abs(value - top) < 1.5);
    const target = index < 0 ? null : firstTextCenter(lines[index]!);
    const range = document.createRange();
    range.selectNodeContents(number);
    const rect = range.getBoundingClientRect();
    const current = (rect.top + rect.bottom) / 2 - Number(element.dataset.shift ?? 0);
    const shift = target === null ? 0 : Math.round((target - current) * 2) / 2;
    if (shift !== Number(element.dataset.shift ?? 0)) shifts.push({ element, shift });
  }
  return shifts;
}

export const alignLineNumbers = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      this.schedule();
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.geometryChanged || update.heightChanged) this.schedule();
    }

    schedule(): void {
      this.view.requestMeasure({
        key: this,
        read: (view) => measure(view),
        write: (shifts) => {
          for (const { element, shift } of shifts) {
            element.dataset.shift = String(shift);
            element.style.transform = shift ? `translateY(${shift}px)` : '';
          }
        },
      });
    }
  },
);
