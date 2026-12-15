<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import { docTitle, type DocSearchHitDTO } from '@shared/docs';
import { formatDocTarget, formatDocZone, LATEST_TAG, parseDocTarget, TEST_DOC_LIMITS, zoneLines, type TestDocRequirement, type TestDocZone } from '@shared/testDocTargets';
import { testId } from '@shared/testing';
import { api } from '@/api';
import { t } from '@/i18n';
import { docCitationRoute } from '@/utils/citations';
import TestDocPickerDialog from './TestDocPickerDialog.vue';

/**
 * Exigences portées par des documents : une note de la documentation, à une version étiquetée (`spec:v1`) ou à sa
 * dernière version (`spec:latest`, si l'espace le permet), entière ou réduite à des zones (`l10-15`, `#Titre`, `<id>`).
 * Chacune s'ouvre sur sa version, ses lignes surlignées. En édition, la cible s'écrit avec des suggestions : la note,
 * puis ses étiquettes, puis ses titres et ses balises.
 */
const props = withDefaults(defineProps<{ requirements: readonly TestDocRequirement[]; editable?: boolean; allowLatest?: boolean }>(), { editable: false, allowLatest: false });
const emit = defineEmits<{ update: [requirements: TestDocRequirement[]] }>();

// --- Lecture : nom, étiquette et lignes de chaque exigence -----------------------------------------------------------

interface NoteInfo {
  title: string;
  path: string;
  /** Texte de la dernière version. */
  content: string;
}
interface VersionInfo {
  tag: string | null;
  content: string;
}
const notes = ref(new Map<number, NoteInfo | null>());
const versions = ref(new Map<number, VersionInfo | null>());

async function loadNote(nodeId: number): Promise<NoteInfo | null> {
  if (notes.value.has(nodeId)) return notes.value.get(nodeId) ?? null;
  notes.value = new Map(notes.value).set(nodeId, null);
  try {
    const { node, content } = await api.docNode(nodeId);
    const info = { title: docTitle(node.path), path: node.path, content: content ?? '' };
    notes.value = new Map(notes.value).set(nodeId, info);
    return info;
  } catch {
    return null;
  }
}

async function loadVersion(versionId: number): Promise<VersionInfo | null> {
  if (versions.value.has(versionId)) return versions.value.get(versionId) ?? null;
  versions.value = new Map(versions.value).set(versionId, null);
  try {
    const { content, version } = await api.docVersion(versionId);
    const info = { tag: version.tag, content };
    versions.value = new Map(versions.value).set(versionId, info);
    return info;
  } catch {
    return null;
  }
}

watch(
  () => props.requirements.map((entry) => `${entry.nodeId}:${entry.versionId}`).join(','),
  () => {
    for (const entry of props.requirements) {
      void loadNote(entry.nodeId);
      if (entry.versionId !== null) void loadVersion(entry.versionId);
    }
  },
  { immediate: true },
);

interface Row {
  requirement: TestDocRequirement;
  note: NoteInfo | null | undefined;
  label: string;
  /** Zones absentes de la version visée. */
  missing: string[];
  route: ReturnType<typeof docCitationRoute> | null;
}

const rows = computed<Row[]>(() =>
  props.requirements.map((requirement) => {
    const note = notes.value.get(requirement.nodeId);
    const version = requirement.versionId === null ? null : versions.value.get(requirement.versionId);
    const tag = requirement.versionId === null ? LATEST_TAG : (version?.tag ?? `#${requirement.versionId}`);
    const content = requirement.versionId === null ? note?.content : version?.content;
    const missing: string[] = [];
    const ranges: Array<{ from: number; to: number }> = [];
    if (content !== undefined) {
      for (const zone of requirement.zones) {
        const found = zoneLines(content, zone);
        if (found) ranges.push(found);
        else missing.push(formatDocZone(zone));
      }
    }
    return {
      requirement,
      note,
      label: formatDocTarget(note?.title ?? `doc:${requirement.nodeId}`, tag, requirement.zones),
      missing,
      route: note ? docCitationRoute(requirement.nodeId, ranges.length ? [...ranges].sort((a, b) => a.from - b.from) : null, requirement.versionId) : null,
    };
  }),
);

// --- Choix visuel : document, version et éléments ---
const pickerOpen = ref(false);
const editing = ref<TestDocRequirement | null>(null);

function openPicker(requirement: TestDocRequirement | null = null): void {
  editing.value = requirement;
  pickerOpen.value = true;
}

function onPicked(requirement: TestDocRequirement): void {
  const exists = props.requirements.some((entry) => entry.id === requirement.id);
  if (!exists && props.requirements.length >= TEST_DOC_LIMITS.requirements) return;
  emit('update', exists ? props.requirements.map((entry) => (entry.id === requirement.id ? requirement : entry)) : [...props.requirements, requirement]);
}

