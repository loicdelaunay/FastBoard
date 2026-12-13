import { reactive } from 'vue';
import type { MenuItem } from 'primevue/menuitem';
import type { GraphScope } from '@shared/graph';
import { t } from '@/i18n';

/**
 * Vue en graphe, ouverte d'un clic droit sur un espace (documentation, tableaux blancs, tests, projet) ou sur un élément
 * (note, ticket, tableau, procédure de test). Une seule fenêtre pour toute l'application (`GraphDialog`, dans `App.vue`).
 */
export const graphView = reactive<{ visible: boolean; scope: GraphScope; id: number; title: string }>({ visible: false, scope: 'doc', id: 0, title: '' });

export function openGraph(scope: GraphScope, id: number, title = ''): void {
  Object.assign(graphView, { visible: true, scope, id, title });
}

/** L'entrée « Vue en graphe » d'un menu contextuel. */
export function graphMenuItem(scope: GraphScope, id: number, title = ''): MenuItem {
  const space = scope === 'docSpace' || scope === 'boardSpace' || scope === 'testSpace' || scope === 'project';
  return { label: space ? t('Vue en graphe de l’espace') : t('Vue en graphe'), icon: 'pi pi-sitemap', command: () => openGraph(scope, id, title) };
}
