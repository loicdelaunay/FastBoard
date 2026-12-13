import type { TestImportResultDTO } from '@shared/testing';
import { api } from '@/api';
import { t } from '@/i18n';
import { notify, notifyError } from '@/utils/notify';

/**
 * Télécharge l'export d'un espace de tests ou d'une procédure : une archive .zip avec le JSON lisible
 * (`fastboard-tests.json`) et un dossier des images et GIF. Le navigateur suit le lien : le fichier arrive dans ses
 * téléchargements, sans passer par la mémoire de la page.
 */
export function downloadTestExport(kind: 'space' | 'procedure', id: number): void {
  const link = document.createElement('a');
  link.href = kind === 'space' ? `/api/tests/spaces/${id}/export` : `/api/tests/nodes/${id}/export`;
  link.rel = 'noopener';
  link.download = '';
  document.body.append(link);
  link.click();
  link.remove();
  notify('info', t('Export en préparation'), t('L’archive arrive dans vos téléchargements.'));
}

/** Demande une archive .zip à la personne (`null` : elle a renoncé). */
export function pickTestArchive(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

/** Message de fin d'import : ce qui a été repris, et ce qui a été écarté. */
export function notifyTestImport(result: TestImportResultDTO): void {
  const procedures = result.nodes.filter((node) => node.kind !== 'folder').length;
  const detail = [t('{n} procédure ou modèle|{n} procédures ou modèles', { n: procedures }), t('{n} image|{n} images', { n: result.assets })].join(' · ');
  notify('success', t('Import terminé'), result.skipped ? `${detail} · ${t('{n} entrée écartée|{n} entrées écartées', { n: result.skipped })}` : detail);
}

/** Importe une archive choisie par la personne dans un espace, sous `folder` ; rend ce qui a été créé. */
export async function importTestArchiveInto(spaceId: number, folder = ''): Promise<TestImportResultDTO | null> {
  const archive = await pickTestArchive();
  if (!archive) return null;
  try {
    const result = await api.testImport(spaceId, archive, folder);
    notifyTestImport(result);
    return result;
  } catch (error) {
    notifyError(error);
    return null;
  }
}
