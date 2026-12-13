<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import InputText from 'primevue/inputtext';
import SelectButton from 'primevue/selectbutton';
import type { GraphDTO, GraphNodeDTO, GraphNodeKind, GraphScope } from '@shared/graph';
import { api } from '@/api';
import { graphView } from '@/composables/useGraphView';
import { useAppStore } from '@/stores/app';
import { t } from '@/i18n';
import { errorMessage } from '@/api/http';
import GraphCanvas from './GraphCanvas.vue';

/**
 * Fenêtre de la vue en graphe : le graphe local d'un élément (1 à 3 pas) ou celui d'un espace, avec les filtres
 * d'Obsidian (types d'éléments, orphelins, voisins hors de l'espace, noms) et une recherche qui fait ressortir les points.
 */
const router = useRouter();
const app = useAppStore();
const graph = ref<GraphDTO | null>(null);
const loading = ref(false);
const failure = ref('');
const depth = ref(1);
const kinds = ref<Record<GraphNodeKind, boolean>>({ doc: true, ticket: true, board: true, test: true });
const orphans = ref(true);
const outside = ref(true);
const labels = ref(true);
const query = ref('');
const canvas = ref<InstanceType<typeof GraphCanvas> | null>(null);
/** Graphes recentrés d'un clic droit : « Retour » revient au précédent. */
const trail = ref<Array<{ scope: GraphScope; id: number; title: string }>>([]);

const local = computed(() => graphView.scope === 'doc' || graphView.scope === 'ticket' || graphView.scope === 'board' || graphView.scope === 'test');
const depthOptions = [1, 2, 3].map((value) => ({ value, label: String(value) }));

let request = 0;
async function load(): Promise<void> {
  if (!graphView.visible || !graphView.id) return;
  const mine = ++request;
  loading.value = true;
  failure.value = '';
  try {
    const result = (await api.graph(graphView.scope, graphView.id, local.value ? depth.value : 1)).graph;
    if (mine === request) graph.value = result;
  } catch (error) {
    if (mine === request) {
      graph.value = null;
      failure.value = errorMessage(error);
    }
  } finally {
    if (mine === request) loading.value = false;
  }
}
watch(() => [graphView.visible, graphView.scope, graphView.id, depth.value], () => void load());
watch(
  () => graphView.visible,
  (open) => {
    if (!open) {
      trail.value = [];
      query.value = '';
      graph.value = null;
    }
  },
);

const fold = (text: string): string => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** Ce qui est montré, après les filtres. */
const shown = computed(() => {
  const current = graph.value;
  if (!current) return { nodes: [] as GraphNodeDTO[], edges: [] as GraphDTO['edges'] };
  let nodes = current.nodes.filter((node) => kinds.value[node.kind] && (outside.value || node.inScope || node.id === current.rootId));
  let ids = new Set(nodes.map((node) => node.id));
  let edges = current.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  if (!orphans.value) {
    const linked = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
    nodes = nodes.filter((node) => linked.has(node.id) || node.id === current.rootId);
    ids = new Set(nodes.map((node) => node.id));
    edges = edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target));
  }
  return { nodes, edges };
});

const counts = computed(() => {
  const all: Record<GraphNodeKind, number> = { doc: 0, ticket: 0, board: 0, test: 0 };
  for (const node of graph.value?.nodes ?? []) all[node.kind] += 1;
  return all;
});

const matches = computed<ReadonlySet<string> | null>(() => {
  const wanted = fold(query.value.trim());
  if (!wanted) return null;
  return new Set(shown.value.nodes.filter((node) => fold(`${node.key ?? ''} ${node.title} ${node.group}`).includes(wanted)).map((node) => node.id));
});
const found = computed(() => (matches.value ? shown.value.nodes.filter((node) => matches.value!.has(node.id)).slice(0, 8) : []));

const header = computed(() => {
  const name = graph.value?.title || graphView.title;
  return local.value ? t('Graphe local · {name}', { name }) : t('Graphe de l’espace · {name}', { name });
});

function routeOf(node: GraphNodeDTO): RouteLocationRaw {
  if (node.kind === 'doc') return { name: 'doc-file', params: { nodeId: node.refId } };
  if (node.kind === 'board') return { name: 'board-file', params: { boardId: node.refId } };
  if (node.kind === 'test') return { name: 'test-file', params: { nodeId: node.refId } };
  return { name: 'project', params: { projectId: Number(node.groupId.split(':')[1]) }, query: { ticket: String(node.refId) } };
}

