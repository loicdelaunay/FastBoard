import {
  ANNOTATION_HEX,
  itemNumbers,
  TEST_NOTE_META,
  TEST_PRIORITY_META,
  TEST_PROCEDURE_STATUS_META,
  testAssetUrl,
  type TestAnnotation,
  type TestMedia,
  type TestNote,
  type TestProcedure,
} from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { t } from '@/i18n';
import { docResolver } from '@/utils/docRender';
import { downloadBlob } from '@/utils/files';
import { documentPdf, pdfFileName } from '@/utils/documentPdf';
import { renderMarkdown } from '@/utils/markdown';

/**
 * Procédure de test en PDF : objectif, prérequis, puis chaque chapitre et ses items numérotés (action à faire,
 * résultat attendu, encarts), avec leurs images et leurs annotations dessinées dessus. Les notes de rédaction n'y
 * figurent pas : c'est ce que lit un testeur.
 */

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const MAX_SIDE = 1600;

/** Les annotations d'une image, en SVG à sa taille réelle (le même dessin que dans l'application). */
function annotationSvg(annotations: readonly TestAnnotation[], width: number, height: number): string {
  const stroke = Math.max(2, Math.round(Math.min(width, height * 1.6) * 0.006));
  const textSize = (size: 's' | 'm' | 'l'): number => Math.round(width * (size === 's' ? 0.022 : size === 'l' ? 0.045 : 0.032));
  const colors = [...new Set(annotations.filter((mark) => mark.type === 'arrow').map((mark) => mark.color))];
  const markers = colors.map((color) => `<marker id="arrow-${color}" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${ANNOTATION_HEX[color]}"/></marker>`);
  let badge = 0;
  const parts = annotations.map((mark) => {
    const hex = ANNOTATION_HEX[mark.color];
    const contrast = mark.color === 'white' || mark.color === 'yellow' ? '#111827' : '#ffffff';
    switch (mark.type) {
      case 'arrow': {
        const line = `x1="${mark.x1 * width}" y1="${mark.y1 * height}" x2="${mark.x2 * width}" y2="${mark.y2 * height}"`;
        return `<line ${line} stroke="#ffffff" stroke-opacity="0.7" stroke-width="${stroke * 2.4}" stroke-linecap="round"/><line ${line} stroke="${hex}" stroke-width="${stroke * 1.3}" stroke-linecap="round" marker-end="url(#arrow-${mark.color})"/>`;
      }
      case 'rect':
        return `<rect x="${mark.x * width}" y="${mark.y * height}" width="${mark.w * width}" height="${mark.h * height}" rx="${stroke * 1.5}" fill="none" stroke="${hex}" stroke-width="${stroke}"/>`;
      case 'ellipse':
        return `<ellipse cx="${(mark.x + mark.w / 2) * width}" cy="${(mark.y + mark.h / 2) * height}" rx="${(mark.w / 2) * width}" ry="${(mark.h / 2) * height}" fill="none" stroke="${hex}" stroke-width="${stroke}"/>`;
      case 'highlight':
        return `<rect x="${mark.x * width}" y="${mark.y * height}" width="${mark.w * width}" height="${mark.h * height}" rx="${stroke}" fill="${hex}" fill-opacity="0.32" stroke="${hex}" stroke-opacity="0.55" stroke-width="${stroke / 2}"/>`;
      case 'badge':
        badge += 1;
        return `<circle cx="${mark.x * width}" cy="${mark.y * height}" r="${stroke * 5.5}" fill="${hex}" stroke="#ffffff" stroke-width="${stroke * 0.8}"/><text x="${mark.x * width}" y="${mark.y * height}" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, Arial, sans-serif" font-size="${stroke * 6.5}" font-weight="700" fill="${contrast}">${badge}</text>`;
      case 'text': {
        const size = textSize(mark.size);
        return `<text x="${mark.x * width}" y="${mark.y * height}" font-family="Segoe UI, Arial, sans-serif" font-size="${size}" font-weight="700" fill="${hex}" stroke="${contrast}" stroke-width="${size * 0.16}" paint-order="stroke" stroke-linejoin="round" dominant-baseline="hanging">${escapeHtml(mark.text)}</text>`;
      }
      case 'pen': {
        let path = '';
        for (let index = 0; index + 1 < mark.points.length; index += 2) path += `${index === 0 ? 'M' : 'L'}${(mark.points[index]! * width).toFixed(1)},${(mark.points[index + 1]! * height).toFixed(1)} `;
        return `<path d="${path.trim()}" fill="none" stroke="${hex}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      default:
        return '';
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs>${markers.join('')}</defs>${parts.join('')}</svg>`;
}

const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('image'));
    image.src = url;
  });

/** L'image et ses annotations dessinées dessus (floutage compris), en une seule image. */
async function flatten(media: TestMedia): Promise<string | null> {
  try {
    const response = await fetch(testAssetUrl(media.asset), { credentials: 'same-origin' });
    if (!response.ok) return null;
    const url = URL.createObjectURL(await response.blob());
    try {
      const image = await loadImage(url);
      const natural = { width: image.naturalWidth || media.width || 1000, height: image.naturalHeight || media.height || 600 };
      const factor = Math.min(1, MAX_SIDE / Math.max(natural.width, natural.height));
      const width = Math.max(1, Math.round(natural.width * factor));
      const height = Math.max(1, Math.round(natural.height * factor));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(image, 0, 0, width, height);
      for (const mark of media.annotations) {
        if (mark.type !== 'blur') continue;
        const box = { x: mark.x * width, y: mark.y * height, w: mark.w * width, h: mark.h * height };
        context.save();
        context.beginPath();
        context.rect(box.x, box.y, box.w, box.h);
        context.clip();
        context.filter = `blur(${Math.max(6, Math.round(width * 0.012))}px)`;
        context.drawImage(image, 0, 0, width, height);
        context.filter = 'none';
        context.fillStyle = 'rgba(127, 127, 127, 0.18)';
        context.fillRect(box.x, box.y, box.w, box.h);
        context.restore();
      }
      const drawn = media.annotations.filter((mark) => mark.type !== 'blur');
      if (drawn.length) {
        const layer = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(annotationSvg(drawn, width, height))}`);
        context.drawImage(layer, 0, 0, width, height);
      }
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function noteHtml(note: TestNote, markdown: (text: string) => string): string {
  const meta = TEST_NOTE_META[note.kind];
  return `<div class="tp-note pdf-atom" style="--tone: ${meta.color}"><div class="tp-note-label">${escapeHtml(t(meta.label))}</div><div class="markdown">${markdown(note.text)}</div></div>`;
}

async function mediaHtml(media: readonly TestMedia[]): Promise<string> {
  const figures: string[] = [];
  for (const entry of media) {
    const caption = entry.caption ? `<figcaption>${escapeHtml(entry.caption)}</figcaption>` : '';
    if (entry.mime.startsWith('video/')) {
      figures.push(`<figure class="tp-figure"><p class="pdf-missing">▶ ${escapeHtml(entry.name)}</p>${caption}</figure>`);
      continue;
    }
    const image = await flatten(entry);
    figures.push(image ? `<figure class="tp-figure"><img src="${image}" alt="${escapeHtml(entry.caption || entry.name)}"/>${caption}</figure>` : `<figure class="tp-figure"><p class="pdf-missing">[${escapeHtml(entry.name)}]</p>${caption}</figure>`);
  }
  return figures.length ? `<div class="tp-media">${figures.join('')}</div>` : '';
}

export async function exportProcedurePdf(title: string, doc: TestProcedure, options: { spaceName: string; path: string; users: readonly UserSummaryDTO[] }): Promise<void> {
  const resolver = docResolver(options.users);
  const markdown = (text: string): string => (text.trim() ? renderMarkdown(text, resolver) : '<p class="tp-empty">—</p>');
  const numbers = itemNumbers(doc);
  const status = TEST_PROCEDURE_STATUS_META[doc.status];
  const priority = TEST_PRIORITY_META[doc.priority];
  const parts: string[] = [];
  parts.push(
    `<div class="tp-facts"><span class="tp-pill" style="--tone: ${status.color}">${escapeHtml(t(status.label))}</span><span class="tp-fact"><span class="tp-dot" style="background: ${priority.color}"></span>${escapeHtml(t('Importance : {level}', { level: t(priority.label) }))}</span><span class="tp-fact">${escapeHtml(t('{n} chapitre|{n} chapitres', { n: doc.chapters.length }))} · ${escapeHtml(t('{n} item|{n} items', { n: numbers.size }))}</span></div>`,
  );
  if (doc.description.trim() || doc.prerequisites.trim()) {
    parts.push('<div class="tp-intro">');
    if (doc.description.trim()) parts.push(`<div class="tp-block"><h4 class="tp-label">${escapeHtml(t('Objectif'))}</h4><div class="markdown">${markdown(doc.description)}</div></div>`);
    if (doc.prerequisites.trim()) parts.push(`<div class="tp-block"><h4 class="tp-label">${escapeHtml(t('Prérequis'))}</h4><div class="markdown">${markdown(doc.prerequisites)}</div></div>`);
    parts.push('</div>');
  }
  for (const [index, chapter] of doc.chapters.entries()) {
    parts.push(`<h2 class="tp-chapter"><span class="tp-chapter-number">${index + 1}</span>${escapeHtml(chapter.title || t('Sans titre'))}</h2>`);
    if (chapter.intro.trim()) parts.push(`<div class="markdown tp-chapter-intro">${markdown(chapter.intro)}</div>`);
    for (const step of chapter.steps) {
      if (step.type === 'note') {
        if (step.kind !== 'editor') parts.push(noteHtml(step, markdown));
        continue;
      }
      const notes = step.notes.filter((note) => note.kind !== 'editor').map((note) => noteHtml(note, markdown)).join('');
      parts.push(
        `<article class="tp-item pdf-atom"><div class="tp-number">${escapeHtml(numbers.get(step.id) ?? '')}</div><div class="tp-item-body">` +
          `<div class="tp-columns"><div><h4 class="tp-label">${escapeHtml(t('Action'))}</h4><div class="markdown">${markdown(step.action)}</div>${await mediaHtml(step.media)}</div>` +
          `<div><h4 class="tp-label">${escapeHtml(t('Résultat attendu'))}</h4><div class="markdown">${markdown(step.expected)}</div>${await mediaHtml(step.expectedMedia)}</div></div>` +
          `${notes}</div></article>`,
      );
    }
  }
  if (!doc.chapters.length) parts.push(`<p class="tp-empty">${escapeHtml(t('Procédure vide.'))}</p>`);
  const blob = await documentPdf({ title, subtitle: `${options.spaceName} · ${options.path}`, html: parts.join(''), css: PROCEDURE_CSS });
  downloadBlob(blob, pdfFileName(title));
}

const PROCEDURE_CSS = `
.fb-pdf .tp-facts { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: -6px 0 16px; color: #4b5563; font-size: 12px; }
.fb-pdf .tp-pill { padding: 2px 10px; border-radius: 999px; background: color-mix(in srgb, var(--tone) 14%, white); color: var(--tone); font-weight: 600; }
.fb-pdf .tp-fact { display: inline-flex; align-items: center; gap: 6px; }
.fb-pdf .tp-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; }
.fb-pdf .tp-intro { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 20px; margin-bottom: 18px; padding: 12px 14px; border: 1px solid #e5e7eb; border-radius: 10px; }
.fb-pdf .tp-label { margin: 0 0 4px; color: #6b7280; font-size: 10px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; }
.fb-pdf .tp-chapter { display: flex; align-items: center; gap: 10px; margin: 22px 0 10px; padding-bottom: 6px; border-bottom: 2px solid #ddd6fe; color: #111827; font-size: 17px; }
.fb-pdf .tp-chapter-number { display: inline-flex; align-items: center; justify-content: center; min-width: 26px; height: 26px; padding: 0 6px; border-radius: 8px; background: #8b5cf6; color: #ffffff; font-size: 13px; }
.fb-pdf .tp-chapter-intro { margin-bottom: 10px; color: #374151; }
.fb-pdf .tp-item { display: grid; grid-template-columns: 40px 1fr; gap: 10px; margin: 0 0 10px; padding: 12px; border: 1px solid #e5e7eb; border-radius: 10px; }
.fb-pdf .tp-number { align-self: start; padding: 3px 0; border-radius: 8px; background: #ede9fe; color: #6d28d9; font-size: 12px; font-weight: 700; text-align: center; }
.fb-pdf .tp-columns { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.fb-pdf .tp-item-body { min-width: 0; }
.fb-pdf .tp-media { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
.fb-pdf .tp-figure { margin: 0; }
.fb-pdf .tp-figure img { display: block; max-width: 100%; border: 1px solid #e5e7eb; border-radius: 6px; }
.fb-pdf .tp-figure figcaption { margin-top: 3px; color: #6b7280; font-size: 11px; }
.fb-pdf .tp-note { margin: 10px 0; padding: 8px 12px; border-left: 4px solid var(--tone); border-radius: 6px; background: color-mix(in srgb, var(--tone) 9%, white); }
.fb-pdf .tp-note-label { color: var(--tone); font-size: 10px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; }
.fb-pdf .tp-empty { color: #9ca3af; }
.fb-pdf .markdown > :first-child { margin-top: 0; }
.fb-pdf .markdown > :last-child { margin-bottom: 0; }
`;
