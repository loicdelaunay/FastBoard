/**
 * Export PDF d'un document (note, procédure de test) : le contenu est mis en page hors de l'écran sur la largeur d'une
 * page A4, puis dessiné tel que le navigateur l'affiche (HTML dans un SVG, comme l'export des tableaux blancs) et
 * découpé en pages entre deux blocs (paragraphe, élément de liste, image, item…) pour ne rien couper en deux. Les
 * images sont copiées dans le document ; le rendu suit le thème clair par défaut, quel que soit celui de l'écran.
 */

const MM = 96 / 25.4;
const PAGE = { width: 210, height: 297, top: 14, bottom: 16, side: 15 } as const;
/** Zone imprimée d'une page, en pixels CSS. */
const CONTENT_W = Math.round((PAGE.width - PAGE.side * 2) * MM);
const CONTENT_H = Math.round((PAGE.height - PAGE.top - PAGE.bottom) * MM);
/** Finesse du rendu (2 : net à l'impression comme à l'écran). */
const SCALE = 2;
/** Hauteur rendue d'un seul tenant : au-delà, le dessin se fait en plusieurs morceaux (limite des canevas). */
const CHUNK_H = 6000;
/** Blocs qu'une page ne coupe pas (sauf s'ils sont plus hauts qu'une page). */
const ATOMS = 'p, li, pre, tr, img, svg, figure, blockquote, hr, h1, h2, h3, h4, h5, h6, .callout, .pdf-atom, .katex-display, video';

export interface DocumentPdfSource {
  /** Titre en tête du document, et nom du fichier. */
  title: string;
  /** Sous-titre : espace, chemin… */
  subtitle?: string;
  /** Corps du document (HTML déjà assaini). */
  html: string;
  /** Classe du corps (`markdown` pour une note). */
  bodyClass?: string;
  /** Feuille de style propre à ce genre de document. */
  css?: string;
  /** Une fois le contenu en place, avant la mise en page : diagrammes, coloration du code… */
  prepare?: (root: HTMLElement) => Promise<void> | void;
}

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Toutes les règles de style de la page (celles des notes, du code, des composants), sans les polices à charger. */
function pageCss(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) if (!(rule instanceof CSSFontFaceRule)) parts.push(rule.cssText);
  }
  return parts.join('\n');
}

/**
 * Le thème de l'écran (couleurs et polices réglées sur le compte) ne doit pas changer la mise en page du PDF : les
 * variables posées sur la page reprennent, sur le document, leur valeur par défaut.
 */
function neutralTheme(): string {
  const defaults = new Map<string, string>();
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule) || rule.selectorText !== ':root') continue;
      for (const name of Array.from(rule.style)) if (name.startsWith('--')) defaults.set(name, rule.style.getPropertyValue(name).trim());
    }
  }
  const inline = document.documentElement.style;
  const declarations: string[] = [];
  for (const name of Array.from(inline)) {
    if (!name.startsWith('--')) continue;
    const value = defaults.get(name);
    if (value) declarations.push(`${name}: ${value}`);
  }
  return declarations.join('; ');
}

async function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read'));
    reader.readAsDataURL(blob);
  });
}

/** Les images du document deviennent des données intégrées (un SVG dessiné ne charge rien de l'extérieur). */
async function inlineImages(root: HTMLElement): Promise<void> {
  await Promise.all(
    Array.from(root.querySelectorAll('img')).map(async (image) => {
      const source = image.getAttribute('src') ?? '';
      if (!source || source.startsWith('data:')) return;
      try {
        const response = await fetch(new URL(source, location.href).href, { credentials: 'same-origin' });
        if (!response.ok) throw new Error(String(response.status));
        image.src = await toDataUrl(await response.blob());
        await image.decode().catch(() => undefined);
      } catch {
        // Image introuvable ou d'un autre site : son texte de remplacement prend sa place.
        const label = document.createElement('span');
        label.className = 'pdf-missing';
        label.textContent = `[${image.alt || 'image'}]`;
        image.replaceWith(label);
      }
    }),
  );
  // Une vidéo ne se dessine pas : son nom à la place.
  for (const video of Array.from(root.querySelectorAll('video, iframe, audio'))) {
    const label = document.createElement('p');
    label.className = 'pdf-missing';
    label.textContent = `▶ ${video.getAttribute('title') || video.getAttribute('aria-label') || decodeURIComponent((video.getAttribute('src') ?? '').split('/').pop() ?? '') || 'vidéo'}`;
    video.replaceWith(label);
  }
}