function open(node: GraphNodeDTO, newTab = false): void {
  if (newTab) {
    window.open(router.resolve(routeOf(node)).href, '_blank', 'noopener');
    return;
  }
  graphView.visible = false;
  void router.push(routeOf(node));
}

/** Clic droit sur un point : le graphe se recentre sur lui (graphe local). */
function focus(node: GraphNodeDTO): void {
  trail.value.push({ scope: graphView.scope, id: graphView.id, title: graph.value?.title || graphView.title });
  Object.assign(graphView, { scope: node.kind, id: node.refId, title: node.key ? `${node.key} ${node.title}` : node.title });
}

function back(): void {
  const previous = trail.value.pop();
  if (previous) Object.assign(graphView, previous);
}

/** Les procédures de test n'apparaissent que si le module est actif. */
const shownKinds = computed<GraphNodeKind[]>(() => (app.info.tests ? ['doc', 'ticket', 'board', 'test'] : ['doc', 'ticket', 'board']));
const kindLabels = computed<Record<GraphNodeKind, string>>(() => ({ doc: t('Notes'), ticket: t('Tickets'), board: t('Tableaux blancs'), test: t('Procédures de test') }));
</script>

<template>
  <Dialog
    v-model:visible="graphView.visible"
    modal
    maximizable
    dismissable-mask
    class="graph-dialog"
    :header="header"
    :style="{ width: 'min(84rem, 96vw)' }"
    :pt="{ content: { class: 'graph-dialog-content' } }"
  >
    <div class="bar">
      <Button v-if="trail.length" icon="pi pi-arrow-left" :label="$t('Retour')" text size="small" severity="secondary" @click="back" />
      <div v-if="local" class="depth">
        <span class="muted small">{{ $t('Profondeur') }}</span>
        <SelectButton v-model="depth" :options="depthOptions" option-label="label" option-value="value" :allow-empty="false" size="small" :aria-label="$t('Profondeur')" />
      </div>
      <div class="chips" role="group" :aria-label="$t('Filtres')">
        <button v-for="kind in shownKinds" :key="kind" type="button" class="chip" :class="[kind, { on: kinds[kind] }]" :aria-pressed="kinds[kind]" @click="kinds[kind] = !kinds[kind]">
          <span class="dot"></span>{{ kindLabels[kind] }} <span class="count">{{ counts[kind] }}</span>
        </button>
        <button type="button" class="chip plain" :class="{ on: orphans }" :aria-pressed="orphans" @click="orphans = !orphans">{{ $t('Orphelins') }}</button>
        <button v-if="!local" type="button" class="chip plain" :class="{ on: outside }" :aria-pressed="outside" @click="outside = !outside">{{ $t('Hors de l’espace') }}</button>
        <button type="button" class="chip plain" :class="{ on: labels }" :aria-pressed="labels" @click="labels = !labels">{{ $t('Noms') }}</button>
      </div>
      <span class="search">
        <InputText v-model="query" size="small" :placeholder="$t('Chercher dans le graphe')" :aria-label="$t('Chercher dans le graphe')" data-test="graph-search" />
        <span v-if="matches" class="muted small found-count">{{ $t('{n} résultat|{n} résultats', { n: matches.size }) }}</span>
      </span>
    </div>

    <div class="stage">
      <GraphCanvas
        v-if="graph && shown.nodes.length"
        ref="canvas"
        :nodes="shown.nodes"
        :edges="shown.edges"
        :root-id="graph.rootId"
        :matches="matches"
        :labels="labels"
        @open="open"
        @focus="focus"
      />
      <div v-else-if="loading" class="state"><i class="pi pi-spin pi-spinner"></i></div>
      <div v-else-if="failure" class="state"><i class="pi pi-exclamation-triangle"></i>{{ failure }}</div>
      <div v-else-if="graph" class="state"><i class="pi pi-sitemap"></i>{{ local ? $t('Cet élément n’est relié à rien pour l’instant.') : $t('Cet espace est vide.') }}</div>
      <div v-if="found.length" class="results" role="list">
        <button v-for="node in found" :key="node.id" type="button" class="result" role="listitem" @click="open(node, $event.ctrlKey || $event.metaKey)">
          <span class="dot" :class="node.kind"></span>{{ node.key ? `${node.key} · ` : '' }}{{ node.title }}
        </button>
      </div>
      <div v-if="graph && shown.nodes.length" class="tools">
        <Button v-tooltip.left="$t('Zoom avant')" icon="pi pi-plus" text rounded size="small" severity="secondary" :aria-label="$t('Zoom avant')" @click="canvas?.zoomBy(1.3)" />
        <Button v-tooltip.left="$t('Zoom arrière')" icon="pi pi-minus" text rounded size="small" severity="secondary" :aria-label="$t('Zoom arrière')" @click="canvas?.zoomBy(1 / 1.3)" />
        <Button v-tooltip.left="$t('Tout voir')" icon="pi pi-expand" text rounded size="small" severity="secondary" :aria-label="$t('Tout voir')" @click="canvas?.fit()" />
        <Button v-tooltip.left="$t('Réorganiser')" icon="pi pi-refresh" text rounded size="small" severity="secondary" :aria-label="$t('Réorganiser')" @click="canvas?.shake()" />
      </div>
    </div>

    <div class="foot">
      <span class="legend">
        <span><span class="dot doc"></span>{{ $t('Note') }}</span>
        <span><span class="dot ticket"></span>{{ $t('Ticket') }}</span>
        <span><span class="dot board"></span>{{ $t('Tableau blanc') }}</span>
        <span v-if="app.info.tests"><span class="dot test"></span>{{ $t('Procédure de test') }}</span>
        <span><span class="line"></span>{{ $t('Lien ou mention') }}</span>
        <span><span class="line dashed"></span>{{ $t('Fast Element') }}</span>
        <span><span class="line dotted"></span>{{ $t('Sous-ticket') }}</span>
        <span><span class="line danger"></span>{{ $t('Dépendance') }}</span>
        <span v-if="app.info.tests"><span class="line covers"></span>{{ $t('Exigence couverte') }}</span>
      </span>
      <span class="muted small">
        {{ $t('{n} élément|{n} éléments', { n: shown.nodes.length }) }} · {{ $t('{n} lien|{n} liens', { n: shown.edges.length }) }}
        <template v-if="graph?.truncated"> · {{ $t('les moins reliés sont masqués') }}</template>
      </span>
      <span class="muted small hint">{{ $t('Clic : ouvrir · Ctrl clic : nouvel onglet · Clic droit : centrer sur l’élément · Molette : zoom') }}</span>
    </div>
  </Dialog>
