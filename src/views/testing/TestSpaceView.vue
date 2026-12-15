<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useTabTitle } from '@/utils/tabTitle';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import Menu from 'primevue/menu';
import SelectButton from 'primevue/selectbutton';
import type { MenuItem } from 'primevue/menuitem';
import { useConfirm } from 'primevue/useconfirm';
import { TEST_PROCEDURE_STATUS_META, TEST_PROCEDURE_STATUSES, TEST_RUN_META, testTitle, type TestNodeDTO, type TestRunDTO } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import FavoriteStar from '@/components/common/FavoriteStar.vue';
import SpaceRoleIcon from '@/components/common/SpaceRoleIcon.vue';
import TestCampaigns from '@/components/testing/TestCampaigns.vue';
import TestHistoryDialog from '@/components/testing/TestHistoryDialog.vue';
import TestMembersDialog from '@/components/testing/TestMembersDialog.vue';
import TestProcedureEditor from '@/components/testing/TestProcedureEditor.vue';
import TestRunView from '@/components/testing/TestRunView.vue';
import SpaceSnapshotsDialog from '@/components/common/SpaceSnapshotsDialog.vue';
import TestSpaceDialog from '@/components/testing/TestSpaceDialog.vue';
import TestTrashDialog from '@/components/testing/TestTrashDialog.vue';
import TestTree from '@/components/testing/TestTree.vue';
import { testSpaceMenuExtras } from '@/components/testing/spaceMenu';
import { importTestArchiveInto } from '@/components/testing/transfer';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { useAuthStore } from '@/stores/auth';
import { useTestingStore } from '@/stores/testing';
import { formatRelative } from '@/utils/format';
import { notify, notifyError } from '@/utils/notify';

/** Un espace de tests : l'arbre des procédures à gauche ; la procédure ouverte, les campagnes ou une exécution à droite. */
const route = useRoute();
const router = useRouter();
const store = useTestingStore();
const auth = useAuthStore();
const confirm = useConfirm();

const spaceId = computed(() => Number(route.params.spaceId));
const queryNumber = (key: string): number | null => {
  const raw = Array.isArray(route.query[key]) ? route.query[key][0] : route.query[key];
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
};
const procedureId = computed(() => queryNumber('procedure'));
const campaignId = computed(() => queryNumber('campaign'));
const runId = computed(() => queryNumber('run'));
const tab = computed<'procedures' | 'campaigns'>(() => (route.query.tab === 'campaigns' || campaignId.value !== null ? 'campaigns' : 'procedures'));
const focusItem = computed(() => (typeof route.query.item === 'string' ? route.query.item : null));

const failed = ref(false);
const users = ref<UserSummaryDTO[]>([]);
void api.directory().then((result) => (users.value = result.users), () => undefined);

