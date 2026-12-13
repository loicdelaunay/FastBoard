import type { MenuItem } from 'primevue/menuitem';
import type { TestSpaceDTO } from '@shared/testing';
import { graphMenuItem } from '@/composables/useGraphView';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { downloadTestExport, importTestArchiveInto } from '@/components/testing/transfer';

/** Entrées du menu d'un espace de tests propres au module (graphe, export, import), partagées par la liste et l'espace ouvert. */
export function testSpaceMenuExtras(space: TestSpaceDTO): MenuItem[] {
  return [
    graphMenuItem('testSpace', space.id, space.name),
    { separator: true },
    { label: t('Exporter l’espace (.zip)'), icon: 'pi pi-download', disabled: connection.offline, command: () => void downloadTestExport('space', space.id) },
    ...(space.role !== 'reader' ? [{ label: t('Importer une archive (.zip)…'), icon: 'pi pi-upload', disabled: connection.offline, command: () => void importTestArchiveInto(space.id) }] : []),
  ];
}