/** Pages : [haut, bas] de chaque page dans le document, coupées entre deux blocs quand c'est possible. */
function paginate(root: HTMLElement): Array<[number, number]> {
  const origin = root.getBoundingClientRect().top;
  const total = Math.ceil(root.getBoundingClientRect().height);
  const atoms: Array<[number, number]> = [];
  for (const element of Array.from(root.querySelectorAll<HTMLElement>(ATOMS))) {
    const box = element.getBoundingClientRect();
    if (box.height > 1 && box.height < CONTENT_H * 0.85) atoms.push([box.top - origin, box.bottom - origin]);
  }
  // Une ligne de texte ne se coupe jamais, même dans un long paragraphe.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let lines = 0;
  for (let node = walker.nextNode(); node && lines < 40_000; node = walker.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    for (const box of Array.from(range.getClientRects())) {
      if (box.height <= 0) continue;
      atoms.push([box.top - origin, box.bottom - origin]);
      lines += 1;
    }
  }
  // Un titre reste avec le début de ce qui le suit.
  for (const heading of Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, .pdf-keep-next'))) {
    const next = heading.nextElementSibling;
    if (!next) continue;
    const top = heading.getBoundingClientRect().top - origin;
    const after = next.getBoundingClientRect();
    atoms.push([top, Math.min(after.bottom, after.top + 90) - origin]);
  }
  const inside = (y: number): boolean => atoms.some(([top, bottom]) => top < y - 0.5 && y + 0.5 < bottom);
  const pages: Array<[number, number]> = [];
  let start = 0;
  while (start < total - 1) {
    const limit = start + CONTENT_H;
    if (limit >= total) {
      pages.push([start, total]);
      break;
    }
    const candidates = [limit, ...atoms.flat()].filter((y) => y > start + CONTENT_H * 0.35 && y <= limit).sort((a, b) => b - a);
    const cut = Math.floor(candidates.find((y) => !inside(y)) ?? limit);
    pages.push([start, cut]);
    start = cut;
  }
  return pages.length ? pages : [[0, Math.max(1, total)]];
}

async function loadSvg(svg: string): Promise<HTMLImageElement> {
  const image = new Image();
  // `decode()` ne rend pas toujours la main avec un SVG qui contient du HTML : on attend le chargement.
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('svg'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  return image;
}

const canvasBlob = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('blob'))), 'image/png'));

