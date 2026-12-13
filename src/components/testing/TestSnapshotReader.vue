<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import { snapshotFileUrl, type TestSnapshotContent } from '@shared/snapshots';
import {
  TEST_CAMPAIGN_META,
  TEST_PRIORITY_META,
  TEST_PROCEDURE_STATUS_META,
  TEST_RESULT_META,
  TEST_RUN_META,
  testAssetUrl,
  testTitle,
  type TestExportFile,
} from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { api } from '@/api';
import { formatDateTime } from '@/utils/format';
import { notifyError } from '@/utils/notify';
import { matchesQuery } from '@/utils/search';
import { provideTestAssetUrl } from './assetUrl';
import TestProcedureReadOnly from './TestProcedureReadOnly.vue';

/**
 * Étiquette d'un espace de tests, en lecture seule : l'arbre des procédures d'alors, la procédure choisie avec ses
 * images figées, et les campagnes avec leurs résultats tels qu'ils étaient.
 */
const props = defineProps<{ snapshotId: number; content: TestSnapshotContent; users: readonly UserSummaryDTO[] }>();

const data = shallowRef<TestExportFile | null>(null);
watch(
  () => [props.snapshotId, props.content.file] as const,
  async ([id, file]) => {
    data.value = null;
    try {
      data.value = await api.spaceSnapshotJson<TestExportFile>(id, file);
      selected.value = data.value.nodes.find((node) => node.kind === 'procedure')?.path ?? null;
    } catch (error) {
      notifyError(error);
    }
  },
  { immediate: true },
);

// Les images viennent des copies figées de l'étiquette.
const frozen = computed(() => new Map(props.content.files.map((file) => [file.key, file.file])));
provideTestAssetUrl((key) => {
  const hash = frozen.value.get(key);
  return hash ? snapshotFileUrl(props.snapshotId, hash) : testAssetUrl(key);
});

const filter = ref('');
const collapsed = ref(new Set<string>());
/** `campaigns` : la liste des campagnes ; sinon le chemin de la procédure ou du modèle ouvert. */
const selected = ref<string | null>(null);

const tree = computed(() => {
  const nodes = (data.value?.nodes ?? []).filter((node) => node.kind !== 'template');
  const query = filter.value.trim();
  if (query) return nodes.filter((node) => node.kind === 'procedure' && matchesQuery(query, [node.path])).map((node) => ({ node, depth: 0 }));
  const children = new Map<string, typeof nodes>();
  for (const node of nodes) {
    const parent = node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '';
    children.set(parent, [...(children.get(parent) ?? []), node]);
  }
  const rows: Array<{ node: (typeof nodes)[number]; depth: number }> = [];
  const walk = (parent: string, depth: number): void => {
    const list = [...(children.get(parent) ?? [])].sort((a, b) => Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.path.localeCompare(b.path, undefined, { numeric: true }));
    for (const node of list) {
      rows.push({ node, depth });
      if (node.kind === 'folder' && !collapsed.value.has(node.path)) walk(node.path, depth + 1);
    }
  };
  walk('', 0);
  return rows;
});
const templates = computed(() => (data.value?.nodes ?? []).filter((node) => node.kind === 'template'));
const campaigns = computed(() => data.value?.campaigns ?? []);
const current = computed(() => (selected.value && selected.value !== 'campaigns' ? (data.value?.nodes.find((node) => node.path === selected.value && node.kind !== 'folder') ?? null) : null));