function remove(requirement: TestDocRequirement): void {
  emit(
    'update',
    props.requirements.filter((entry) => entry.id !== requirement.id),
  );
}

// --- Saisie : `nom:étiquette[:zones]`, avec suggestions ------------------------------------------------------------

const draft = ref('');
const error = ref('');
const busy = ref(false);
const focused = ref(false);
const highlighted = ref(0);
/** Note choisie dans les suggestions (ou retrouvée par son nom). */
const picked = ref<DocSearchHitDTO | null>(null);
const found = ref<DocSearchHitDTO[]>([]);
const tags = ref<Array<{ versionId: number; tag: string }>>([]);
/** Texte de la version choisie, pour proposer ses titres et ses balises. */
const targetContent = ref<string | null>(null);

const stage = computed<'doc' | 'tag' | 'zone'>(() => {
  const colons = draft.value.split(':').length - 1;
  return colons === 0 ? 'doc' : colons === 1 ? 'tag' : 'zone';
});
const namePart = computed(() => draft.value.split(':')[0]!.trim());
const tagPart = computed(() => draft.value.split(':')[1]?.trim() ?? '');
const zonePart = computed(() => {
  const rest = draft.value.split(':').slice(2).join(':');
  return rest.slice(rest.lastIndexOf(',') + 1).trim();
});

let searchTimer = 0;
let token = 0;
watch(namePart, (name) => {
  if (picked.value && picked.value.title.toLowerCase() !== name.toLowerCase()) picked.value = null;
  window.clearTimeout(searchTimer);
  if (!name) {
    found.value = [];
    return;
  }
  const mine = ++token;
  searchTimer = window.setTimeout(async () => {
    try {
      const { files } = await api.docSearch(name, 10);
      if (mine !== token) return;
      found.value = files.filter((file) => /\.md$/i.test(file.path));
      // Un nom tapé en entier désigne sa note, s'il n'y en a qu'une de ce nom.
      if (!picked.value) {
        const exact = found.value.filter((file) => file.title.toLowerCase() === name.toLowerCase());
        if (exact.length === 1) picked.value = exact[0]!;
      }
    } catch {
      found.value = [];
    }
  }, 180);
});

watch(
  () => picked.value?.id,
  async (nodeId) => {
    tags.value = [];
    targetContent.value = null;
    if (!nodeId) return;
    try {
      const { versions: list } = await api.docVersions(nodeId);
      if (picked.value?.id !== nodeId) return;
      tags.value = list.filter((version) => version.tag).map((version) => ({ versionId: version.id, tag: version.tag! }));
    } catch {
      tags.value = [];
    }
  },
);

/** Version désignée par l'étiquette tapée : son identifiant, `null` pour `latest`, `undefined` si inconnue. */
const chosenVersion = computed<number | null | undefined>(() => {
  const tag = tagPart.value.toLowerCase();
  if (!tag) return undefined;
  if (tag === LATEST_TAG) return props.allowLatest ? null : undefined;
  return tags.value.find((entry) => entry.tag.toLowerCase() === tag)?.versionId;
});

watch([() => picked.value?.id, chosenVersion], async ([nodeId, versionId]) => {
  targetContent.value = null;
  if (!nodeId || versionId === undefined) return;
  if (versionId === null) targetContent.value = (await loadNote(nodeId))?.content ?? null;
  else targetContent.value = (await loadVersion(versionId))?.content ?? null;
});

interface Suggestion {
  key: string;
  label: string;
  hint: string;
  icon: string;
  apply: () => void;
}

