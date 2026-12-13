import { createRouter, createWebHistory } from 'vue-router';
import { useAppStore } from '@/stores/app';
import { useAuthStore } from '@/stores/auth';
import { connection } from '@/offline/connection';
import { t } from '@/i18n';
import { notify } from '@/utils/notify';

export const PROJECT_VIEWS = ['analyzer', 'list', 'kanban', 'gantt', 'activity'] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

const VIEW_STORAGE_KEY = 'fb.view';
/** Dernière vue de « Mon tableau » (à part de celle des projets). */
const MY_VIEW_STORAGE_KEY = 'fb.myView';
/** Dernier onglet de l'Accueil : « Accueil » ou « Mon tableau ». */
const HOME_TAB_STORAGE_KEY = 'fb.homeTab';

function lastHomeTab(): 'home' | 'board' {
  try {
    return localStorage.getItem(HOME_TAB_STORAGE_KEY) === 'board' ? 'board' : 'home';
  } catch {
    return 'home';
  }
}

function rememberHomeTab(tab: 'home' | 'board'): void {
  try {
    localStorage.setItem(HOME_TAB_STORAGE_KEY, tab);
  } catch {
    /* stockage indisponible */
  }
}

export function lastProjectView(key = VIEW_STORAGE_KEY): ProjectView {
  try {
    const stored = localStorage.getItem(key);
    if (stored && (PROJECT_VIEWS as readonly string[]).includes(stored)) {
      return stored as ProjectView;
    }
  } catch {
    /* stockage indisponible */
  }
  return 'kanban';
}

