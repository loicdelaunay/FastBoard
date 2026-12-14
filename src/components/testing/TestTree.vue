<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import ContextMenu from 'primevue/contextmenu';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import { TEST_PROCEDURE_STATUS_META, TEST_RUN_META, testTitle, type TestNodeDTO } from '@shared/testing';
import { graphMenuItem } from '@/composables/useGraphView';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { matchesQuery } from '@/utils/search';

/**
 * Arbre d'un espace de tests : dossiers et procédures (avec leur statut de rédaction et leur dernier passage), puis les
 * modèles. Un glisser-déposer range une procédure ou un dossier dans un autre dossier (ou à la racine).
 */
const props = withDefaults(
  defineProps<{
    nodes: readonly TestNodeDTO[];
    templates: readonly TestNodeDTO[];
    selectedId: number | null;
    editable?: boolean;
    /** Procédures en cours de modification par d'autres. */
    busyIds?: ReadonlySet<number>;
  }>(),
  { editable: false, busyIds: () => new Set<number>() },
);
const emit = defineEmits<{
  open: [nodeId: number];
  create: [kind: 'procedure' | 'folder' | 'template', folder: string];
  rename: [node: TestNodeDTO];
  remove: [node: TestNodeDTO];
  duplicate: [node: TestNodeDTO];
  saveTemplate: [node: TestNodeDTO];
  fromTemplate: [template: TestNodeDTO];
  move: [node: TestNodeDTO, folder: string];
  importHere: [folder: string];
  /** Une procédure (ou un modèle) en PDF. */
  exportPdf: [node: TestNodeDTO];
  collapse: [];
}>();

const filter = ref('');
const OPEN_KEY = 'fb.tests.tree.open';
const opened = ref<Set<string>>(
  (() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set<string>();
    }
  })(),
);
watch(
  opened,
  (value) => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...value].slice(-500)));
    } catch {
      // Gardé pour cette page seulement.
    }
  },
  { deep: true },
);

interface Row {
  node: TestNodeDTO;
  depth: number;
  folder: boolean;
  open: boolean;
}

const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** Lignes visibles de l'arbre (un dossier fermé cache son contenu ; un filtre ouvre tout ce qui correspond). */
const rows = computed<Row[]>(() => {
  const query = filter.value.trim();
  const sorted = [...props.nodes].sort((a, b) => {
    const pa = a.path.split('/');
    const pb = b.path.split('/');
    for (let index = 0; index < Math.min(pa.length, pb.length); index += 1) {
      if (pa[index] !== pb[index]) {
        // À même niveau, les dossiers d'abord.
        const aFolder = index < pa.length - 1 || a.kind === 'folder';
        const bFolder = index < pb.length - 1 || b.kind === 'folder';
        if (aFolder !== bFolder) return aFolder ? -1 : 1;
        return pa[index]!.localeCompare(pb[index]!, undefined, { sensitivity: 'base', numeric: true });
      }
    }
    return pa.length - pb.length;
  });
  if (query) {
    const matching = sorted.filter((node) => node.kind !== 'folder' && matchesQuery(query, [node.path]));
    const folders = new Set(matching.flatMap((node) => node.path.split('/').slice(0, -1).map((_part, index, parts) => parts.slice(0, index + 1).join('/'))));
    return sorted
      .filter((node) => (node.kind === 'folder' ? folders.has(node.path) : matching.includes(node)))
      .map((node) => ({ node, depth: node.path.split('/').length - 1, folder: node.kind === 'folder', open: true }));
  }
  const result: Row[] = [];
  for (const node of sorted) {
    const ancestors = node.path.split('/').slice(0, -1).map((_part, index, parts) => parts.slice(0, index + 1).join('/'));
    if (ancestors.some((folder) => !opened.value.has(folder))) continue;
    result.push({ node, depth: ancestors.length, folder: node.kind === 'folder', open: opened.value.has(node.path) });
  }
  return result;
});