function toggle(path: string): void {
  const next = new Set(collapsed.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  collapsed.value = next;
}

const count = (results: Array<{ status: string }>, status: string): number => results.filter((result) => result.status === status).length;
</script>

<template>
  <div class="split">
    <aside class="side">
      <IconField class="filter">
        <InputIcon class="pi pi-search" />
        <InputText v-model="filter" :placeholder="$t('Filtrer…')" size="small" fluid />
      </IconField>
      <button v-if="campaigns.length" type="button" class="row campaigns" :class="{ active: selected === 'campaigns' }" @click="selected = 'campaigns'">
        <i class="pi pi-flag"></i><span class="truncate">{{ $t('Campagnes') }}</span><span class="muted small">{{ campaigns.length }}</span>
      </button>
      <nav class="tree">
        <button
          v-for="row in tree"
          :key="row.node.path"
          type="button"
          class="row"
          :class="{ active: selected === row.node.path }"
          :style="{ paddingLeft: `${0.5 + row.depth * 0.9}rem` }"
          :title="row.node.path"
          @click="row.node.kind === 'folder' ? toggle(row.node.path) : (selected = row.node.path)"
        >
          <i v-if="row.node.kind === 'folder'" :class="collapsed.has(row.node.path) ? 'pi pi-chevron-right' : 'pi pi-chevron-down'" class="chevron"></i>
          <i :class="row.node.kind === 'folder' ? 'pi pi-folder' : 'pi pi-list-check'"></i>
          <span class="truncate">{{ testTitle(row.node.path) }}</span>
          <i v-if="row.node.procedure" :class="TEST_PROCEDURE_STATUS_META[row.node.procedure.status].icon" :style="{ color: TEST_PROCEDURE_STATUS_META[row.node.procedure.status].color }" class="status"></i>
        </button>
      </nav>
      <template v-if="templates.length">
        <h3 class="side-title muted small">{{ $t('Modèles') }}</h3>
        <button v-for="node in templates" :key="node.path" type="button" class="row" :class="{ active: selected === node.path }" @click="selected = node.path">
          <i class="pi pi-clone"></i><span class="truncate">{{ testTitle(node.path) }}</span>
        </button>
      </template>
    </aside>

    <main class="reader">
      <div v-if="!data" class="state muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</div>
      <template v-else-if="selected === 'campaigns'">
        <h2 class="doc-title">{{ $t('Campagnes') }}</h2>
        <section v-for="campaign in campaigns" :key="campaign.name" class="campaign">
          <header class="campaign-head">
            <strong>{{ campaign.name }}</strong>
            <span v-if="campaign.version" class="muted small">{{ campaign.version }}</span>
            <span class="pill" :style="{ '--pill': TEST_CAMPAIGN_META[campaign.status].color }"><i :class="TEST_CAMPAIGN_META[campaign.status].icon"></i> {{ $t(TEST_CAMPAIGN_META[campaign.status].label) }}</span>
            <span v-if="campaign.delivery" class="muted small"><i class="pi pi-truck"></i> {{ campaign.delivery }}</span>
          </header>
          <p v-if="campaign.description" class="muted small">{{ campaign.description }}</p>
          <table class="runs">
            <tbody>
              <tr v-for="(run, index) in campaign.runs" :key="index">
                <td class="truncate">{{ run.procedure }}</td>
                <td><span class="pill" :style="{ '--pill': TEST_RUN_META[run.status].color }"><i :class="TEST_RUN_META[run.status].icon"></i> {{ $t(TEST_RUN_META[run.status].label) }}</span></td>
                <td class="counts">
                  <span v-for="status in (['passed', 'failed', 'blocked'] as const)" :key="status" v-tooltip.top="$t(TEST_RESULT_META[status].label)" :style="{ color: TEST_RESULT_META[status].color }"><i :class="TEST_RESULT_META[status].icon"></i> {{ count(run.results, status) }}</span>
                </td>
                <td class="muted small">{{ run.assignee ?? '—' }}</td>
                <td class="muted small">{{ run.finishedAt ? formatDateTime(run.finishedAt) : run.startedAt ? formatDateTime(run.startedAt) : '' }}</td>
              </tr>
            </tbody>
          </table>
        </section>
      </template>
      <template v-else-if="current?.procedure">
        <p class="muted small path">{{ current.path }}</p>
        <h2 class="doc-title">{{ testTitle(current.path) }}</h2>
        <div class="facts">
          <span class="pill" :style="{ '--pill': TEST_PROCEDURE_STATUS_META[current.procedure.status].color }"><i :class="TEST_PROCEDURE_STATUS_META[current.procedure.status].icon"></i> {{ $t(TEST_PROCEDURE_STATUS_META[current.procedure.status].label) }}</span>
          <span class="muted small"><span class="dot" :style="{ background: TEST_PRIORITY_META[current.procedure.priority].color }"></span> {{ $t('Importance : {level}', { level: $t(TEST_PRIORITY_META[current.procedure.priority].label) }) }}</span>
        </div>
        <TestProcedureReadOnly :procedure="current.procedure" :space-id="0" :users="users" />
      </template>
      <p v-else class="state muted">{{ $t('Choisissez une procédure à gauche.') }}</p>
    </main>
  </div>
</template>

<style scoped>
.split {
  display: flex;
  flex: 1;
  min-height: 0;
}
.side {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 0.1rem;
  width: 17rem;
  padding: 0.6rem;
  border-right: 1px solid var(--fb-border);
  overflow-y: auto;
}
.filter {
  margin-bottom: 0.4rem;
}
.row {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  padding: 0.35rem 0.5rem;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.9rem;
  text-align: left;
  cursor: pointer;
}
.row:hover {
  background: color-mix(in srgb, var(--fb-text) 6%, transparent);
}
.row.active {
  background: color-mix(in srgb, var(--fb-module-tests) 16%, transparent);
}
.row .status {
  margin-left: auto;
  font-size: 0.8rem;
}
.campaigns {
  margin-bottom: 0.3rem;
}
.campaigns .muted {
  margin-left: auto;
}
.chevron {
  font-size: 0.7rem;
}
.side-title {
  margin: 0.8rem 0.5rem 0.3rem;
  font-family: inherit;
}
.reader {
  flex: 1;
  min-width: 0;
  padding: 1.25rem 1.75rem 3rem;
  overflow-y: auto;
}
.doc-title {
  margin: 0 0 0.5rem;
}
.path {
  margin: 0 0 0.25rem;
}
.facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1rem;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--pill) 14%, transparent);
  color: var(--pill);
  font-size: 0.78rem;
  font-weight: 600;
  white-space: nowrap;
}
.dot {
  display: inline-block;
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 50%;
}
.campaign {
  margin-bottom: 1.25rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
}
.campaign-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
  margin-bottom: 0.4rem;
}
.runs {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
}
.runs td {
  padding: 0.35rem 0.4rem;
  border-top: 1px solid var(--fb-border);
}
.counts {
  display: flex;
  gap: 0.6rem;
  white-space: nowrap;
}
.state {
  padding: 3rem 1rem;
  text-align: center;
}
@media (max-width: 720px) {
  .split {
    flex-direction: column;
  }
  .side {
    width: auto;
    max-height: 40vh;
    border-right: 0;
    border-bottom: 1px solid var(--fb-border);
  }
  .reader {
    padding: 1rem;
  }
}
</style>
