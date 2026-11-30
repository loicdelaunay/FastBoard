import { t } from '@/i18n';
import { openPdf } from './aiFiles';
import { UPLOAD_WEBP_QUALITY } from './image';

/**
 * PDF glissé dans une note, enregistré « optimisé » : chaque page devient une image WebP (lisible partout, légère pour
 * un document scanné ou une présentation), rangée avec les images de l'espace.
 */

/** Au-delà, la conversion serait trop longue et l'espace se remplirait d'images : le PDF reste un PDF. */
export const PDF_WEBP_MAX_PAGES = 60;
/** Largeur visée d'une page (un A4 à environ 190 ppp) : nette à l'écran, zoom compris. */
const PAGE_WIDTH = 1600;

export interface PdfWebp {
  /** Une image par page, dans l'ordre. */
  pages: File[];
  /** Taille totale des images. */
  bytes: number;
}

/** Nom de l'image d'une page : « Rapport - page 03.webp ». */
export function pdfPageName(pdfName: string, page: number, count: number): string {
  const base = pdfName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${base} - page ${String(page).padStart(String(count).length, '0')}.webp`;
}

/** Nombre de pages, ou une erreur claire (PDF protégé, illisible). */
async function load(file: File) {
  const task = await openPdf(await file.arrayBuffer());
  try {
    return { task, pdf: await task.promise };
  } catch (error) {
    void task.destroy();
    if ((error as Error).name === 'PasswordException') throw new Error(t('« {name} » est protégé par un mot de passe.', { name: file.name }));
    throw new Error(t('Impossible de lire le PDF « {name} ».', { name: file.name }));
  }
}

export async function pdfPageCount(file: File): Promise<number> {
  const { task, pdf } = await load(file);
  const count = pdf.numPages;
  void task.destroy();
  return count;
}

/** Convertit les pages en WebP ; `progress` reçoit la page terminée ; `cancelled` arrête au plus tôt. */
export async function pdfToWebp(file: File, progress: (done: number, total: number) => void, cancelled: () => boolean): Promise<PdfWebp | null> {
  const { task, pdf } = await load(file);
  try {
    if (pdf.numPages > PDF_WEBP_MAX_PAGES) throw new Error(t('Trop de pages pour l’optimiser ({n}, {max} au plus).', { n: pdf.numPages, max: PDF_WEBP_MAX_PAGES }));
    const pages: File[] = [];
    let bytes = 0;
    for (let number = 1; number <= pdf.numPages; number += 1) {
      if (cancelled()) return null;
      const page = await pdf.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, PAGE_WIDTH / base.width) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      // Fond blanc : une page sans fond deviendrait transparente, illisible en thème sombre.
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      page.cleanup();
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', UPLOAD_WEBP_QUALITY));
      canvas.width = 0;
      canvas.height = 0;
      if (!blob || blob.type !== 'image/webp') throw new Error(t('Ce navigateur ne sait pas créer d’images WebP.'));
      pages.push(new File([blob], pdfPageName(file.name, number, pdf.numPages), { type: 'image/webp' }));
      bytes += blob.size;
      progress(number, pdf.numPages);
    }
    return { pages, bytes };
  } finally {
    void task.destroy();
  }
}