watch(
  spaceId,
  async (id) => {
    failed.value = false;
    try {
      await store.openSpace(id);
    } catch {
      failed.value = true;
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => store.closeSpace());

const treeNodes = computed(() => store.nodes.filter((node) => node.kind !== 'template'));
const templates = computed(() => store.nodes.filter((node) => node.kind === 'template').sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base' })));
const procedures = computed(() => store.nodes.filter((node) => node.kind === 'procedure'));
const opened = computed(() => store.nodes.find((node) => node.id === procedureId.value) ?? null);
/** Bascule Lecture / Édition : à côté des onglets, quand une procédure est ouverte et qu'on peut l'écrire. */
const showModes = computed(() => store.canEdit && runId.value === null && tab.value === 'procedures' && opened.value !== null && opened.value.kind !== 'folder');
const modes = computed(() => [
  { value: 'read', label: t('Lecture'), icon: 'pi pi-book' },
  { value: 'edit', label: t('Édition'), icon: 'pi pi-pencil' },
]);
useTabTitle(() => (opened.value ? { label: testTitle(opened.value.path), kind: 'tests' } : store.space ? { label: store.space.name, kind: 'tests' } : null));
const busyIds = computed(() => new Set(store.editors.filter((editor) => editor.userId !== auth.user?.id && editor.nodeId !== null).map((editor) => editor.nodeId!)));
const treeHidden = ref(false);

function go(query: Record<string, string | undefined>): void {
  const next = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined)) as Record<string, string>;
  void router.push({ query: next });
}
const open = (nodeId: number) => go({ procedure: String(nodeId) });
const openRun = (id: number) => go({ run: String(id) });
const showCampaigns = () => go({ tab: 'campaigns' });
const showProcedures = () => go({});

// --- Création, renommage ---
const nameDialog = ref<{ kind: 'procedure' | 'folder' | 'template' | 'rename' | 'fromTemplate'; folder: string; node?: TestNodeDTO } | null>(null);
const nameValue = ref('');
const nameBusy = ref(false);
const nameTitle = computed(() => {
  switch (nameDialog.value?.kind) {
    case 'folder':
      return t('Nouveau dossier');
    case 'template':
      return t('Nouveau modèle');
    case 'rename':
      return t('Renommer');
    case 'fromTemplate':
      return t('Nouvelle procédure depuis « {name} »', { name: testTitle(nameDialog.value.node?.path ?? '') });
    default:
      return t('Nouvelle procédure');
  }
});

function askCreate(kind: 'procedure' | 'folder' | 'template', folder: string): void {
  nameDialog.value = { kind, folder: kind === 'template' ? '' : folder };
  nameValue.value = '';
}
function askRename(node: TestNodeDTO): void {
  nameDialog.value = { kind: 'rename', folder: '', node };
  nameValue.value = testTitle(node.path);
}
function askFromTemplate(template: TestNodeDTO): void {
  nameDialog.value = { kind: 'fromTemplate', folder: '', node: template };
  nameValue.value = testTitle(template.path);
}

async function submitName(): Promise<void> {
  const dialog = nameDialog.value;
  const name = nameValue.value.trim().replace(/\//g, ' ');
  if (!dialog || !name) return;
  nameBusy.value = true;
  try {
    if (dialog.kind === 'rename' && dialog.node) {
      const parent = dialog.node.kind === 'template' || !dialog.node.path.includes('/') ? '' : dialog.node.path.slice(0, dialog.node.path.lastIndexOf('/'));
      await api.testMoveNode(dialog.node.id, parent ? `${parent}/${name}` : name);
    } else if (dialog.kind === 'fromTemplate' && dialog.node) {
      const { node } = await api.testCreateNode(spaceId.value, { path: name, kind: 'procedure', templateId: dialog.node.id });
      open(node.id);
    } else {
      const kind = dialog.kind === 'rename' || dialog.kind === 'fromTemplate' ? 'procedure' : dialog.kind;
      const { node } = await api.testCreateNode(spaceId.value, { path: dialog.folder ? `${dialog.folder}/${name}` : name, kind });
      if (kind !== 'folder') open(node.id);
    }
    nameDialog.value = null;
  } catch (error) {
    notifyError(error);
  } finally {
    nameBusy.value = false;
  }
}

async function move(node: TestNodeDTO, folder: string): Promise<void> {
  try {
    const name = testTitle(node.path);
    await api.testMoveNode(node.id, folder ? `${folder}/${name}` : name);
  } catch (error) {
    notifyError(error, t('Déplacement impossible'));
  }
}

async function duplicate(node: TestNodeDTO, kind?: 'template'): Promise<void> {
  try {
    const { node: copy } = await api.testDuplicate(node.id, kind ? { kind } : {});
    notify('success', kind ? t('Modèle enregistré') : t('Procédure dupliquée'));
    open(copy.id);
  } catch (error) {
    notifyError(error);
  }
}

function remove(node: TestNodeDTO): void {
  confirm.require({
    header: t('Mettre « {name} » à la corbeille ?', { name: testTitle(node.path) }),
    message: node.kind === 'folder' ? t('Le dossier part avec tout ce qu’il contient.') : t('Ses exécutions passées restent lisibles.'),
    icon: 'pi pi-trash',
    acceptLabel: t('Mettre à la corbeille'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        await api.testDeleteNode(node.id);
        if (node.id === procedureId.value) showProcedures();
      } catch (error) {
        notifyError(error);
      }
    },
  });
}

// --- Export PDF d'une procédure (clic droit dans l'arbre) ---
const pdfBusy = ref(false);
async function exportPdf(node: TestNodeDTO): Promise<void> {
  if (pdfBusy.value) return;
  pdfBusy.value = true;
  notify('info', t('PDF en préparation'), t('« {name} » arrive dans vos téléchargements dans un instant.', { name: testTitle(node.path) }));
  try {
    const [{ procedure }, { exportProcedurePdf }] = await Promise.all([api.testProcedure(node.id), import('@/components/testing/procedurePdf')]);
    await exportProcedurePdf(testTitle(node.path), procedure, { spaceName: store.space?.name ?? '', path: node.path, users: users.value });
  } catch (error) {
    notifyError(error, t('Export PDF impossible'));
  } finally {
    pdfBusy.value = false;
  }
}

// --- Espace ---
const membersOpen = ref(false);
const settingsOpen = ref(false);
const trashOpen = ref(false);
const historyOpen = ref(false);
const snapshotsOpen = ref(false);
const spaceMenu = ref<InstanceType<typeof Menu> | null>(null);
const spaceMenuItems = computed<MenuItem[]>(() => [
  { label: t('Membres'), icon: 'pi pi-users', command: () => (membersOpen.value = true) },
  ...(store.isOwner ? [{ label: t('Modifier l’espace'), icon: 'pi pi-pencil', command: () => (settingsOpen.value = true) }] : []),
  { label: t('Corbeille'), icon: 'pi pi-trash', command: () => (trashOpen.value = true) },
  { label: t('Étiquettes de l’espace…'), icon: 'pi pi-tag', command: () => (snapshotsOpen.value = true) },
  ...(store.space ? testSpaceMenuExtras(store.space) : []),
]);

// --- Vue d'ensemble ---
const statusCounts = computed(() => TEST_PROCEDURE_STATUSES.map((status) => ({ status, count: procedures.value.filter((node) => node.status === status).length })));
const recent = computed(() => [...procedures.value].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 8));
const myRuns = ref<TestRunDTO[]>([]);
watch(
  () => [spaceId.value, procedureId.value, runId.value, tab.value] as const,
  async ([id, procedure, run, current]) => {
    if (procedure !== null || run !== null || current !== 'procedures') return;
    try {
      myRuns.value = (await api.testMyRuns()).runs.filter((entry) => entry.spaceId === id);
    } catch {
      myRuns.value = [];
    }
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="failed || store.revoked" class="page state">
    <i class="pi pi-lock icon"></i>
    <h2>{{ store.revoked ? $t('Vous n’avez plus accès à cet espace') : $t('Espace introuvable') }}</h2>
    <p class="muted">{{ $t('Il a peut-être été supprimé, ou vous n’y avez pas accès.') }}</p>
    <Button :label="$t('Tous les espaces de tests')" severity="secondary" outlined @click="router.push({ name: 'tests' })" />
  </div>

  <div v-else-if="store.space" class="space" :class="{ 'tree-hidden': treeHidden }">
    <aside v-show="!treeHidden" class="tree-col">
      <TestTree
        class="tree"
        :nodes="treeNodes"
        :templates="templates"
        :selected-id="procedureId"
        :editable="store.canEdit"
        :busy-ids="busyIds"
        @open="open"
        @create="askCreate"
        @rename="askRename"
        @remove="remove"
        @duplicate="duplicate"
        @save-template="(node) => duplicate(node, 'template')"
        @from-template="askFromTemplate"
        @move="move"
        @import-here="(folder) => store.space && void importTestArchiveInto(store.space.id, folder)"
        @export-pdf="exportPdf"
        @collapse="treeHidden = true"
      />
      <footer class="space-foot">
        <button type="button" class="space-name" @click="showProcedures">
          <i class="pi pi-verified"></i>
          <strong class="truncate">{{ store.space.name }}</strong>
        </button>
        <Button v-tooltip.top="$t('Membres')" icon="pi pi-users" text rounded size="small" severity="secondary" :aria-label="$t('Membres')" @click="membersOpen = true" />
        <Button v-tooltip.top="$t('Réglages de l’espace')" icon="pi pi-cog" text rounded size="small" severity="secondary" :aria-label="$t('Réglages de l’espace')" aria-haspopup="true" @click="spaceMenu?.toggle($event)" />
        <Menu ref="spaceMenu" :model="spaceMenuItems" popup />
      </footer>
    </aside>

    <main class="main">
      <header class="head">
        <Button v-if="treeHidden" v-tooltip.bottom="$t('Afficher les procédures')" icon="pi pi-angle-double-right" text rounded size="small" severity="secondary" :aria-label="$t('Afficher les procédures')" @click="treeHidden = false" />
        <nav class="tabs" :aria-label="$t('Sections de l’espace')">
          <button type="button" class="tab" :class="{ active: tab === 'procedures' && runId === null }" data-test="tab-procedures" @click="showProcedures"><i class="pi pi-list-check"></i> {{ $t('Procédures') }}</button>
          <button type="button" class="tab" :class="{ active: tab === 'campaigns' || runId !== null }" data-test="tab-campaigns" @click="showCampaigns"><i class="pi pi-flag"></i> {{ $t('Campagnes') }}</button>
        </nav>
        <!-- Procédure ouverte : la lire comme un mode opératoire, ou l'écrire. -->
        <SelectButton
          v-if="showModes"
          :model-value="store.procedureMode"
          :options="modes"
          option-value="value"
          :allow-empty="false"
          size="small"
          class="modes"
          :aria-label="$t('Mode')"
          data-test="procedure-mode"
          @update:model-value="(value) => store.setProcedureMode(value)"
        >
          <template #option="{ option }"><i :class="option.icon"></i> {{ option.label }}</template>
        </SelectButton>
        <span class="grow"></span>
        <SpaceRoleIcon v-if="store.space.adminAccess" :role="store.space.role" admin-access tooltip="bottom" />
        <FavoriteStar kind="tests" :id="store.space.id" />
      </header>

      <TestRunView v-if="runId !== null" :key="`run-${runId}`" :run-id="runId" :users="users" @close="router.back()" @open-procedure="open" />
      <TestCampaigns v-else-if="tab === 'campaigns'" :space-id="spaceId" :campaign-id="campaignId" :users="users" @open-run="openRun" @open-campaign="(id) => go(id === null ? { tab: 'campaigns' } : { campaign: String(id) })" />
      <TestProcedureEditor
        v-else-if="opened && opened.kind !== 'folder'"
        :key="opened.id"
        :node-id="opened.id"
        :space-id="spaceId"
        :users="users"
        :focus-item="focusItem"
        @open="open"
        @closed="showProcedures"
        @run="openRun"
        @history="historyOpen = true"
      />
      <div v-else class="overview">
        <section class="welcome">
          <h1>{{ store.space.name }}</h1>
          <p class="muted">{{ store.space.description || $t('Les procédures se rangent dans l’arbre à gauche ; les campagnes les font passer.') }}</p>
          <div class="welcome-actions">
            <Button v-if="store.canEdit" :label="$t('Nouvelle procédure')" icon="pi pi-file-plus" :disabled="connection.offline" data-test="overview-new" @click="askCreate('procedure', '')" />
            <Button :label="$t('Campagnes')" icon="pi pi-flag" severity="secondary" outlined @click="showCampaigns" />
          </div>
        </section>
        <section class="stats">
          <div v-for="entry in statusCounts" :key="entry.status" class="card stat" :style="{ '--stat': TEST_PROCEDURE_STATUS_META[entry.status].color }">
            <i :class="TEST_PROCEDURE_STATUS_META[entry.status].icon"></i>
            <strong>{{ entry.count }}</strong>
            <span class="muted small">{{ $t(TEST_PROCEDURE_STATUS_META[entry.status].label) }}</span>
          </div>
        </section>
        <div class="columns">
          <section v-if="myRuns.length" class="card panel">
            <h3><i class="pi pi-user"></i> {{ $t('Mes tests à passer') }}</h3>
            <ul class="list">
              <li v-for="run in myRuns" :key="run.id">
                <button type="button" class="line" @click="openRun(run.id)">
                  <i :class="TEST_RUN_META[run.status].icon" :style="{ color: TEST_RUN_META[run.status].color }"></i>
                  <span class="truncate grow">{{ run.title }}</span>
                  <span class="muted small">{{ run.total - run.counts.untested }}/{{ run.total }}</span>
                </button>
              </li>
            </ul>
          </section>
          <section class="card panel">
            <h3><i class="pi pi-clock"></i> {{ $t('Modifiées récemment') }}</h3>
            <ul v-if="recent.length" class="list">
              <li v-for="node in recent" :key="node.id">
                <button type="button" class="line" @click="open(node.id)">
                  <span class="dot" :style="{ background: TEST_PROCEDURE_STATUS_META[node.status].color }"></span>
                  <span class="truncate grow">{{ testTitle(node.path) }}</span>
                  <span class="muted small">{{ formatRelative(node.updatedAt) }}</span>
                </button>
              </li>
            </ul>
            <p v-else class="muted small">{{ $t('Aucune procédure pour l’instant.') }}</p>
          </section>
        </div>
      </div>
    </main>

    <Dialog :visible="nameDialog !== null" modal :header="nameTitle" :style="{ width: 'min(26rem, calc(100vw - 2rem))' }" @update:visible="nameDialog = null">
      <form class="name-form" @submit.prevent="submitName">
        <p v-if="nameDialog?.folder" class="muted small">{{ $t('Dans {folder}', { folder: nameDialog.folder }) }}</p>
        <InputText v-model="nameValue" autofocus fluid :aria-label="$t('Nom')" :placeholder="$t('Nom')" data-test="name-input" />
      </form>
      <template #footer>
        <Button :label="$t('Annuler')" severity="secondary" text @click="nameDialog = null" />
        <Button :label="nameDialog?.kind === 'rename' ? $t('Renommer') : $t('Créer')" icon="pi pi-check" :loading="nameBusy" :disabled="!nameValue.trim()" data-test="name-submit" @click="submitName" />
      </template>
    </Dialog>
    <TestMembersDialog v-model:visible="membersOpen" :users="users" />
    <TestSpaceDialog v-model:visible="settingsOpen" :space="store.space" @saved="store.reload(spaceId)" />
    <TestTrashDialog v-model:visible="trashOpen" :space-id="spaceId" />
    <SpaceSnapshotsDialog v-if="store.space" v-model:visible="snapshotsOpen" kind="tests" :space-id="store.space.id" :space-name="store.space.name" :can-write="store.canEdit" :can-manage="store.isOwner" />
    <TestHistoryDialog v-if="opened" v-model:visible="historyOpen" :node-id="opened.id" :title="testTitle(opened.path)" :users="users" />
  </div>

  <div v-else class="page muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</div>
</template>

<style scoped>
.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 3rem 1rem;
  text-align: center;
}
.state .icon {
  color: var(--fb-module-tests);
  font-size: 2rem;
}
.space {
  display: grid;
  flex: 1;
  grid-template-columns: 17rem minmax(0, 1fr);
  min-height: 0;
}
.space.tree-hidden {
  grid-template-columns: minmax(0, 1fr);
}
.tree-col {
  display: flex;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid var(--fb-border);
  background: var(--fb-panel);
}
.tree {
  flex: 1;
  min-height: 0;
}
.space-foot {
  display: flex;
  align-items: center;
  gap: 0.1rem;
  padding: 0.3rem 0.35rem;
  border-top: 1px solid var(--fb-border);
}
.space-name {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  padding: 0.35rem 0.5rem;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.88rem;
  text-align: left;
  cursor: pointer;
}
.space-name:hover {
  background: var(--fb-panel-alt);
}
.space-name .pi {
  color: var(--fb-module-tests);
}
.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.head {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  min-height: 2.75rem;
  padding: 0.25rem 0.75rem;
  border-bottom: 1px solid var(--fb-border);
  background: var(--fb-panel);
}
.tabs {
  display: flex;
  gap: 0.25rem;
}
.modes {
  margin-left: 0.5rem;
}
.modes :deep(.p-togglebutton) {
  gap: 0.35rem;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.4rem 0.8rem;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
}
.tab:hover {
  background: var(--fb-panel-alt);
  color: var(--fb-text);
}
.tab.active {
  background: color-mix(in srgb, var(--fb-module-tests) 14%, transparent);
  color: var(--fb-module-tests);
}
.grow {
  flex: 1;
}
.overview {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
  max-width: 64rem;
  margin: 0 auto;
  padding: 2rem 1.5rem;
  overflow-y: auto;
}
.welcome h1 {
  margin: 0 0 0.25rem;
}
.welcome p {
  margin: 0 0 0.75rem;
}
.welcome-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
  gap: 0.75rem;
}
.stat {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.85rem 1rem;
  border-top: 3px solid var(--stat);
}
.stat .pi {
  color: var(--stat);
}
.stat strong {
  font-size: 1.6rem;
}
.columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr));
  gap: 1rem;
}
.panel {
  padding: 0.85rem 1rem;
}
.panel h3 {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0 0 0.5rem;
  font-size: 0.95rem;
}
.list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.line {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  width: 100%;
  padding: 0.4rem 0.45rem;
  border: 0;
  border-radius: 7px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.9rem;
  text-align: left;
  cursor: pointer;
}
.line:hover {
  background: var(--fb-panel-alt);
}
.dot {
  flex: none;
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 999px;
}
.name-form {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
</style>