function rememberView(view: string, key = VIEW_STORAGE_KEY): void {
  try {
    localStorage.setItem(key, view);
  } catch {
    /* stockage indisponible */
  }
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue'), meta: { public: true } },
    // Site web d'un espace de documentation : sans la navigation, et sans compte s'il est public.
    { path: '/t/:slug', name: 'board-share', component: () => import('@/views/boards/BoardShareView.vue'), meta: { public: true, bare: true } },
    { path: '/wiki/:slug/:nodeId(\\d+)?', name: 'wiki', component: () => import('@/views/WikiView.vue'), meta: { public: true, bare: true } },
    // Accueil : la page d'accueil et « Mon tableau » (mes tickets de tous mes projets, avec les vues d'un projet), sous
    // une même barre où leurs onglets ne bougent pas.
    {
      path: '/accueil',
      component: () => import('@/views/HomeShell.vue'),
      children: [
        { path: '', name: 'home', component: () => import('@/views/HomeView.vue') },
        {
          path: 'tableau',
          component: () => import('@/views/MyBoardLayout.vue'),
          children: [
        { path: '', name: 'my-board', redirect: (to) => ({ name: `my-${lastProjectView(MY_VIEW_STORAGE_KEY)}`, query: to.query }) },
        { path: 'analyse', name: 'my-analyzer', component: () => import('@/views/project/AnalyzerView.vue'), meta: { view: 'analyzer', personal: true } },
        { path: 'liste', name: 'my-list', component: () => import('@/views/project/ListView.vue'), meta: { view: 'list', personal: true } },
        { path: 'kanban', name: 'my-kanban', component: () => import('@/views/project/KanbanView.vue'), meta: { view: 'kanban', personal: true } },
        { path: 'gantt', name: 'my-gantt', component: () => import('@/views/project/GanttView.vue'), meta: { view: 'gantt', personal: true } },
        { path: 'activite', name: 'my-activity', component: () => import('@/views/project/ActivityView.vue'), meta: { view: 'activity', personal: true } },
          ],
        },
      ],
    },
    { path: '/', name: 'projects', component: () => import('@/views/ProjectsView.vue') },
    { path: '/documentation', name: 'docs', component: () => import('@/views/docs/DocSpacesView.vue'), meta: { docs: true } },
    { path: '/documentation/f/:nodeId(\\d+)', name: 'doc-file', component: () => import('@/views/docs/DocFileRedirect.vue'), meta: { docs: true } },
    { path: '/documentation/:spaceId(\\d+)', name: 'doc-space', component: () => import('@/views/docs/DocSpaceView.vue'), meta: { docs: true } },
    { path: '/tableaux', name: 'boards', component: () => import('@/views/boards/BoardSpacesView.vue'), meta: { boards: true } },
    { path: '/tableaux/t/:boardId(\\d+)', name: 'board-file', component: () => import('@/views/boards/BoardFileRedirect.vue'), meta: { boards: true } },
    { path: '/tableaux/:spaceId(\\d+)', name: 'board-space', component: () => import('@/views/boards/BoardSpaceView.vue'), meta: { boards: true } },
    { path: '/tests', name: 'tests', component: () => import('@/views/testing/TestSpacesView.vue'), meta: { tests: true } },
    { path: '/tests/p/:nodeId(\\d+)', name: 'test-file', component: () => import('@/views/testing/TestFileRedirect.vue'), meta: { tests: true } },
    { path: '/tests/:spaceId(\\d+)', name: 'test-space', component: () => import('@/views/testing/TestSpaceView.vue'), meta: { tests: true } },
    { path: '/etiquettes/:snapshotId(\\d+)', name: 'snapshot', component: () => import('@/views/SnapshotView.vue') },
    { path: '/search', name: 'search', component: () => import('@/views/SearchView.vue') },
    { path: '/notifications', name: 'notifications', component: () => import('@/views/NotificationsView.vue') },
    { path: '/groupes', name: 'groups', component: () => import('@/views/GroupsView.vue') },
    { path: '/users/:id(\\d+)', name: 'user', component: () => import('@/views/UserView.vue') },
    { path: '/assistant', name: 'assistant', component: () => import('@/views/AssistantView.vue'), meta: { permission: 'ai.use' } },
    {
      path: '/p/:projectId(\\d+)',
      component: () => import('@/views/project/ProjectLayout.vue'),
      children: [
        { path: '', name: 'project', redirect: (to) => ({ name: lastProjectView(), params: to.params, query: to.query }) },
        { path: 'analyzer', name: 'analyzer', component: () => import('@/views/project/AnalyzerView.vue'), meta: { view: 'analyzer' } },
        { path: 'list', name: 'list', component: () => import('@/views/project/ListView.vue'), meta: { view: 'list' } },
        { path: 'kanban', name: 'kanban', component: () => import('@/views/project/KanbanView.vue'), meta: { view: 'kanban' } },
        { path: 'gantt', name: 'gantt', component: () => import('@/views/project/GanttView.vue'), meta: { view: 'gantt' } },
        { path: 'activity', name: 'activity', component: () => import('@/views/project/ActivityView.vue'), meta: { view: 'activity' } },
        { path: 'settings', name: 'settings', component: () => import('@/views/project/SettingsView.vue'), meta: { view: 'settings' } },
      ],
    },
    {
      path: '/admin',
      component: () => import('@/views/admin/AdminLayout.vue'),
      meta: { admin: true },
      children: [
        {
          path: '',
          name: 'admin',
          // Première page d'administration autorisée pour l'utilisateur.
          redirect: () => {
            const auth = useAuthStore();
            if (auth.can('users.view')) return { name: 'admin-users' };
            if (auth.can('roles.manage')) return { name: 'admin-roles' };
            if (auth.can('tokens.manage')) return { name: 'admin-tokens' };
            if (auth.can('monitoring.view')) return { name: 'admin-performance' };
            if (auth.can('logs.view')) return { name: 'admin-logs' };
            if (auth.can('backups.manage')) return { name: 'admin-backups' };
            if (auth.can('settings.manage')) return { name: 'admin-branding' };
            if (auth.can('ai.manage')) return { name: 'admin-ai' };
            if (auth.can('auth.manage')) return { name: 'admin-auth' };
            if (auth.can('docs.manage')) return { name: 'admin-docs' };
            if (auth.can('boards.manage')) return { name: 'admin-boards' };
            if (auth.can('tests.manage')) return { name: 'admin-tests' };
            if (auth.can('system.manage')) return { name: 'admin-https' };
            return { name: 'admin-service' };
          },
        },
        { path: 'users', name: 'admin-users', component: () => import('@/views/admin/UsersView.vue'), meta: { permission: 'users.view' } },
        { path: 'roles', name: 'admin-roles', component: () => import('@/views/admin/RolesView.vue'), meta: { permission: 'roles.manage' } },
        { path: 'tokens', name: 'admin-tokens', component: () => import('@/views/admin/TokensView.vue'), meta: { permission: 'tokens.manage' } },
        { path: 'performance', name: 'admin-performance', component: () => import('@/views/admin/PerformanceView.vue'), meta: { permission: 'monitoring.view' } },
        { path: 'logs', name: 'admin-logs', component: () => import('@/views/admin/LogsView.vue'), meta: { permission: 'logs.view' } },
        { path: 'backups', name: 'admin-backups', component: () => import('@/views/admin/BackupsView.vue'), meta: { permission: 'backups.manage' } },
        { path: 'branding', name: 'admin-branding', component: () => import('@/views/admin/BrandingView.vue'), meta: { permission: 'settings.manage' } },
        { path: 'maintenance', name: 'admin-maintenance', component: () => import('@/views/admin/MaintenanceView.vue'), meta: { permission: 'settings.manage' } },
        { path: 'documentation', name: 'admin-docs', component: () => import('@/views/admin/DocumentationView.vue'), meta: { permission: 'docs.manage' } },
        { path: 'tableaux', name: 'admin-boards', component: () => import('@/views/admin/BoardsView.vue'), meta: { permission: 'boards.manage' } },
        { path: 'tests', name: 'admin-tests', component: () => import('@/views/admin/TestsView.vue'), meta: { permission: 'tests.manage' } },
        { path: 'auth', name: 'admin-auth', component: () => import('@/views/admin/AuthView.vue'), meta: { permission: 'auth.manage' } },
        { path: 'ai', name: 'admin-ai', component: () => import('@/views/admin/AiView.vue'), meta: { permission: 'ai.manage' } },
        { path: 'https', name: 'admin-https', component: () => import('@/views/admin/HttpsView.vue'), meta: { permission: 'system.manage' } },
        { path: 'service', name: 'admin-service', component: () => import('@/views/admin/ServiceView.vue'), meta: { permission: 'system.manage' } },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
  // Seule l'ancre change (l'endroit lu d'une note, mis à jour en lisant) : la page ne remonte pas.
  scrollBehavior: (to, from) => (to.path === from.path && JSON.stringify(to.query) === JSON.stringify(from.query) ? false : { top: 0 }),
});

router.beforeEach((to, from) => {
  const auth = useAuthStore();
  if (to.meta.public) {
    return auth.isAuthenticated && to.name === 'login' ? { name: 'home' } : true;
  }
  if (!auth.isAuthenticated) {
    // Sans réseau, la session n'a pas pu être vérifiée : l'écran « Hors ligne » s'affiche à la place de la connexion.
    if (auth.offline) return true;
    return { name: 'login', query: to.fullPath !== '/' && to.fullPath !== '/accueil' ? { redirect: to.fullPath } : {} };
  }
  if (to.meta.admin && !auth.canAdmin) {
    return { path: '/' };
  }
  if (typeof to.meta.permission === 'string' && !auth.can(to.meta.permission)) {
    return { name: 'projects' };
  }
  if (to.meta.docs && !useAppStore().info.docs) {
    return { name: 'projects' };
  }
  if (to.meta.boards && !useAppStore().info.boards) {
    return { name: 'projects' };
  }
  if (to.meta.tests && !useAppStore().info.tests) {
    return { name: 'projects' };
  }
  // Arrivée sur l'Accueil depuis ailleurs (barre latérale, connexion) : le dernier onglet choisi.
  if (to.name === 'home' && !from.path.startsWith('/accueil') && lastHomeTab() === 'board') {
    return { name: 'my-board' };
  }
  return true;
});

router.afterEach((to) => {
  if (to.name === 'home') rememberHomeTab('home');
  else if (to.path.startsWith('/accueil/tableau')) rememberHomeTab('board');
  if (typeof to.meta.view === 'string' && to.meta.view !== 'settings') {
    rememberView(to.meta.view, to.meta.personal ? MY_VIEW_STORAGE_KEY : VIEW_STORAGE_KEY);
  }
});

// Hors ligne, un écran jamais ouvert sur cet appareil n'y est pas : on le dit, plutôt que de ne rien faire.
// (Sans serveur, une navigation qui échoue vient d'un morceau de l'interface qui manque : module ou styles à précharger.)
router.onError(() => {
  if (connection.offline) notify('warn', t('Serveur injoignable : lecture seule'), t('Cet écran n’a pas encore été ouvert sur cet appareil : il s’ouvrira au retour du serveur.'));
});

export default router;
