<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useTabTitle } from '@/utils/tabTitle';
import Button from 'primevue/button';
import ToggleSwitch from 'primevue/toggleswitch';
import { useConfirm } from 'primevue/useconfirm';
import { procedureItems, TEST_RESULT_META, TEST_RESULT_STATUSES, TEST_RUN_META, type TestMedia, type TestProcedure, type TestResultDTO, type TestResultStatus, type TestRunDTO } from '@shared/testing';
import type { TicketPreviewDTO, UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import MarkdownView from '@/components/common/MarkdownView.vue';
import UserAvatar from '@/components/common/UserAvatar.vue';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { useAuthStore } from '@/stores/auth';
import { useTestingStore } from '@/stores/testing';
import { docResolver } from '@/utils/docRender';
import { formatRelative } from '@/utils/format';
import { notify, notifyError } from '@/utils/notify';
import TestFailureTicketDialog from './TestFailureTicketDialog.vue';
import TestMediaStrip from './TestMediaStrip.vue';
import TestAttachmentList from './TestAttachmentList.vue';
import { decorateTestFiles } from './testMentions';
import TestNoteCard from './TestNoteCard.vue';
import TestProgressBar from './TestProgressBar.vue';
import TestTextField from './TestTextField.vue';

/**
 * Passer une procédure : item après item, on lit l'action et le résultat attendu, puis on pose le résultat (Réussi,
 * Échoué, Bloqué, Non applicable — touches 1 à 4), ce qu'on a constaté et des captures. Un échec ouvre un ticket
 * prérempli. Plusieurs testeurs voient les résultats arriver en direct.
 */
const props = defineProps<{ runId: number; users: readonly UserSummaryDTO[] }>();
const emit = defineEmits<{ close: []; openProcedure: [nodeId: number] }>();

const store = useTestingStore();
const auth = useAuthStore();
const confirm = useConfirm();
const run = ref<TestRunDTO | null>(null);
useTabTitle(() => (run.value ? { label: t('Exécution · {name}', { name: run.value.title }), kind: 'tests' } : null));
const procedure = ref<TestProcedure | null>(null);
const results = ref(new Map<string, TestResultDTO>());
const failed = ref(false);
const currentId = ref<string | null>(null);
const autoNext = ref(true);

const items = computed(() => (procedure.value ? procedureItems(procedure.value) : []));
const current = computed(() => items.value.find((entry) => entry.item.id === currentId.value) ?? items.value[0] ?? null);
const currentResult = computed(() => (current.value ? results.value.get(current.value.item.id) : undefined));
const currentIndex = computed(() => items.value.findIndex((entry) => entry.item.id === current.value?.item.id));
const canRun = computed(() => !connection.offline && (store.canEdit || (run.value?.assigneeId !== null && run.value?.assigneeId === auth.user?.id)));
/** Réglage de l'espace : bouton « Créer un ticket » sur un item. */
const canTicket = computed(() => canRun.value && store.space?.failureTickets !== false);
const resolver = computed(() => docResolver([...props.users]));
const userOf = (id: number | null) => props.users.find((user) => user.id === id);

async function load(): Promise<void> {
  try {
    const detail = await api.testRun(props.runId);
    run.value = detail.run;
    procedure.value = detail.procedure;
    results.value = new Map(detail.results.map((result) => [result.itemId, result]));
    if (currentId.value === null) currentId.value = items.value.find((entry) => (results.value.get(entry.item.id)?.status ?? 'untested') === 'untested')?.item.id ?? items.value[0]?.item.id ?? null;
  } catch (error) {
    failed.value = true;
    notifyError(error);
  }
}
onMounted(() => void load());

const stop = store.onMessage((message) => {
  if (message.t !== 'tests.run' || message.run.id !== props.runId) return;
  if (message.deleted) {
    notify('warn', t('Exécution supprimée'));
    emit('close');
    return;
  }
  run.value = message.run;
  if (message.results) {
    const next = new Map(results.value);
    for (const result of message.results) next.set(result.itemId, result);
    results.value = next;
  } else {
    // Procédure reprise ou réassignée : on relit tout.
    void load();
  }
});
onBeforeUnmount(stop);

const statusOf = (itemId: string): TestResultStatus => results.value.get(itemId)?.status ?? 'untested';

async function save(itemId: string, patch: { status?: TestResultStatus; comment?: string; media?: TestMedia[]; ticketIds?: number[] }): Promise<void> {
  if (!run.value) return;
  // Affiché tout de suite ; la réponse (et le temps réel) le confirment.
  const previous = results.value.get(itemId);
  const optimistic: TestResultDTO = { itemId, status: patch.status ?? previous?.status ?? 'untested', comment: patch.comment ?? previous?.comment ?? '', media: patch.media ?? previous?.media ?? [], ticketIds: patch.ticketIds ?? previous?.ticketIds ?? [], userId: auth.user?.id ?? null, updatedAt: new Date().toISOString() };
  results.value = new Map(results.value).set(itemId, optimistic);
  try {
    const response = await api.testSetResult(run.value.id, itemId, patch);
    run.value = response.run;
    results.value = new Map(results.value).set(itemId, response.result);
  } catch (error) {
    results.value = new Map(results.value);
    if (previous) results.value.set(itemId, previous);
    else results.value.delete(itemId);
    notifyError(error, t('Résultat non enregistré'));
  }
}

function setStatus(status: TestResultStatus): void {
  const entry = current.value;
  if (!entry || !canRun.value) return;
  void save(entry.item.id, { status });
  if (status === 'failed') return;
  if (autoNext.value && status !== 'untested') {
    const next = items.value.slice(currentIndex.value + 1).find((candidate) => statusOf(candidate.item.id) === 'untested');
    if (next) window.setTimeout(() => (currentId.value = next.item.id), 180);
  }
}

function go(delta: number): void {
  const next = items.value[currentIndex.value + delta];
  if (next) currentId.value = next.item.id;
}

function onKeydown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null;
  if (target?.closest('input, textarea, [contenteditable="true"], .p-dialog') || event.ctrlKey || event.metaKey || event.altKey) return;
  const byKey = TEST_RESULT_STATUSES.find((status) => TEST_RESULT_META[status].key === event.key);
  if (byKey && canRun.value) {
    event.preventDefault();
    setStatus(byKey);
  } else if (event.key === 'ArrowDown' || event.key === 'j') {
    event.preventDefault();
    go(1);
  } else if (event.key === 'ArrowUp' || event.key === 'k') {
    event.preventDefault();
    go(-1);
  }
}
onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));

