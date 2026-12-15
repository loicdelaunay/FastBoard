<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Select from 'primevue/select';
import { docTitle, type DocNodeDTO, type DocSpaceDTO, type DocVersionFileDTO } from '@shared/docs';
import { formatDocTarget, formatDocZone, LATEST_TAG, zoneLines, type TestDocRequirement, type TestDocZone } from '@shared/testDocTargets';
import { testId } from '@shared/testing';
import { api } from '@/api';
import DocPreview from '@/components/docs/DocPreview.vue';
import { renderedBlocks } from '@/utils/citedPreview';
import { formatDateTime } from '@/utils/format';

/**
 * Choix visuel d'une exigence portée par un document : l'espace et la note, la version (étiquetée, ou la dernière si
 * l'espace le permet), puis les éléments couverts, cliqués dans le rendu de cette version — un chapitre, une balise
 * HTML à `id`, ou un bloc (Maj + clic : une plage de lignes). Sans élément choisi, toute la note est couverte.
 */
const props = withDefaults(defineProps<{ allowLatest?: boolean; initial?: TestDocRequirement | null }>(), { allowLatest: false, initial: null });
const emit = defineEmits<{ pick: [requirement: TestDocRequirement] }>();
const visible = defineModel<boolean>('visible', { required: true });

const spaces = ref<DocSpaceDTO[]>([]);
const spaceId = ref<number | null>(null);
const notes = ref<DocNodeDTO[]>([]);
const spaceNodes = ref<DocNodeDTO[]>([]);
const filter = ref('');
const note = ref<DocNodeDTO | null>(null);
const tags = ref<Array<{ versionId: number; tag: string; createdAt: string }>>([]);
/** Version choisie : son identifiant, `null` pour la dernière version, `undefined` tant qu'aucune n'est choisie. */
const versionId = ref<number | null | undefined>(undefined);
const content = ref<string | null>(null);
const frozen = ref<DocVersionFileDTO[]>([]);
const zones = ref<TestDocZone[]>([]);
const loading = ref(false);
const hover = ref<string | null>(null);
const preview = ref<HTMLElement | null>(null);

const space = computed(() => spaces.value.find((entry) => entry.id === spaceId.value) ?? null);
const obsidian = computed(() => space.value?.obsidian ?? true);
const shownNotes = computed(() => {
  const query = filter.value.trim().toLowerCase();
  return notes.value.filter((entry) => !query || entry.path.toLowerCase().includes(query)).slice(0, 200);
});
const tagOf = computed(() => (versionId.value === null ? LATEST_TAG : (tags.value.find((entry) => entry.versionId === versionId.value)?.tag ?? null)));
const target = computed(() => (note.value && versionId.value !== undefined ? formatDocTarget(docTitle(note.value.path), versionId.value === null ? null : tagOf.value, zones.value) : ''));

watch(visible, async (open) => {
  if (!open) return;
  zones.value = props.initial ? [...props.initial.zones] : [];
  filter.value = '';
  try {
    spaces.value = (await api.docSpaces()).spaces;
  } catch {
    spaces.value = [];
  }
  let startSpace = spaces.value[0]?.id ?? null;
  let startNote: number | null = null;
  if (props.initial) {
    try {
      const { node } = await api.docNode(props.initial.nodeId);
      startSpace = node.spaceId;
      startNote = node.id;
    } catch {
      // Note devenue inaccessible : on repart du premier espace.
    }
  }
  await chooseSpace(startSpace, startNote, props.initial ? props.initial.versionId : undefined);
});

async function chooseSpace(id: number | null, noteId: number | null = null, version?: number | null): Promise<void> {
  spaceId.value = id;
  note.value = null;
  notes.value = [];
  tags.value = [];
  versionId.value = undefined;
  content.value = null;
  if (id === null) return;
  try {
    const result = await api.docSpace(id);
    spaceNodes.value = result.nodes;
    notes.value = result.nodes.filter((entry) => entry.kind === 'markdown').sort((a, b) => a.path.localeCompare(b.path));
  } catch {
    notes.value = [];
  }
  const start = noteId === null ? null : notes.value.find((entry) => entry.id === noteId);
  if (start) await chooseNote(start, version);
}