function toggle(path: string): void {
  const next = new Set(opened.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  opened.value = next;
}

// Une procédure ouverte : ses dossiers s'ouvrent.
watch(
  () => props.selectedId,
  (id) => {
    const node = props.nodes.find((entry) => entry.id === id);
    if (!node) return;
    const ancestors = node.path.split('/').slice(0, -1).map((_part, index, parts) => parts.slice(0, index + 1).join('/'));
    if (ancestors.every((folder) => opened.value.has(folder))) return;
    opened.value = new Set([...opened.value, ...ancestors]);
  },
  { immediate: true },
);

const itemCount = (folder: string): number => props.nodes.filter((node) => node.kind === 'procedure' && node.path.startsWith(`${folder}/`)).length;

// --- Menus ---
const menu = ref<InstanceType<typeof ContextMenu> | null>(null);
const createMenu = ref<InstanceType<typeof Menu> | null>(null);
const target = ref<TestNodeDTO | null>(null);
const writable = computed(() => props.editable && !connection.offline);

const menuItems = computed<MenuItem[]>(() => {
  const node = target.value;
  if (!node) return [];
  const folder = node.kind === 'folder' ? node.path : parentOf(node.path);
  return [
    ...(node.kind !== 'folder' ? [{ label: t('Ouvrir'), icon: 'pi pi-folder-open', command: () => emit('open', node.id) }] : []),
    ...(node.kind === 'procedure' ? [graphMenuItem('test', node.id, testTitle(node.path))] : []),
    ...(node.kind !== 'folder' ? [{ label: t('Exporter en PDF'), icon: 'pi pi-file-pdf', command: () => emit('exportPdf', node) }] : []),
    ...(writable.value
      ? [
          ...(node.kind === 'folder'
            ? [
                { label: t('Nouvelle procédure ici'), icon: 'pi pi-file-plus', command: () => emit('create', 'procedure', folder) },
                { label: t('Nouveau dossier ici'), icon: 'pi pi-folder-plus', command: () => emit('create', 'folder', folder) },
                { label: t('Importer une archive ici (.zip)…'), icon: 'pi pi-upload', command: () => emit('importHere', folder) },
                { separator: true },
              ]
            : []),
          { label: t('Renommer'), icon: 'pi pi-pencil', command: () => emit('rename', node) },
          ...(node.kind === 'procedure'
            ? [
                { label: t('Dupliquer'), icon: 'pi pi-copy', command: () => emit('duplicate', node) },
                { label: t('Enregistrer comme modèle'), icon: 'pi pi-clone', command: () => emit('saveTemplate', node) },
              ]
            : []),
          ...(node.kind === 'template' ? [{ label: t('Nouvelle procédure depuis ce modèle'), icon: 'pi pi-file-plus', command: () => emit('fromTemplate', node) }] : []),
          ...(node.kind !== 'template' && parentOf(node.path) ? [{ label: t('Sortir du dossier'), icon: 'pi pi-arrow-up-left', command: () => emit('move', node, '') }] : []),
          { separator: true },
          { label: t('Mettre à la corbeille'), icon: 'pi pi-trash', class: 'menu-danger', command: () => emit('remove', node) },
        ]
      : []),
  ];
});

function openMenu(event: MouseEvent, node: TestNodeDTO): void {
  target.value = node;
  menu.value?.show(event);
}

const createItems = computed<MenuItem[]>(() => [
  { label: t('Nouvelle procédure'), icon: 'pi pi-file-plus', command: () => emit('create', 'procedure', '') },
  { label: t('Nouveau dossier'), icon: 'pi pi-folder-plus', command: () => emit('create', 'folder', '') },
  { label: t('Nouveau modèle'), icon: 'pi pi-clone', command: () => emit('create', 'template', '') },
]);

// --- Glisser-déposer ---
const dragging = ref<TestNodeDTO | null>(null);
const dropTarget = ref<string | null>(null);

function onDragStart(event: DragEvent, node: TestNodeDTO): void {
  if (!writable.value || node.kind === 'template') return;
  dragging.value = node;
  event.dataTransfer?.setData('text/plain', node.path);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function canDrop(folder: string): boolean {
  const node = dragging.value;
  if (!node) return false;
  if (parentOf(node.path) === folder) return false;
  return !(node.kind === 'folder' && (folder === node.path || folder.startsWith(`${node.path}/`)));
}

function onDragOver(event: DragEvent, folder: string): void {
  if (!canDrop(folder)) return;
  event.preventDefault();
  dropTarget.value = folder;
}

function onDrop(event: DragEvent, folder: string): void {
  event.preventDefault();
  const node = dragging.value;
  dragging.value = null;
  dropTarget.value = null;
  if (node && canDrop(folder)) emit('move', node, folder);
}

function onDragEnd(): void {
  dragging.value = null;
  dropTarget.value = null;
}
</script>

<template>
  <div class="tree">
    <div class="tree-head">
      <IconField class="filter">
        <InputIcon class="pi pi-search" />
        <InputText v-model="filter" size="small" fluid :placeholder="$t('Filtrer…')" :aria-label="$t('Filtrer les procédures')" />
      </IconField>
      <Button v-if="writable" v-tooltip.bottom="$t('Créer')" icon="pi pi-plus" text rounded size="small" :aria-label="$t('Créer')" aria-haspopup="true" data-test="tree-create" @click="createMenu?.toggle($event)" />
      <Menu ref="createMenu" :model="createItems" popup />
      <Button v-tooltip.bottom="$t('Replier le panneau')" icon="pi pi-angle-double-left" text rounded size="small" severity="secondary" :aria-label="$t('Replier le panneau')" @click="emit('collapse')" />
    </div>

    <div class="scroll" :class="{ 'drop-root': dropTarget === '' }" @dragover="onDragOver($event, '')" @drop="onDrop($event, '')">
      <ul class="rows" role="tree" :aria-label="$t('Procédures')">
        <li
          v-for="row in rows"
          :key="row.node.id"
          role="treeitem"
          :aria-expanded="row.folder ? row.open : undefined"
          :aria-selected="row.node.id === selectedId"
          class="row"
          :class="{ selected: row.node.id === selectedId, folder: row.folder, 'drop-into': row.folder && dropTarget === row.node.path }"
          :style="{ paddingLeft: `${0.4 + row.depth * 0.95}rem` }"
          :draggable="writable"
          :data-test="`tree-${row.node.path}`"
          @click="row.folder ? toggle(row.node.path) : emit('open', row.node.id)"
          @contextmenu.prevent="openMenu($event, row.node)"
          @dragstart="onDragStart($event, row.node)"
          @dragend="onDragEnd"
          @dragover.stop="row.folder ? onDragOver($event, row.node.path) : onDragOver($event, parentOf(row.node.path))"
          @drop.stop="onDrop($event, row.folder ? row.node.path : parentOf(row.node.path))"
        >
          <template v-if="row.folder">
            <i class="pi chevron" :class="row.open ? 'pi-chevron-down' : 'pi-chevron-right'"></i>
            <i class="pi kind-icon" :class="row.open ? 'pi-folder-open' : 'pi-folder'"></i>
            <span class="name truncate">{{ testTitle(row.node.path) }}</span>
            <span class="muted small badge">{{ itemCount(row.node.path) }}</span>
          </template>
          <template v-else>
            <span class="chevron-space"></span>
            <span v-tooltip.right="$t(TEST_PROCEDURE_STATUS_META[row.node.status].label)" class="status" :style="{ background: TEST_PROCEDURE_STATUS_META[row.node.status].color }" :aria-label="$t(TEST_PROCEDURE_STATUS_META[row.node.status].label)"></span>
            <span class="name truncate">{{ testTitle(row.node.path) }}</span>
            <i v-if="busyIds.has(row.node.id)" v-tooltip.right="$t('En cours de modification')" class="pi pi-pencil busy"></i>
            <i v-if="row.node.lastRun" v-tooltip.right="$t(TEST_RUN_META[row.node.lastRun.status].label)" class="last-run" :class="TEST_RUN_META[row.node.lastRun.status].icon" :style="{ color: TEST_RUN_META[row.node.lastRun.status].color }"></i>
          </template>
        </li>
      </ul>
      <p v-if="!rows.length" class="muted small empty">{{ filter ? $t('Aucune procédure ne correspond.') : $t('Aucune procédure pour l’instant.') }}</p>

      <section class="templates">
        <header class="templates-head">
          <i class="pi pi-clone"></i>
          <strong>{{ $t('Modèles') }}</strong>
          <span class="muted small">{{ templates.length }}</span>
          <span class="grow"></span>
          <Button v-if="writable" v-tooltip.top="$t('Nouveau modèle')" icon="pi pi-plus" text rounded size="small" severity="secondary" :aria-label="$t('Nouveau modèle')" @click="emit('create', 'template', '')" />
        </header>
        <ul v-if="templates.length" class="rows">
          <li v-for="template in templates" :key="template.id" class="row" :class="{ selected: template.id === selectedId }" @click="emit('open', template.id)" @contextmenu.prevent="openMenu($event, template)">
            <i class="pi pi-clone kind-icon template-icon"></i>
            <span class="name truncate">{{ testTitle(template.path) }}</span>
            <span class="muted small badge">{{ template.itemCount }}</span>
          </li>
        </ul>
        <p v-else class="muted small hint">{{ $t('Une procédure ou des chapitres à réutiliser (connexion, mise en place…) : clic droit, « Enregistrer comme modèle ».') }}</p>
      </section>
    </div>
    <ContextMenu ref="menu" :model="menuItems" />
  </div>
</template>

<style scoped>
.tree {
  display: flex;
  flex-direction: column;
  min-height: 0;
}
.tree-head {
  display: flex;
  align-items: center;
  gap: 0.15rem;
  padding: 0.5rem 0.4rem 0.4rem 0.6rem;
}
.filter {
  flex: 1;
}
.scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 0.35rem 0.75rem;
}
.scroll.drop-root {
  background: color-mix(in srgb, var(--fb-accent) 6%, transparent);
}
.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 1.95rem;
  padding: 0 0.45rem;
  border-radius: 7px;
  font-size: 0.88rem;
  cursor: pointer;
  user-select: none;
}
.row:hover {
  background: var(--fb-panel-alt);
}
.row.selected {
  background: color-mix(in srgb, var(--fb-module-tests) 15%, transparent);
  color: var(--fb-text);
  font-weight: 600;
}
.row.drop-into {
  outline: 2px dashed var(--fb-accent);
  outline-offset: -2px;
}
.chevron {
  width: 0.8rem;
  color: var(--fb-muted);
  font-size: 0.65rem;
}
.chevron-space {
  width: 0.8rem;
}
.kind-icon {
  color: var(--fb-muted);
}
.folder .kind-icon {
  color: var(--fb-module-tests);
}
.template-icon {
  color: #a855f7;
}
.status {
  flex: none;
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 999px;
}
.name {
  flex: 1;
  min-width: 0;
}
.badge {
  flex: none;
}
.busy {
  color: var(--fb-module-tests);
  font-size: 0.75rem;
}
.last-run {
  flex: none;
  font-size: 0.85rem;
}
.empty {
  margin: 0.75rem 0.6rem;
}
.templates {
  margin-top: 1rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--fb-border);
}
.templates-head {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0 0.45rem 0.25rem;
  font-size: 0.85rem;
}
.templates-head .pi-clone {
  color: #a855f7;
}
.grow {
  flex: 1;
}
.hint {
  margin: 0.25rem 0.6rem;
}
</style>
