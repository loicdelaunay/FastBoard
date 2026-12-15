import { AI_LIMITS, aiImageUrl, type AiRenderRequest } from '@shared/ai';
import { t } from '@/i18n';

/**
 * Images dessinées pour l'assistant, à la demande du serveur pendant une réponse (le serveur ne dessine pas) : un
 * tableau blanc, entier ou une zone, d'après son aperçu SVG ; ou une image réduite (grande photo, SVG). Le résultat est
 * une image WebP (JPEG sinon) sur fond blanc, que tous les modèles avec vision savent lire. Et les schémas que
 * l'assistant dessine en SVG pour les enregistrer dans la documentation (`drawSvg`).
 */

function sourceOf(request: Exclude<AiRenderRequest, { kind: 'svg' }>): { url: string; maxSide: number } {
  if (request.kind === 'image') return { url: aiImageUrl(request.source), maxSide: request.maxSide };
  const query = new URLSearchParams({ width: String(request.width) });
  if (request.region) for (const key of ['x', 'y', 'w', 'h'] as const) query.set(key, String(request.region[key]));
  return { url: `/api/boards/nodes/${request.boardId}/preview?${query.toString()}`, maxSide: AI_LIMITS.renderWidthMax };
}

function load(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(t('Image illisible.')));
    image.src = url;
  });
}

function encode(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL('image/webp', quality);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
}

/**
 * Dessine un SVG écrit par l'assistant, pour l'enregistrer comme image : PNG de `width` pixels de large (WebP s'il est
 * trop lourd), à la hauteur que donne sa `viewBox`. Chargé comme une image, le SVG n'exécute rien et ne charge rien.
 */
export async function drawSvg(svg: string, width: number, background: string | null): Promise<string> {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName !== 'svg' || parsed.getElementsByTagName('parsererror').length) throw new Error(t('Dessin SVG invalide.'));
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box[2]! > 0 && box[3]! > 0;
  const ownWidth = parseFloat(root.getAttribute('width') ?? '');
  const ownHeight = parseFloat(root.getAttribute('height') ?? '');
  // Dessiné en vectoriel à la taille voulue (net), d'après ses proportions.
  if (!hasBox && ownWidth > 0 && ownHeight > 0) root.setAttribute('viewBox', `0 0 ${ownWidth} ${ownHeight}`);
  const ratio = hasBox ? box[3]! / box[2]! : ownWidth > 0 && ownHeight > 0 ? ownHeight / ownWidth : 0.625;
  const height = Math.max(1, Math.min(width * 4, Math.round(width * ratio)));
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const objectUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
  try {
    const image = await load(objectUrl);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error(t('Impossible de dessiner l’image dans ce navigateur.'));
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    const png = canvas.toDataURL('image/png');
    if (png.length <= AI_LIMITS.imageChars) return png;
    const webp = encode(canvas, 0.9);
    if (webp.length <= AI_LIMITS.imageChars) return webp;
    throw new Error(t('Image trop lourde pour l’assistant.'));
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function renderForAi(request: AiRenderRequest): Promise<string> {
  if (request.kind === 'svg') return drawSvg(request.svg, request.width, request.background);
  const { url, maxSide } = sourceOf(request);
  const response = await fetch(url, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(t('Image inaccessible ({status}).', { status: response.status }));
  const objectUrl = URL.createObjectURL(await response.blob());
  try {
    const image = await load(objectUrl);
    const width = image.naturalWidth || 800;
    const height = image.naturalHeight || 600;
    let scale = Math.min(1, maxSide / Math.max(width, height));
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error(t('Impossible de dessiner l’image dans ce navigateur.'));
      // Fond blanc : une image transparente se lit mal sur le fond (souvent noir) que lui donne le modèle.
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = encode(canvas, attempt ? 0.75 : 0.88);
      if (data.length <= AI_LIMITS.imageChars) return data;
      scale *= 0.7;
    }
    throw new Error(t('Image trop lourde pour l’assistant.'));
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