async function chooseNote(entry: DocNodeDTO, version?: number | null): Promise<void> {
  if (note.value?.id !== entry.id && version === undefined) zones.value = [];
  note.value = entry;
  tags.value = [];
  content.value = null;
  try {
    const { versions } = await api.docVersions(entry.id);
    tags.value = versions.filter((item) => item.tag).map((item) => ({ versionId: item.id, tag: item.tag!, createdAt: item.createdAt }));
  } catch {
    tags.value = [];
  }
  // Par défaut : la version demandée, sinon la dernière étiquetée, sinon la dernière version si l'espace le permet.
  const wanted = version !== undefined && (version === null ? props.allowLatest : tags.value.some((item) => item.versionId === version)) ? version : (tags.value[0]?.versionId ?? (props.allowLatest ? null : undefined));
  await chooseVersion(wanted);
}

async function chooseVersion(id: number | null | undefined): Promise<void> {
  versionId.value = id;
  content.value = null;
  frozen.value = [];
  if (id === undefined || !note.value) return;
  loading.value = true;
  try {
    if (id === null) content.value = (await api.docNode(note.value.id)).content ?? '';
    else {
      const found = await api.docVersion(id);
      content.value = found.content;
      frozen.value = found.files;
    }
  } finally {
    loading.value = false;
  }
  // Les zones qui n'existent pas dans cette version restent, signalées ; le rendu se marque une fois posé.
  await nextTick();
  window.setTimeout(paint, 120);
}

// --- Éléments : un clic dans le rendu ------------------------------------------------------------------------------

const markdownRoot = (): HTMLElement | null => preview.value?.querySelector<HTMLElement>('.doc-preview .markdown') ?? null;

