import { t } from '@/i18n';
import { notify } from '@/utils/notify';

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
