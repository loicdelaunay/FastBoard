<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useTabTitle } from '@/utils/tabTitle';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import MultiSelect from 'primevue/multiselect';
import Select from 'primevue/select';
import { useConfirm } from 'primevue/useconfirm';
import { TEST_CAMPAIGN_META, TEST_RUN_META, type TestCampaignDTO, type TestRunDTO } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import UserAvatar from '@/components/common/UserAvatar.vue';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { useTestingStore } from '@/stores/testing';
import { formatRelative } from '@/utils/format';
import { notify, notifyError } from '@/utils/notify';
import TestCampaignDialog from './TestCampaignDialog.vue';
import TestProgressBar from './TestProgressBar.vue';

/**
 * Campagnes d'un espace : la liste avec leur avancement, puis une campagne et ses exécutions (une par procédure, avec son
 * testeur). Tout se met à jour en direct pendant que les testeurs passent leurs items.
 */
const props = defineProps<{ spaceId: number; campaignId: number | null; users: readonly UserSummaryDTO[] }>();
const emit = defineEmits<{ openRun: [runId: number]; openCampaign: [campaignId: number | null] }>();

const store = useTestingStore();
const confirm = useConfirm();
const campaigns = ref<TestCampaignDTO[]>([]);
const loaded = ref(false);
const detail = ref<{ campaign: TestCampaignDTO; runs: TestRunDTO[] } | null>(null);
useTabTitle(() => (detail.value ? { label: detail.value.campaign.name, kind: 'tests' } : null));
const writable = computed(() => store.canEdit && !connection.offline);
const userOf = (id: number | null) => props.users.find((user) => user.id === id);
const testers = computed(() => props.users.filter((user) => user.isActive && store.memberIds.has(user.id)));

async function loadList(): Promise<void> {
  try {
    campaigns.value = (await api.testCampaigns(props.spaceId)).campaigns;
  } catch (error) {
    notifyError(error);
  } finally {
    loaded.value = true;
  }
}

async function loadDetail(): Promise<void> {
  const id = props.campaignId;
  if (id === null) {
    detail.value = null;
    return;
  }
  try {
    const result = await api.testCampaign(id);
    if (props.campaignId === id) detail.value = result;
  } catch (error) {
    notifyError(error);
    emit('openCampaign', null);
  }
}

watch(() => props.spaceId, () => void loadList(), { immediate: true });
watch(() => props.campaignId, () => void loadDetail(), { immediate: true });

let refreshTimer = 0;
const stop = store.onMessage((message) => {
  if (message.t === 'tests.campaigns') {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => {
      void loadList();
      void loadDetail();
    }, 250);
  } else if (message.t === 'tests.run' && detail.value && message.run.campaignId === detail.value.campaign.id) {
    const runs = detail.value.runs.filter((run) => run.id !== message.run.id);
    detail.value = { ...detail.value, runs: message.deleted ? runs : detail.value.runs.some((run) => run.id === message.run.id) ? detail.value.runs.map((run) => (run.id === message.run.id ? message.run : run)) : [...runs, message.run] };
  }
});
onBeforeUnmount(() => {
  stop();
  window.clearTimeout(refreshTimer);
});

const grouped = computed(() => {
  const order = ['running', 'planned', 'done'] as const;
  return order.map((status) => ({ status, campaigns: campaigns.value.filter((campaign) => campaign.status === status) })).filter((group) => group.campaigns.length);
});

// --- Création, réglages ---
const dialogOpen = ref(false);
const editing = ref<TestCampaignDTO | null>(null);
function create(): void {
  editing.value = null;
  dialogOpen.value = true;
}
function edit(campaign: TestCampaignDTO): void {
  editing.value = campaign;
  dialogOpen.value = true;
}
function saved(campaign: TestCampaignDTO): void {
  void loadList();
  if (editing.value) void loadDetail();
  else emit('openCampaign', campaign.id);
}

