import { intlLocale, t } from '@/i18n';
import { isInlineImage } from '@shared/attachments';
import type { AttachmentDTO } from '@shared/types';

/** « 1,4 Mo », « 320 Ko »… */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} ${t('o')}`;
  }
  const units = [t('Ko'), t('Mo'), t('Go')];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString(intlLocale(), { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[unit]}`;
}

/**
 * Adresse de téléchargement ; `inline` affiche l'image dans la page (vignette, aperçu). Le nom et la taille y figurent :
 * une image remplacée a une autre adresse, le navigateur ne ressert pas l'ancienne.
 */
export function attachmentUrl(attachment: Pick<AttachmentDTO, 'id'> & Partial<Pick<AttachmentDTO, 'name' | 'size'>>, inline = false): string {
  const version = attachment.size !== undefined ? `v=${attachment.size}-${encodeURIComponent(attachment.name ?? '')}` : '';
  const query = [inline ? 'inline=1' : '', version].filter(Boolean).join('&');
  return `/api/attachments/${attachment.id}/download${query ? `?${query}` : ''}`;
}

/** Lance un téléchargement servi par l'API, sans quitter la page. */
export function downloadFrom(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
}

/** Propose au téléchargement un fichier fabriqué dans la page (PDF…). */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function isImageAttachment(attachment: Pick<AttachmentDTO, 'mime'>): boolean {
  return isInlineImage(attachment.mime);
}

/** Icône PrimeIcons d'un fichier non image, d'après son type puis son extension. */
export function fileIcon(attachment: Pick<AttachmentDTO, 'mime' | 'name'>): string {
  const extension = attachment.name.split('.').pop()?.toLowerCase() ?? '';
  if (attachment.mime === 'application/pdf' || extension === 'pdf') return 'pi pi-file-pdf';
  if (['xls', 'xlsx', 'ods', 'csv'].includes(extension)) return 'pi pi-file-excel';
  if (['doc', 'docx', 'odt', 'rtf'].includes(extension)) return 'pi pi-file-word';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'tgz'].includes(extension)) return 'pi pi-box';
  if (attachment.mime.startsWith('video/')) return 'pi pi-video';
  if (attachment.mime.startsWith('audio/')) return 'pi pi-volume-up';
  if (attachment.mime.startsWith('image/')) return 'pi pi-image';
  return 'pi pi-file';
}