// --- Tickets ouverts depuis un résultat ---
const previews = ref(new Map<number, TicketPreviewDTO | null>());
watch(
  () => currentResult.value?.ticketIds ?? [],
  async (ids) => {
    for (const id of ids) {
      if (previews.value.has(id)) continue;
      previews.value.set(id, null);
      try {
        const { preview } = await api.ticketPreview(id);
        previews.value = new Map(previews.value).set(id, preview);
      } catch {
        // Ticket hors des droits : rien à montrer.
      }
    }
  },
  { immediate: true },
);
const ticketOpen = ref(false);
function ticketCreated(ticketId: number): void {
  const entry = current.value;
  if (!entry) return;
  void save(entry.item.id, { ticketIds: [...(currentResult.value?.ticketIds ?? []), ticketId] });
}

function refreshProcedure(): void {
  confirm.require({
    header: t('Reprendre la dernière version de la procédure ?'),
    message: t('Les résultats des items toujours présents sont gardés ; ceux des items retirés partent.'),
    icon: 'pi pi-refresh',
    acceptLabel: t('Reprendre'),
    rejectLabel: t('Annuler'),
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        const detail = await api.testRefreshRun(props.runId);
        run.value = detail.run;
        procedure.value = detail.procedure;
        results.value = new Map(detail.results.map((result) => [result.itemId, result]));
      } catch (error) {
        notifyError(error);
      }
    },
  });
}
</script>

