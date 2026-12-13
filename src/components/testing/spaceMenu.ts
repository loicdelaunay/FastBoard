import type { MenuItem } from 'primevue/menuitem';
import type { TestSpaceDTO } from '@shared/testing';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { downloadTestExport } from '@/components/testing/transfer';

/** Entrées du menu d'un espace de tests propres au module (export…), partagées par la liste et l'espace ouvert. */
export function testSpaceMenuExtras(space: TestSpaceDTO): MenuItem[] {
  return [
    { separator: true },
    { label: t('Exporter l’espace (.zip)'), icon: 'pi pi-download', disabled: connection.offline, command: () => void downloadTestExport('space', space.id) },
  ];
}