function remove(campaign: TestCampaignDTO): void {
  confirm.require({
    header: t('Supprimer la campagne « {name} » ?', { name: campaign.name }),
    message: t('Ses exécutions et leurs résultats sont supprimés définitivement.'),
    icon: 'pi pi-trash',
    acceptLabel: t('Supprimer'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        await api.testDeleteCampaign(campaign.id);
        emit('openCampaign', null);
        void loadList();
      } catch (error) {
        notifyError(error);
      }
    },
  });
}

async function setStatus(campaign: TestCampaignDTO, status: TestCampaignDTO['status']): Promise<void> {
  try {
    detail.value = await api.testUpdateCampaign(campaign.id, { status });
  } catch (error) {
    notifyError(error);
  }
}

// --- Exécutions ---
const addOpen = ref(false);
const addIds = ref<number[]>([]);
const addAssignee = ref<number | null>(null);
const addBusy = ref(false);
const addable = computed(() => {
  const present = new Set(detail.value?.runs.map((run) => run.nodeId));
  return store.nodes.filter((node) => node.kind === 'procedure' && !present.has(node.id)).map((node) => ({ value: node.id, label: node.path }));
});
async function addRuns(): Promise<void> {
  if (!detail.value || !addIds.value.length) return;
  addBusy.value = true;
  try {
    await api.testAddRuns(detail.value.campaign.id, addIds.value, addAssignee.value);
    addOpen.value = false;
    addIds.value = [];
    await loadDetail();
  } catch (error) {
    notifyError(error);
  } finally {
    addBusy.value = false;
  }
}

async function assign(run: TestRunDTO, assigneeId: number | null): Promise<void> {
  try {
    await api.testUpdateRun(run.id, { assigneeId });
  } catch (error) {
    notifyError(error);
  }
}

const runMenu = ref<InstanceType<typeof Menu> | null>(null);
const runTarget = ref<TestRunDTO | null>(null);
const runItems = computed<MenuItem[]>(() => {
  const run = runTarget.value;
  if (!run) return [];
  return [
    { label: t('Passer'), icon: 'pi pi-play', command: () => emit('openRun', run.id) },
    ...(writable.value
      ? [
          { label: t('Reprendre la dernière version de la procédure'), icon: 'pi pi-refresh', disabled: run.nodeId === null, command: () => void refreshRun(run) },
          { separator: true },
          { label: t('Retirer de la campagne'), icon: 'pi pi-trash', class: 'menu-danger', command: () => removeRun(run) },
        ]
      : []),
  ];
});
function openRunMenu(event: MouseEvent, run: TestRunDTO): void {
  runTarget.value = run;
  runMenu.value?.toggle(event);
}
async function refreshRun(run: TestRunDTO): Promise<void> {
  try {
    await api.testRefreshRun(run.id);
    notify('success', t('Exécution mise à jour'), t('Les résultats des items restés sont gardés.'));
  } catch (error) {
    notifyError(error);
  }
}
function removeRun(run: TestRunDTO): void {
  confirm.require({
    header: t('Retirer « {name} » de la campagne ?', { name: run.title }),
    message: t('Ses résultats sont supprimés définitivement.'),
    icon: 'pi pi-trash',
    acceptLabel: t('Retirer'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        await api.testDeleteRun(run.id);
      } catch (error) {
        notifyError(error);
      }
    },
  });
}

const campaignMenu = ref<InstanceType<typeof Menu> | null>(null);
const campaignItems = computed<MenuItem[]>(() => {
  const campaign = detail.value?.campaign;
  if (!campaign || !writable.value) return [];
  return [
    { label: t('Modifier'), icon: 'pi pi-pencil', command: () => edit(campaign) },
    ...(campaign.status !== 'done' ? [{ label: t('Marquer terminée'), icon: 'pi pi-flag-fill', command: () => void setStatus(campaign, 'done') }] : [{ label: t('Rouvrir'), icon: 'pi pi-replay', command: () => void setStatus(campaign, 'running') }]),
    { separator: true },
    { label: t('Supprimer la campagne'), icon: 'pi pi-trash', class: 'menu-danger', command: () => remove(campaign) },
  ];
});
/** Une date du calendrier (AAAA-MM-JJ), lisible : « 12 déc. 2026 ». */
const formatDate = (day: string): string => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const period = (campaign: TestCampaignDTO): string =>
  campaign.startsOn && campaign.endsOn ? `${formatDate(campaign.startsOn)} → ${formatDate(campaign.endsOn)}` : campaign.endsOn ? t('jusqu’au {date}', { date: formatDate(campaign.endsOn) }) : campaign.startsOn ? t('à partir du {date}', { date: formatDate(campaign.startsOn) }) : '';