<template>
  <div class="run-view">
    <div v-if="failed" class="state">
      <i class="pi pi-exclamation-circle icon"></i>
      <p class="muted">{{ $t('Exécution indisponible.') }}</p>
      <Button :label="$t('Retour')" icon="pi pi-arrow-left" severity="secondary" outlined @click="emit('close')" />
    </div>
    <div v-else-if="!run || !procedure" class="state muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</div>
    <template v-else>
      <header class="run-head">
        <Button v-tooltip.bottom="$t('Retour')" icon="pi pi-arrow-left" text rounded severity="secondary" :aria-label="$t('Retour')" @click="emit('close')" />
        <div class="run-title">
          <span class="muted small">{{ $t('Exécution') }}</span>
          <h2 class="truncate">{{ run.title }}</h2>
        </div>
        <span class="pill" :style="{ '--pill': TEST_RUN_META[run.status].color }"><i :class="TEST_RUN_META[run.status].icon"></i> {{ $t(TEST_RUN_META[run.status].label) }}</span>
        <span v-if="run.assigneeId" v-tooltip.bottom="$t('Testeur')" class="tester"><UserAvatar :user="userOf(run.assigneeId)" size="small" /> {{ userOf(run.assigneeId)?.name }}</span>
        <TestProgressBar :counts="run.counts" :total="run.total" class="head-progress" />
        <span class="grow"></span>
        <label class="auto-next small"><ToggleSwitch v-model="autoNext" :aria-label="$t('Passer au suivant')" /> {{ $t('Passer au suivant') }}</label>
        <Button v-if="run.nodeId" v-tooltip.bottom="$t('Ouvrir la procédure')" icon="pi pi-external-link" text rounded size="small" severity="secondary" :aria-label="$t('Ouvrir la procédure')" @click="emit('openProcedure', run.nodeId)" />
        <Button v-if="run.nodeId && store.canEdit" v-tooltip.bottom="$t('Reprendre la dernière version de la procédure')" icon="pi pi-refresh" text rounded size="small" severity="secondary" :aria-label="$t('Reprendre la dernière version de la procédure')" :disabled="connection.offline" @click="refreshProcedure" />
      </header>

      <div class="layout">
        <nav class="nav" :aria-label="$t('Items de la procédure')">
          <template v-for="(chapter, chapterIndex) in procedure.chapters" :key="chapter.id">
            <p class="nav-chapter"><span class="nav-number">{{ chapterIndex + 1 }}</span> {{ chapter.title || $t('Sans titre') }}</p>
            <button
              v-for="entry in items.filter((candidate) => candidate.chapter.id === chapter.id)"
              :key="entry.item.id"
              type="button"
              class="nav-item"
              :class="{ current: entry.item.id === current?.item.id }"
              :data-test="`run-item-${entry.number}`"
              @click="currentId = entry.item.id"
            >
              <i :class="TEST_RESULT_META[statusOf(entry.item.id)].icon" :style="{ color: TEST_RESULT_META[statusOf(entry.item.id)].color }"></i>
              <span class="nav-number">{{ entry.number }}</span>
              <span class="truncate">{{ entry.item.action.replace(/[#*_`>[\]()!~|-]/g, '').trim() || $t('Item sans action') }}</span>
            </button>
          </template>
          <p v-if="!items.length" class="muted small">{{ $t('Cette procédure n’a pas d’item.') }}</p>
        </nav>

        <section v-if="current" class="pane">
          <p class="crumb muted small">{{ $t('Chapitre {n}', { n: procedure.chapters.findIndex((chapter) => chapter.id === current!.chapter.id) + 1 }) }} · {{ current.chapter.title || $t('Sans titre') }}</p>
          <article class="card step">
            <header class="step-head">
              <span class="number">{{ current.number }}</span>
              <span class="muted small">{{ $t('Item {i} sur {n}', { i: currentIndex + 1, n: items.length }) }}</span>
            </header>
            <div class="columns">
              <div class="side">
                <h4 class="label action"><i class="pi pi-arrow-circle-right"></i> {{ $t('Action') }}</h4>
                <MarkdownView :text="current.item.action || '—'" :resolver="resolver" :finish="decorateTestFiles" />
                <TestMediaStrip v-if="current.item.media.length" :media="current.item.media" :space-id="run.spaceId" compact />
              </div>
              <div class="side">
                <h4 class="label expected"><i class="pi pi-check-circle"></i> {{ $t('Résultat attendu') }}</h4>
                <MarkdownView :text="current.item.expected || '—'" :resolver="resolver" :finish="decorateTestFiles" />
                <TestMediaStrip v-if="current.item.expectedMedia.length" :media="current.item.expectedMedia" :space-id="run.spaceId" compact />
              </div>
            </div>
            <div v-if="procedure?.attachments.length" class="run-files">
              <h4 class="label"><i class="pi pi-paperclip"></i> {{ $t('Pièces jointes') }}</h4>
              <TestAttachmentList :attachments="procedure.attachments" />
            </div>
            <TestNoteCard v-for="note in current.item.notes.filter((entry) => entry.kind !== 'editor')" :key="note.id" :note="note" :people="users" />
          </article>

          <section class="card result" :style="{ '--result': TEST_RESULT_META[currentResult?.status ?? 'untested'].color }">
            <div class="statuses" role="radiogroup" :aria-label="$t('Résultat')">
              <button
                v-for="status in (['passed', 'failed', 'blocked', 'skipped'] as const)"
                :key="status"
                type="button"
                role="radio"
                class="status"
                :class="[status, { active: (currentResult?.status ?? 'untested') === status }]"
                :style="{ '--status': TEST_RESULT_META[status].color }"
                :aria-checked="(currentResult?.status ?? 'untested') === status"
                :disabled="!canRun"
                :data-test="`result-${status}`"
                @click="setStatus((currentResult?.status ?? 'untested') === status ? 'untested' : status)"
              >
                <i :class="TEST_RESULT_META[status].icon"></i>
                <span>{{ $t(TEST_RESULT_META[status].label) }}</span>
                <kbd>{{ TEST_RESULT_META[status].key }}</kbd>
              </button>
            </div>
            <p v-if="currentResult && currentResult.status !== 'untested'" class="muted small who">
              {{ $t('{name}, {when}', { name: userOf(currentResult.userId)?.name ?? $t('Quelqu’un'), when: formatRelative(currentResult.updatedAt) }) }}
            </p>
            <div class="observed">
              <h4 class="label"><i class="pi pi-eye"></i> {{ $t('Constaté') }}</h4>
              <TestTextField :key="current.item.id" :model-value="currentResult?.comment ?? ''" :editable="canRun" :people="users" :placeholder="$t('Ce qui s’est passé, en cas d’écart…')" @commit="(comment) => save(current!.item.id, { comment })" />
            </div>
            <div class="captures">
              <h4 class="label"><i class="pi pi-camera"></i> {{ $t('Captures') }}</h4>
              <TestMediaStrip :key="current.item.id" :media="currentResult?.media ?? []" :space-id="run.spaceId" :editable="canRun" compact @update="(media) => save(current!.item.id, { media })" />
              <p v-if="!canRun && !(currentResult?.media ?? []).length" class="muted small">{{ $t('Aucune capture.') }}</p>
            </div>
            <div v-if="canTicket || currentResult?.ticketIds.length" class="tickets">
              <h4 class="label"><i class="pi pi-ticket"></i> {{ $t('Anomalies') }}</h4>
              <ul v-if="currentResult?.ticketIds.length" class="ticket-list">
                <li v-for="id in currentResult.ticketIds" :key="id">
                  <router-link v-if="previews.get(id)" :to="{ name: 'project', params: { projectId: previews.get(id)!.projectId }, query: { ticket: String(id) } }" class="ticket">
                    <span class="dot" :style="{ background: previews.get(id)!.statusColor }"></span>
                    <strong>{{ previews.get(id)!.key }}</strong> <span class="truncate">{{ previews.get(id)!.title }}</span>
                    <span class="muted small">{{ previews.get(id)!.statusLabel }}</span>
                  </router-link>
                </li>
              </ul>
              <Button v-if="canTicket" :label="$t('Créer un ticket')" icon="pi pi-plus" size="small" :severity="currentResult?.status === 'failed' ? 'danger' : 'secondary'" :outlined="currentResult?.status !== 'failed'" data-test="result-ticket" @click="ticketOpen = true" />
            </div>
          </section>

          <footer class="step-foot">
            <Button :label="$t('Précédent')" icon="pi pi-arrow-up" text :disabled="currentIndex <= 0" @click="go(-1)" />
            <span class="muted small keys">{{ $t('Touches : 1 Réussi · 2 Échoué · 3 Bloqué · 4 Non applicable · ↑ ↓ pour naviguer') }}</span>
            <Button :label="$t('Suivant')" icon="pi pi-arrow-down" icon-pos="right" :disabled="currentIndex >= items.length - 1" @click="go(1)" />
          </footer>
        </section>
      </div>
      <TestFailureTicketDialog
        v-if="current"
        v-model:visible="ticketOpen"
        :run="run"
        :procedure-title="run.title"
        :number="current.number"
        :item="current.item"
        :result="currentResult ?? null"
        @created="ticketCreated"
      />
    </template>
  </div>
</template>

<style scoped>
.run-view {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}
.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.5rem;
  padding: 3rem 1rem;
}
.state .icon {
  color: var(--fb-module-tests);
  font-size: 2rem;
}
.run-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
  padding: 0.6rem 1rem;
  border-bottom: 1px solid var(--fb-border);
  background: var(--fb-panel);
}
.run-title {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.run-title h2 {
  margin: 0;
  font-size: 1.15rem;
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
.tester {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.88rem;
}
.head-progress {
  width: 12rem;
}
.grow {
  flex: 1;
}
.auto-next {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  color: var(--fb-muted);
  cursor: pointer;
}
.layout {
  display: grid;
  flex: 1;
  grid-template-columns: 18rem minmax(0, 1fr);
  min-height: 0;
}
@media (max-width: 900px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .nav {
    display: none;
  }
}
.nav {
  overflow-y: auto;
  padding: 0.6rem 0.4rem;
  border-right: 1px solid var(--fb-border);
  background: var(--fb-panel);
}
.nav-chapter {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0.6rem 0.4rem 0.25rem;
  font-size: 0.82rem;
  font-weight: 700;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  width: 100%;
  padding: 0.35rem 0.5rem;
  border: 0;
  border-radius: 7px;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.85rem;
  text-align: left;
  cursor: pointer;
}
.nav-item:hover {
  background: var(--fb-panel-alt);
}
.nav-item.current {
  background: color-mix(in srgb, var(--fb-module-tests) 15%, transparent);
  font-weight: 600;
}
.nav-number {
  flex: none;
  color: var(--fb-module-tests);
  font-size: 0.75rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.pane {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  min-width: 0;
  max-width: 64rem;
  padding: 1.25rem 1.5rem 3rem;
  overflow-y: auto;
}
.crumb {
  margin: 0;
}
.step {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1rem 1.15rem;
}
.step-head {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}
.number {
  display: inline-grid;
  place-items: center;
  min-width: 2.6rem;
  height: 2rem;
  padding: 0 0.5rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fb-module-tests) 14%, transparent);
  color: var(--fb-module-tests);
  font-weight: 800;
}
.side {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}
.run-files {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: 1rem;
}
.label {
  display: flex;
  font-family: inherit;
  align-items: center;
  gap: 0.35rem;
  margin: 0 0 0.25rem;
  color: var(--fb-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.label.action .pi {
  color: #3b82f6;
}
.label.expected .pi {
  color: #10b981;
}
.result {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  padding: 1rem 1.15rem;
  border-top: 4px solid var(--result);
}
.statuses {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.5rem;
}
@media (max-width: 700px) {
  .statuses {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
.status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  padding: 0.65rem 0.5rem;
  border: 1.5px solid color-mix(in srgb, var(--status) 45%, var(--fb-border));
  border-radius: 10px;
  background: var(--fb-panel);
  color: var(--status);
  font: inherit;
  font-weight: 700;
  cursor: pointer;
  transition:
    background 0.12s,
    transform 0.12s;
}
.status:hover:not(:disabled) {
  background: color-mix(in srgb, var(--status) 10%, var(--fb-panel));
  transform: translateY(-1px);
}
.status.active {
  background: var(--status);
  color: #fff;
}
.status:disabled {
  cursor: default;
  opacity: 0.6;
}
.status kbd {
  padding: 0 0.3rem;
  border: 1px solid currentColor;
  border-radius: 4px;
  font-size: 0.7rem;
  opacity: 0.7;
}
.who {
  margin: -0.4rem 0 0;
}
.ticket-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin: 0 0 0.5rem;
  padding: 0;
  list-style: none;
}
.ticket {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.3rem 0.55rem;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  color: inherit;
  font-size: 0.88rem;
  text-decoration: none;
}
.ticket:hover {
  border-color: var(--fb-accent);
}
.dot {
  flex: none;
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 999px;
}
.step-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}
.keys {
  text-align: center;
}
</style>