</template>

<style scoped>
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem 1rem;
  padding-bottom: 0.6rem;
}
.depth {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}
.chips {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}
.chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 1.85rem;
  padding: 0 0.65rem;
  border: 1px solid var(--fb-border);
  border-radius: 999px;
  background: none;
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.chip.on {
  border-color: var(--fb-accent);
  background: var(--fb-accent-soft);
  color: var(--fb-text);
}
.chip .count {
  color: var(--fb-muted);
  font-size: 0.72rem;
}
.search {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  margin-left: auto;
}
.stage {
  position: relative;
  height: min(68vh, 46rem);
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-bg, var(--fb-panel));
  overflow: hidden;
}
.state {
  display: flex;
  height: 100%;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  color: var(--fb-muted);
}
.results {
  position: absolute;
  top: 0.6rem;
  left: 0.6rem;
  z-index: 3;
  display: flex;
  flex-direction: column;
  max-width: 22rem;
  padding: 0.25rem;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  background: var(--fb-panel);
  box-shadow: var(--fb-shadow);
}
.result {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.3rem 0.5rem;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.8rem;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.result:hover {
  background: var(--fb-accent-soft);
}
.tools {
  position: absolute;
  top: 0.5rem;
  right: 0.5rem;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  background: var(--fb-panel);
}
.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 1rem;
  padding-top: 0.6rem;
}
.legend {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 0.3rem 0.85rem;
  color: var(--fb-muted);
  font-size: 0.76rem;
}
.legend > span {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.hint {
  margin-left: auto;
}
.dot {
  display: inline-block;
  flex: none;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 50%;
  background: var(--fb-accent);
}
.dot.ticket,
.chip.ticket .dot {
  background: #f59e0b;
}
.dot.board,
.chip.board .dot {
  background: #14b8a6;
}
.dot.test,
.chip.test .dot {
  background: #8b5cf6;
}
.line {
  display: inline-block;
  width: 1.2rem;
  border-top: 1.5px solid var(--fb-muted);
}
.line.dashed {
  border-top-style: dashed;
}
.line.dotted {
  border-top-style: dotted;
}
.line.danger {
  border-top-color: #ef4444;
}
.line.covers {
  border-top: 1.5px dashed #8b5cf6;
}
</style>

<style>
.graph-dialog .graph-dialog-content {
  display: flex;
  flex-direction: column;
}
/* Agrandie, la fenêtre donne toute sa hauteur au graphe. */
.graph-dialog.p-dialog-maximized .stage {
  height: calc(100vh - 12rem);
}
</style>