/** Fabrique le PDF (A4, portrait) et le rend sous forme de fichier. */
export async function documentPdf(source: DocumentPdfSource): Promise<Blob> {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position: fixed; left: -20000px; top: 0; z-index: -1; pointer-events: none;';
  const wrapper = document.createElement('div');
  wrapper.className = 'fb-pdf';
  wrapper.setAttribute('style', `${neutralTheme()}; width: ${CONTENT_W}px;`);
  wrapper.innerHTML = `<header class="fb-pdf-head"><h1 class="fb-pdf-title">${escapeHtml(source.title)}</h1>${source.subtitle ? `<p class="fb-pdf-subtitle">${escapeHtml(source.subtitle)}</p>` : ''}</header><div class="fb-pdf-body ${source.bodyClass ?? ''}">${source.html}</div>`;
  const style = document.createElement('style');
  style.textContent = `${BASE_CSS}\n${source.css ?? ''}`;
  host.append(style, wrapper);
  document.body.append(host);
  try {
    const body = wrapper.querySelector<HTMLElement>('.fb-pdf-body')!;
    await source.prepare?.(body);
    await inlineImages(wrapper);
    await document.fonts?.ready;
    const pages = paginate(wrapper);
    const css = `${pageCss()}\n${BASE_CSS}\n${source.css ?? ''}`.replace(/]]>/g, ']]]]><![CDATA[>');
    const markup = new XMLSerializer().serializeToString(wrapper);

    const { jsPDF } = await import('jspdf');
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: source.title });
    // Les pages se dessinent par morceaux de plusieurs pages (un canevas a une hauteur limitée).
    let index = 0;
    while (index < pages.length) {
      const first = index;
      while (index + 1 < pages.length && pages[index + 1]![1] - pages[first]![0] <= CHUNK_H) index += 1;
      const top = pages[first]![0];
      const bottom = pages[index]![1];
      const height = Math.max(1, Math.ceil(bottom - top));
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${CONTENT_W}" height="${height}"><foreignObject x="0" y="0" width="${CONTENT_W}" height="${height}">` +
        `<div xmlns="http://www.w3.org/1999/xhtml" style="position: relative; width: ${CONTENT_W}px; height: ${height}px; overflow: hidden; background: #ffffff;"><style><![CDATA[${css}]]></style>` +
        `<div style="position: absolute; left: 0; top: ${-top}px; width: ${CONTENT_W}px;">${markup}</div></div></foreignObject></svg>`;
      const image = await loadSvg(svg);
      const chunk = document.createElement('canvas');
      chunk.width = CONTENT_W * SCALE;
      chunk.height = height * SCALE;
      const chunkContext = chunk.getContext('2d');
      if (!chunkContext) throw new Error('canvas');
      chunkContext.fillStyle = '#ffffff';
      chunkContext.fillRect(0, 0, chunk.width, chunk.height);
      chunkContext.drawImage(image, 0, 0, chunk.width, chunk.height);
      for (let page = first; page <= index; page += 1) {
        const [pageTop, pageBottom] = pages[page]!;
        const pageHeight = Math.max(1, Math.ceil(pageBottom - pageTop));
        const canvas = document.createElement('canvas');
        canvas.width = CONTENT_W * SCALE;
        canvas.height = pageHeight * SCALE;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('canvas');
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(chunk, 0, Math.round((pageTop - top) * SCALE), canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
        if (page > 0) pdf.addPage('a4', 'portrait');
        const data = new Uint8Array(await (await canvasBlob(canvas)).arrayBuffer());
        pdf.addImage(data, 'PNG', PAGE.side, PAGE.top, PAGE.width - PAGE.side * 2, pageHeight / MM, undefined, 'FAST');
        pdf.setFontSize(8);
        pdf.setTextColor(148, 163, 184);
        pdf.text(`${page + 1} / ${pages.length}`, PAGE.width / 2, PAGE.height - PAGE.bottom / 2, { align: 'center' });
      }
      index += 1;
    }
    return pdf.output('blob');
  } finally {
    host.remove();
  }
}

/** Nom de fichier tiré du titre. */
export const pdfFileName = (title: string): string => `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'document'}.pdf`;

/** Mise en page commune : texte foncé sur fond blanc, quel que soit le thème de l'écran. */
const BASE_CSS = `
.fb-pdf {
  box-sizing: border-box;
  padding: 0 2px;
  background: #ffffff;
  color: #1f2937;
  font-family: 'Segoe UI', system-ui, -apple-system, Roboto, 'Helvetica Neue', Arial, sans-serif;
  font-size: 14px;
  line-height: 1.55;
  -webkit-print-color-adjust: exact;
}
.fb-pdf *, .fb-pdf *::before, .fb-pdf *::after { box-sizing: border-box; }
.fb-pdf-head { margin: 0 0 18px; padding-bottom: 10px; border-bottom: 2px solid #e5e7eb; }
.fb-pdf-title { margin: 0; color: #111827; font-size: 24px; font-weight: 700; line-height: 1.25; }
.fb-pdf-subtitle { margin: 4px 0 0; color: #6b7280; font-size: 12px; }
.fb-pdf-body { color: #1f2937; }
.fb-pdf-body img { max-width: 100%; height: auto; }
.fb-pdf-body pre { white-space: pre-wrap; word-break: break-word; }
.fb-pdf .pdf-missing { color: #6b7280; font-style: italic; }
`;