</script>

<template>
  <div class="campaigns">
    <template v-if="campaignId === null">
      <header class="list-head">
        <div>
          <h2>{{ $t('Campagnes') }}</h2>
          <p class="muted">{{ $t('Une campagne fait passer des procédures pour une version, et peut valider une livraison d’un projet.') }}</p>
        </div>
        <Button v-if="writable" :label="$t('Nouvelle campagne')" icon="pi pi-plus" data-test="campaign-new" @click="create" />
      </header>
      <div v-if="!loaded" class="muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</div>
      <div v-else-if="!campaigns.length" class="card empty">
        <i class="pi pi-flag icon"></i>
        <h3>{{ $t('Aucune campagne pour l’instant') }}</h3>
        <p class="muted">{{ $t('Regroupez les procédures à passer pour une recette, assignez-les aux testeurs et suivez l’avancement en direct.') }}</p>
        <Button v-if="writable" :label="$t('Créer une campagne')" icon="pi pi-plus" @click="create" />
      </div>
      <section v-for="group in grouped" :key="group.status" class="group">
        <h3 class="group-title" :style="{ '--group': TEST_CAMPAIGN_META[group.status].color }"><i :class="TEST_CAMPAIGN_META[group.status].icon"></i> {{ $t(TEST_CAMPAIGN_META[group.status].label) }} <span class="muted small">{{ group.campaigns.length }}</span></h3>
        <div class="grid">
          <button v-for="campaign in group.campaigns" :key="campaign.id" type="button" class="card campaign" :data-test="`campaign-${campaign.id}`" @click="emit('openCampaign', campaign.id)">
            <div class="campaign-top">
              <strong class="truncate">{{ campaign.name }}</strong>
              <span v-if="campaign.version" class="version">{{ campaign.version }}</span>
            </div>
            <span v-if="campaign.delivery" class="delivery muted small"><i class="pi pi-truck"></i> {{ campaign.delivery.projectKey }} · {{ campaign.delivery.name }}</span>
            <TestProgressBar :counts="campaign.counts" :total="campaign.total" />
            <span class="muted small meta">
              <span>{{ $t('{n} procédure|{n} procédures', { n: campaign.runCount }) }}</span>
              <span v-if="period(campaign)">{{ period(campaign) }}</span>
              <span>{{ $t('modifiée {when}', { when: formatRelative(campaign.updatedAt) }) }}</span>
            </span>
          </button>
        </div>
      </section>
    </template>

    <template v-else-if="detail">
      <header class="detail-head">
        <Button v-tooltip.bottom="$t('Toutes les campagnes')" icon="pi pi-arrow-left" text rounded severity="secondary" :aria-label="$t('Toutes les campagnes')" @click="emit('openCampaign', null)" />
        <div class="detail-title">
          <h2>{{ detail.campaign.name }} <span v-if="detail.campaign.version" class="version">{{ detail.campaign.version }}</span></h2>
          <div class="facts">
            <span class="pill" :style="{ '--pill': TEST_CAMPAIGN_META[detail.campaign.status].color }"><i :class="TEST_CAMPAIGN_META[detail.campaign.status].icon"></i> {{ $t(TEST_CAMPAIGN_META[detail.campaign.status].label) }}</span>
            <router-link v-if="detail.campaign.delivery" :to="{ name: 'gantt', params: { projectId: detail.campaign.delivery.projectId } }" class="delivery-link"><i class="pi pi-truck"></i> {{ detail.campaign.delivery.projectName }} · {{ detail.campaign.delivery.name }}</router-link>
            <span v-if="period(detail.campaign)" class="muted small"><i class="pi pi-calendar"></i> {{ period(detail.campaign) }}</span>
          </div>
        </div>
        <span class="grow"></span>
        <Button v-if="writable" :label="$t('Ajouter des procédures')" icon="pi pi-plus" size="small" severity="secondary" outlined @click="addOpen = true" />
        <Button v-if="writable" v-tooltip.bottom="$t('Plus d’actions')" icon="pi pi-ellipsis-v" text rounded size="small" severity="secondary" :aria-label="$t('Plus d’actions')" aria-haspopup="true" @click="campaignMenu?.toggle($event)" />
        <Menu ref="campaignMenu" :model="campaignItems" popup />
      </header>
      <p v-if="detail.campaign.description" class="muted description">{{ detail.campaign.description }}</p>

      <section class="card summary">
        <TestProgressBar :counts="detail.campaign.counts" :total="detail.campaign.total" />
        <div class="counts">
          <span v-for="status in (['passed', 'failed', 'blocked', 'skipped', 'untested'] as const)" :key="status" class="count">
            <strong>{{ detail.campaign.counts[status] }}</strong>
            <span class="muted small">{{ $t(status === 'passed' ? 'Réussis' : status === 'failed' ? 'Échoués' : status === 'blocked' ? 'Bloqués' : status === 'skipped' ? 'Non applicables' : 'À passer') }}</span>
          </span>
        </div>
      </section>

      <div v-if="!detail.runs.length" class="card empty">
        <i class="pi pi-list-check icon"></i>
        <p class="muted">{{ $t('Aucune procédure dans cette campagne.') }}</p>
        <Button v-if="writable" :label="$t('Ajouter des procédures')" icon="pi pi-plus" @click="addOpen = true" />
      </div>
      <table v-else class="runs">
        <thead>
          <tr>
            <th>{{ $t('Procédure') }}</th>
            <th>{{ $t('Testeur') }}</th>
            <th>{{ $t('État') }}</th>
            <th class="progress-col">{{ $t('Avancement') }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="run in detail.runs" :key="run.id" :data-test="`run-${run.id}`">
            <td>
              <button type="button" class="run-title" @click="emit('openRun', run.id)">
                <strong class="truncate">{{ run.title }}</strong>
                <span v-if="run.nodeId === null" class="muted small">{{ $t('procédure supprimée') }}</span>
              </button>
            </td>
            <td>
              <Select v-if="writable" :model-value="run.assigneeId" :options="testers" option-label="name" option-value="id" show-clear filter size="small" class="tester" :placeholder="$t('Personne')" :aria-label="$t('Testeur')" @update:model-value="(id) => assign(run, id ?? null)">
                <template #value="{ value }">
                  <span v-if="value" class="tester-value"><UserAvatar :user="userOf(value)" size="small" /> {{ userOf(value)?.name }}</span>
                  <span v-else class="muted">{{ $t('Personne') }}</span>
                </template>
              </Select>
              <span v-else-if="run.assigneeId" class="tester-value"><UserAvatar :user="userOf(run.assigneeId)" size="small" /> {{ userOf(run.assigneeId)?.name }}</span>
              <span v-else class="muted">—</span>
            </td>
            <td><span class="pill" :style="{ '--pill': TEST_RUN_META[run.status].color }"><i :class="TEST_RUN_META[run.status].icon"></i> {{ $t(TEST_RUN_META[run.status].label) }}</span></td>
            <td class="progress-col"><TestProgressBar :counts="run.counts" :total="run.total" /></td>
            <td class="actions">
              <Button :label="run.status === 'todo' ? $t('Commencer') : $t('Passer')" icon="pi pi-play" size="small" text @click="emit('openRun', run.id)" />
              <Button v-tooltip.left="$t('Plus d’actions')" icon="pi pi-ellipsis-v" text rounded size="small" severity="secondary" :aria-label="$t('Plus d’actions')" aria-haspopup="true" @click="openRunMenu($event, run)" />
            </td>
          </tr>
        </tbody>
      </table>
      <Menu ref="runMenu" :model="runItems" popup />
    </template>

    <TestCampaignDialog v-model:visible="dialogOpen" :space-id="spaceId" :campaign="editing" :users="users" @saved="saved" />
    <Dialog v-model:visible="addOpen" modal :header="$t('Ajouter des procédures')" :style="{ width: 'min(32rem, calc(100vw - 2rem))' }">
      <div class="add-form">
        <MultiSelect v-model="addIds" :options="addable" option-label="label" option-value="value" filter display="chip" fluid :placeholder="$t('Choisir des procédures…')" :empty-message="$t('Toutes les procédures sont déjà dans la campagne.')" />
        <Select v-model="addAssignee" :options="testers" option-label="name" option-value="id" show-clear filter fluid :placeholder="$t('Testeur (facultatif)')" />
      </div>
      <template #footer>
        <Button :label="$t('Annuler')" severity="secondary" text @click="addOpen = false" />
        <Button :label="$t('Ajouter')" icon="pi pi-plus" :loading="addBusy" :disabled="!addIds.length" @click="addRuns" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.campaigns {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  width: 100%;
  max-width: 72rem;
  margin: 0 auto;
  padding: 1.5rem;
  overflow-y: auto;
}
.list-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}
.list-head h2,
.detail-title h2 {
  margin: 0 0 0.2rem;
}
.list-head p {
  margin: 0;
}
.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 2.5rem 1rem;
  text-align: center;
}
.empty .icon {
  color: var(--fb-module-tests);
  font-size: 2rem;
}
.empty h3 {
  margin: 0;
}
.group-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0 0 0.5rem;
  font-size: 0.95rem;
}
.group-title .pi {
  color: var(--group);
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
  gap: 0.85rem;
}
.campaign {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.9rem 1rem;
  border: 1px solid var(--fb-border);
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.campaign:hover {
  border-color: var(--fb-module-tests);
  box-shadow: var(--fb-shadow-lg);
}
.campaign-top {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.campaign-top strong {
  flex: 1;
  min-width: 0;
}
.version {
  padding: 0.05rem 0.45rem;
  border-radius: 6px;
  background: var(--fb-panel-alt);
  color: var(--fb-muted);
  font-family: var(--fb-mono, monospace);
  font-size: 0.78rem;
  font-weight: 600;
}
.delivery {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 0.2rem 0.75rem;
}
.detail-head {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
}
.detail-title {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
}
.facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 0.8rem;
}
.grow {
  flex: 1;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.1rem 0.55rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--pill) 15%, transparent);
  color: var(--pill);
  font-size: 0.8rem;
  font-weight: 700;
  white-space: nowrap;
}
.delivery-link {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  color: var(--fb-accent);
  font-size: 0.88rem;
  text-decoration: none;
}
.description {
  margin: 0;
}
.summary {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.15rem;
}
.counts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
  gap: 0.5rem;
}
.count {
  display: flex;
  flex-direction: column;
}
.count strong {
  font-size: 1.35rem;
}
.runs {
  width: 100%;
  border-collapse: collapse;
  border: 1px solid var(--fb-border);
  border-radius: 12px;
  background: var(--fb-panel);
  font-size: 0.9rem;
}
.runs th {
  padding: 0.55rem 0.75rem;
  border-bottom: 1px solid var(--fb-border);
  color: var(--fb-muted);
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-align: left;
  text-transform: uppercase;
}
.runs td {
  padding: 0.45rem 0.75rem;
  border-bottom: 1px solid var(--fb-border);
  vertical-align: middle;
}
.runs tr:last-child td {
  border-bottom: 0;
}
.run-title {
  display: flex;
  flex-direction: column;
  max-width: 22rem;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.run-title:hover strong {
  color: var(--fb-accent);
}
.progress-col {
  width: 14rem;
}
.tester {
  min-width: 11rem;
}
.tester-value {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}
.actions {
  white-space: nowrap;
  text-align: right;
}
.add-form {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
</style>