/** Ce que désigne un bloc rendu : son chapitre, sa balise à `id`, sinon ses lignes. */
function zoneOfBlock(first: number, last: number): TestDocZone {
  const line = (content.value ?? '').split('\n')[first - 1] ?? '';
  const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
  if (heading && heading[2]) return { kind: 'heading', level: heading[1]!.length, title: heading[2] };
  const element = /<([A-Za-z][\w-]*)\b[^>]*\sid\s*=\s*["']([A-Za-z][\w:.-]*)["']/.exec(line);
  if (element) return { kind: 'element', id: element[2]! };
  return { kind: 'lines', from: first, to: last };
}

function blockAt(event: Event): { first: number; last: number } | null {
  const root = markdownRoot();
  if (!root || content.value === null) return null;
  let element = event.target as HTMLElement | null;
  while (element && element.parentElement !== root) element = element.parentElement;
  if (!element) return null;
  const block = renderedBlocks(root, content.value, obsidian.value)?.find((entry) => entry.element === element);
  return block ? { first: block.first, last: block.last } : null;
}

const sameZone = (a: TestDocZone, b: TestDocZone): boolean => JSON.stringify(a) === JSON.stringify(b);

function onPreviewClick(event: MouseEvent): void {
  // Le rendu sert à choisir : ni lien suivi, ni titre replié.
  event.preventDefault();
  event.stopPropagation();
  const block = blockAt(event);
  if (!block) return;
  const zone = zoneOfBlock(block.first, block.last);
  const last = zones.value.at(-1);
  // Maj + clic : la dernière plage de lignes s'étend jusqu'à ce bloc.
  if (event.shiftKey && zone.kind === 'lines' && last?.kind === 'lines') {
    zones.value = [...zones.value.slice(0, -1), { kind: 'lines', from: Math.min(last.from, zone.from), to: Math.max(last.to, zone.to) }];
  } else if (zones.value.some((entry) => sameZone(entry, zone))) {
    zones.value = zones.value.filter((entry) => !sameZone(entry, zone));
  } else {
    zones.value = [...zones.value, zone];
  }
}

function onPreviewMove(event: MouseEvent): void {
  const block = blockAt(event);
  hover.value = block ? formatDocZone(zoneOfBlock(block.first, block.last)) : null;
}

function removeZone(zone: TestDocZone): void {
  zones.value = zones.value.filter((entry) => !sameZone(entry, zone));
}

/** Zones absentes du texte de la version choisie. */
const missing = computed(() => (content.value === null ? [] : zones.value.filter((zone) => !zoneLines(content.value!, zone))));

/** Marque les blocs des zones choisies dans le rendu. */
function paint(): void {
  const root = markdownRoot();
  if (!root || content.value === null) return;
  for (const element of root.querySelectorAll('.md-picked')) element.classList.remove('md-picked');
  const blocks = renderedBlocks(root, content.value, obsidian.value);
  if (!blocks) return;
  for (const zone of zones.value) {
    const range = zoneLines(content.value, zone);
    if (!range) continue;
    for (const block of blocks) if (block.first <= range.to && block.last >= range.from) block.element.classList.add('md-picked');
  }
}
watch(zones, () => window.setTimeout(paint, 30), { deep: true });

function confirmPick(): void {
  if (!note.value || versionId.value === undefined) return;
  emit('pick', { id: props.initial?.id ?? testId(), nodeId: note.value.id, versionId: versionId.value, zones: zones.value });
  visible.value = false;
}
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="initial ? $t('Modifier l’exigence') : $t('Choisir un document à couvrir')" :style="{ width: 'min(76rem, calc(100vw - 2rem))' }" :content-style="{ padding: 0 }">
    <div class="picker">
      <aside class="side">
        <section class="block">
          <h4 class="label"><i class="pi pi-book"></i> {{ $t('Note') }}</h4>
          <Select :model-value="spaceId" :options="spaces" option-label="name" option-value="id" size="small" fluid :placeholder="$t('Espace de documentation')" :aria-label="$t('Espace de documentation')" @update:model-value="(id) => chooseSpace(id)" />
          <IconField>
            <InputIcon class="pi pi-search" />
            <InputText v-model="filter" size="small" fluid :placeholder="$t('Filtrer les notes…')" :aria-label="$t('Filtrer les notes')" />
          </IconField>
          <ul class="notes" role="listbox" :aria-label="$t('Notes')">
            <li v-for="entry in shownNotes" :key="entry.id">
              <button type="button" class="note" :class="{ active: note?.id === entry.id }" :title="entry.path" data-test="picker-note" @click="chooseNote(entry)">
                <i class="pi pi-file"></i>
                <span class="truncate">{{ docTitle(entry.path) }}</span>
                <small v-if="entry.path.includes('/')" class="muted truncate">{{ entry.path.slice(0, entry.path.lastIndexOf('/')) }}</small>
              </button>
            </li>
            <li v-if="!shownNotes.length" class="muted small empty">{{ spaceId === null ? $t('Aucun espace de documentation.') : $t('Aucune note.') }}</li>
          </ul>
        </section>
        <section v-if="note" class="block">
          <h4 class="label"><i class="pi pi-tag"></i> {{ $t('Version') }}</h4>
          <div class="versions" role="radiogroup" :aria-label="$t('Version')">
            <button v-for="entry in tags" :key="entry.versionId" type="button" role="radio" class="version" :class="{ active: versionId === entry.versionId }" :aria-checked="versionId === entry.versionId" data-test="picker-version" @click="chooseVersion(entry.versionId)">
              <i class="pi pi-tag"></i> <strong>{{ entry.tag }}</strong> <small class="muted">{{ formatDateTime(entry.createdAt) }}</small>
            </button>
            <button v-if="allowLatest" type="button" role="radio" class="version" :class="{ active: versionId === null }" :aria-checked="versionId === null" @click="chooseVersion(null)">
              <i class="pi pi-clock"></i> <strong>latest</strong> <small class="muted">{{ $t('suit la dernière version') }}</small>
            </button>
          </div>
          <p v-if="!tags.length && !allowLatest" class="muted small hint">{{ $t('Cette note n’a pas de version étiquetée : étiquetez la version à couvrir depuis son historique.') }}</p>
        </section>
      </aside>

      <section class="main">
        <header class="bar">
          <div class="zones">
            <span v-if="!zones.length" class="muted small">{{ $t('Toute la note. Cliquez un chapitre, une balise ou un bloc pour ne couvrir que lui ; Maj + clic pour une plage de lignes.') }}</span>
            <span v-for="zone in zones" :key="formatDocZone(zone)" class="zone" :class="{ missing: missing.includes(zone) }" data-test="picker-zone">
              <code>{{ formatDocZone(zone) }}</code>
              <button type="button" :aria-label="$t('Retirer')" @click="removeZone(zone)"><i class="pi pi-times"></i></button>
            </span>
          </div>
          <span v-if="hover" class="muted small hover">{{ $t('Clic : {zone}', { zone: hover }) }}</span>
        </header>
        <div class="preview-wrap">
          <p v-if="!note" class="placeholder muted">{{ $t('Choisissez une note à gauche.') }}</p>
          <p v-else-if="versionId === undefined" class="placeholder muted">{{ $t('Choisissez une version.') }}</p>
          <p v-else-if="loading || content === null" class="placeholder muted"><i class="pi pi-spin pi-spinner"></i></p>
          <div v-else ref="preview" class="picker-preview" data-test="picker-preview" @click.capture="onPreviewClick" @mousemove="onPreviewMove" @mouseleave="hover = null">
            <DocPreview :text="content" :nodes="spaceNodes" :note-path="note.path" :users="[]" :obsidian="obsidian" :frozen-files="frozen" :fold-key="`picker:${note.id}`" />
          </div>
        </div>
      </section>
    </div>
    <template #footer>
      <code v-if="target" class="target" data-test="picker-target">{{ target }}</code>
      <span class="grow"></span>
      <Button :label="$t('Annuler')" severity="secondary" text @click="visible = false" />
      <Button :label="initial ? $t('Enregistrer') : $t('Ajouter')" icon="pi pi-check" :disabled="!note || versionId === undefined" data-test="picker-confirm" @click="confirmPick" />
    </template>
  </Dialog>
</template>

<style scoped>
.picker {
  display: grid;
  grid-template-columns: 18rem minmax(0, 1fr);
  height: min(70vh, 46rem);
  border-top: 1px solid var(--fb-border);
}
.side {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-height: 0;
  padding: 0.9rem;
  overflow-y: auto;
  border-right: 1px solid var(--fb-border);
  background: var(--fb-panel-alt);
}
.block {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}
.label {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0;
  color: var(--fb-muted);
  font-family: inherit;
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.notes {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  max-height: 18rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.note,
.version {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  width: 100%;
  min-width: 0;
  padding: 0.35rem 0.5rem;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--fb-text);
  font: inherit;
  font-size: 0.86rem;
  text-align: left;
  cursor: pointer;
}
.note:hover,
.version:hover {
  background: var(--fb-panel);
}
.note.active,
.version.active {
  border-color: color-mix(in srgb, var(--fb-module-docs) 50%, var(--fb-border));
  background: color-mix(in srgb, var(--fb-module-docs) 12%, var(--fb-panel));
}
.note .pi {
  color: var(--fb-module-docs);
}
.note small {
  flex-shrink: 1;
  margin-left: auto;
}
.versions {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.version small {
  margin-left: auto;
}
.hint,
.empty {
  margin: 0;
  padding: 0.3rem 0.5rem;
}
.main {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding: 0.6rem 0.9rem;
  border-bottom: 1px solid var(--fb-border);
}
.zones {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 0.35rem;
  min-width: 0;
}
.zone {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 0.1rem 0.2rem 0.1rem 0.5rem;
  border: 1px solid color-mix(in srgb, var(--fb-module-tests) 45%, var(--fb-border));
  border-radius: 999px;
  background: color-mix(in srgb, var(--fb-module-tests) 10%, var(--fb-panel));
  font-size: 0.8rem;
}
.zone.missing {
  border-color: #dc2626;
  color: #dc2626;
}
.zone button {
  display: grid;
  place-items: center;
  width: 1.2rem;
  height: 1.2rem;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--fb-muted);
  cursor: pointer;
}
.zone button:hover {
  background: var(--fb-panel-alt);
  color: var(--fb-text);
}
.hover {
  font-family: var(--fb-font-mono, ui-monospace, monospace);
}
.preview-wrap {
  flex: 1;
  min-height: 0;
  padding: 1rem 1.25rem;
  overflow-y: auto;
}
.placeholder {
  display: grid;
  place-items: center;
  height: 100%;
  margin: 0;
}
.picker-preview :deep(.doc-preview .markdown > *) {
  border-radius: 4px;
  cursor: pointer;
  transition:
    outline-color 0.1s,
    background 0.1s;
  outline: 2px dashed transparent;
  outline-offset: 2px;
}
.picker-preview :deep(.doc-preview .markdown > *:hover) {
  outline-color: color-mix(in srgb, var(--fb-module-tests) 55%, transparent);
}
.picker-preview :deep(.doc-preview .markdown > .md-picked) {
  background: color-mix(in srgb, var(--fb-module-tests) 12%, transparent);
  box-shadow: inset 3px 0 0 var(--fb-module-tests);
}
.target {
  overflow: hidden;
  max-width: 50%;
  font-size: 0.85rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.grow {
  flex: 1;
}
@media (max-width: 760px) {
  .picker {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
  }
  .side {
    border-right: 0;
    border-bottom: 1px solid var(--fb-border);
  }
  .preview-wrap {
    max-height: 50vh;
  }
}
</style>