const suggestions = computed<Suggestion[]>(() => {
  if (!focused.value) return [];
  if (stage.value === 'doc') {
    return found.value.map((file) => ({
      key: `doc-${file.id}`,
      label: file.title,
      hint: `${file.spaceName} · ${file.path}`,
      icon: 'pi pi-file',
      apply: () => {
        picked.value = file;
        draft.value = `${file.title}:`;
      },
    }));
  }
  if (stage.value === 'tag') {
    if (!picked.value) return [];
    const typed = tagPart.value.toLowerCase();
    const list = [...tags.value.map((entry) => entry.tag), ...(props.allowLatest ? [LATEST_TAG] : [])];
    return list
      .filter((tag) => !typed || tag.toLowerCase().includes(typed))
      .map((tag) => ({
        key: `tag-${tag}`,
        label: tag,
        hint: tag === LATEST_TAG ? t('Dernière version, qui suit la note') : t('Version étiquetée'),
        icon: tag === LATEST_TAG ? 'pi pi-clock' : 'pi pi-tag',
        apply: () => {
          draft.value = `${namePart.value}:${tag}`;
        },
      }));
  }
  const content = targetContent.value;
  if (content === null) return [];
  const typed = zonePart.value.toLowerCase();
  const prefix = draft.value.slice(0, draft.value.length - zonePart.value.length);
  const headings = content
    .split('\n')
    .map((line) => /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => `${match[1]}${match[2]}`);
  const elements = [...content.matchAll(/<[A-Za-z][\w-]*\b[^>]*\sid\s*=\s*["']([A-Za-z][\w:.-]*)["']/g)].map((match) => `<${match[1]}>`);
  return [...new Set([...headings, ...elements])]
    .filter((zone) => !typed || zone.toLowerCase().includes(typed.replace(/^#+/, '')))
    .slice(0, 12)
    .map((zone) => ({
      key: `zone-${zone}`,
      label: zone,
      hint: zone.startsWith('<') ? t('Balise HTML') : t('Chapitre'),
      icon: zone.startsWith('<') ? 'pi pi-code' : 'pi pi-hashtag',
      apply: () => {
        draft.value = `${prefix}${zone}`;
      },
    }));
});

watch(suggestions, () => (highlighted.value = 0));

const hint = computed(() => {
  if (stage.value === 'doc') return t('Tapez le nom d’une note, puis « : » et son étiquette.');
  if (stage.value === 'tag') return props.allowLatest ? t('Choisissez une étiquette de version, ou latest pour la dernière version.') : t('Choisissez une étiquette de version de la note.');
  return t('Zones séparées par des virgules : l10-15 (lignes), #Titre (chapitre), <id> (balise HTML).');
});

/** Ajoute l'exigence tapée, une fois vérifiée (note retrouvée, étiquette connue, zones lisibles). */
async function add(): Promise<void> {
  error.value = '';
  const parsed = parseDocTarget(draft.value);
  if ('error' in parsed) {
    error.value = parsed.error === 'zone' ? t('Zone illisible : « {zone} » (l10-15, #Titre ou <id>).', { zone: parsed.zone }) : t('Écrivez nom:étiquette, par exemple spec:v1.');
    return;
  }
  busy.value = true;
  try {
    let note = picked.value && picked.value.title.toLowerCase() === parsed.name.toLowerCase() ? picked.value : null;
    if (!note) {
      const { files } = await api.docSearch(parsed.name, 20);
      const exact = files.filter((file) => /\.md$/i.test(file.path) && file.title.toLowerCase() === parsed.name.toLowerCase());
      note = exact[0] ?? null;
    }
    if (!note) {
      error.value = t('Aucune note ne s’appelle « {name} ».', { name: parsed.name });
      return;
    }
    let versionId: number | null;
    if (parsed.tag.toLowerCase() === LATEST_TAG) {
      if (!props.allowLatest) {
        error.value = t('Cet espace exige une version étiquetée : latest n’y est pas autorisé.');
        return;
      }
      versionId = null;
    } else {
      const list = picked.value?.id === note.id && tags.value.length ? tags.value : (await api.docVersions(note.id)).versions.filter((version) => version.tag).map((version) => ({ versionId: version.id, tag: version.tag! }));
      const match = list.find((entry) => entry.tag.toLowerCase() === parsed.tag.toLowerCase());
      if (!match) {
        error.value = t('« {name} » n’a pas d’étiquette « {tag} ».', { name: note.title, tag: parsed.tag });
        return;
      }
      versionId = match.versionId;
    }
    if (props.requirements.length >= TEST_DOC_LIMITS.requirements) return;
    const requirement: TestDocRequirement = { id: testId(), nodeId: note.id, versionId, zones: parsed.zones as TestDocZone[] };
    emit('update', [...props.requirements, requirement]);
    draft.value = '';
    picked.value = null;
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy.value = false;
  }
}

function onKeydown(event: KeyboardEvent): void {
  const list = suggestions.value;
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && list.length) {
    event.preventDefault();
    highlighted.value = (highlighted.value + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
    return;
  }
  if (event.key === 'Tab' && list.length) {
    event.preventDefault();
    list[highlighted.value]?.apply();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    // Une suggestion encore à prendre (note, étiquette) ; sinon la cible est complète.
    if (list.length && stage.value !== 'zone' && !(stage.value === 'tag' && chosenVersion.value !== undefined)) list[highlighted.value]?.apply();
    else void add();
    return;
  }
  if (event.key === 'Escape') focused.value = false;
}

function onBlur(): void {
  window.setTimeout(() => (focused.value = false), 150);
}
</script>

<template>
  <div class="doc-requirements">
    <ul v-if="rows.length" class="list">
      <li v-for="row in rows" :key="row.requirement.id" class="row" data-test="doc-requirement">
        <router-link v-if="row.route" :to="row.route" class="target" :title="row.note?.path">
          <i class="pi pi-file icon"></i>
          <code class="truncate">{{ row.label }}</code>
          <span v-if="row.requirement.versionId === null" v-tooltip.top="$t('Suit la dernière version de la note')" class="badge latest">{{ $t('latest') }}</span>
          <span v-if="row.missing.length" v-tooltip.top="$t('Absent de cette version : {zones}', { zones: row.missing.join(', ') })" class="badge missing"><i class="pi pi-exclamation-triangle"></i></span>
        </router-link>
        <span v-else class="target muted">
          <i class="pi pi-lock icon"></i>
          <code class="truncate">{{ row.label }}</code>
          <span class="small">{{ row.note === undefined ? '' : $t('Document inaccessible') }}</span>
        </span>
        <Button v-if="editable" v-tooltip.top="$t('Modifier : document, version, éléments')" icon="pi pi-pencil" text rounded size="small" severity="secondary" :aria-label="$t('Modifier l’exigence')" data-test="doc-requirement-edit" @click="openPicker(row.requirement)" />
        <Button v-if="editable" v-tooltip.top="$t('Retirer')" icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="$t('Retirer')" @click="remove(row.requirement)" />
      </li>
    </ul>
    <div v-if="editable" class="add">
      <div class="field">
        <InputText
          v-model="draft"
          size="small"
          fluid
          :placeholder="$t('Document : spec:v1:l10-15,#Titre,<id>')"
          :aria-label="$t('Lier un document')"
          :disabled="busy"
          data-test="doc-requirement-input"
          @focus="focused = true"
          @blur="onBlur"
          @keydown="onKeydown"
          @input="error = ''"
        />
        <ul v-if="suggestions.length" class="suggestions" role="listbox" @mousedown.prevent>
          <li v-for="(suggestion, index) in suggestions" :key="suggestion.key" role="option" :aria-selected="index === highlighted" :class="{ active: index === highlighted }" @click="suggestion.apply()" @mouseenter="highlighted = index">
            <i :class="suggestion.icon"></i>
            <strong class="truncate">{{ suggestion.label }}</strong>
            <span class="muted small truncate">{{ suggestion.hint }}</span>
          </li>
        </ul>
      </div>
      <Button v-tooltip.top="$t('Ajouter')" icon="pi pi-plus" size="small" text :aria-label="$t('Ajouter')" :loading="busy" :disabled="!draft.includes(':')" data-test="doc-requirement-add" @click="add" />
      <Button v-tooltip.top="$t('Choisir dans la documentation : note, version et éléments')" icon="pi pi-window-maximize" size="small" text severity="secondary" :aria-label="$t('Choisir un document')" data-test="doc-requirement-pick" @click="openPicker()" />
    </div>
    <TestDocPickerDialog v-if="editable" v-model:visible="pickerOpen" :allow-latest="allowLatest" :initial="editing" @pick="onPicked" />
    <p v-if="editable && error" class="error small" role="alert">{{ error }}</p>
    <p v-else-if="editable && focused" class="muted small help">{{ hint }}</p>
  </div>
</template>

<style scoped>
.doc-requirements {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.target {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  padding: 0.3rem 0.55rem;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  color: inherit;
  text-decoration: none;
  font-size: 0.85rem;
}
a.target:hover {
  border-color: var(--fb-accent);
}
.icon {
  color: var(--fb-module-docs);
}
code {
  flex: 1;
  min-width: 0;
  font-size: 0.82rem;
}
.badge {
  flex: none;
  padding: 0 0.4rem;
  border-radius: 999px;
  font-size: 0.7rem;
  font-weight: 700;
}
.badge.latest {
  background: color-mix(in srgb, #f59e0b 18%, transparent);
  color: #b45309;
}
.badge.missing {
  color: #dc2626;
}
.add {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.field {
  position: relative;
  flex: 1;
  min-width: 0;
}
.suggestions {
  position: absolute;
  z-index: 20;
  top: calc(100% + 4px);
  right: 0;
  left: 0;
  max-height: 16rem;
  overflow-y: auto;
  margin: 0;
  padding: 0.25rem;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  background: var(--fb-panel);
  box-shadow: var(--fb-shadow-lg);
  list-style: none;
}
.suggestions li {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.35rem 0.5rem;
  border-radius: 6px;
  font-size: 0.85rem;
  cursor: pointer;
}
.suggestions li.active {
  background: var(--fb-accent-soft);
}
.suggestions .pi {
  color: var(--fb-muted);
}
.error {
  margin: 0;
  color: #dc2626;
}
.help {
  margin: 0;
}
</style>
