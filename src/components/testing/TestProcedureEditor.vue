<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, provide, ref, toRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import InputText from 'primevue/inputtext';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import Select from 'primevue/select';
import SelectButton from 'primevue/selectbutton';
import { useConfirm } from 'primevue/useconfirm';
import {
  newChapter,
  newItem,
  newNote,
  procedureItems,
  renewChapter,
  renewStep,
  TEST_LIMITS,
  TEST_PRIORITIES,
  TEST_PRIORITY_META,
  TEST_PROCEDURE_STATUSES,
  TEST_PROCEDURE_STATUS_META,
  TEST_RUN_META,
  testAttachmentLink,
  testTitle,
  type TestChapter,
  type TestCommentDTO,
  type TestNoteKind,
  type TestOp,
  type TestStep,
  type TestStepPatch,
} from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import type { BoardLinksDTO } from '@shared/boards';
import { api } from '@/api';
import ReactionBar from '@/components/common/ReactionBar.vue';
import UserAvatarGroup from '@/components/common/UserAvatarGroup.vue';
import { useProcedure } from '@/composables/useProcedure';
import { graphMenuItem } from '@/composables/useGraphView';
import { t } from '@/i18n';
import { connection } from '@/offline/connection';
import { useAuthStore } from '@/stores/auth';
import { useTestingStore } from '@/stores/testing';
import { useAppStore } from '@/stores/app';
import { copyText } from '@/utils/docRender';
import { formatRelative } from '@/utils/format';
import { notify, notifyError } from '@/utils/notify';
import TestCommentsPanel from './TestCommentsPanel.vue';
import TestLinksPanel from './TestLinksPanel.vue';
import TestItemCard from './TestItemCard.vue';
import TestNoteCard from './TestNoteCard.vue';
import TestRequirements from './TestRequirements.vue';
import TestDocRequirements from './TestDocRequirements.vue';
import TestTextField from './TestTextField.vue';
import TestAttachmentList from './TestAttachmentList.vue';
import { TEST_MENTION_EXTRA } from './testMentions';
import { downloadTestExport } from './transfer';
import { docFileIcon } from '@shared/docs';

/**
 * Une procédure de test : en-tête (statut, importance, exigences), sommaire, puis les chapitres et leurs items. En mode
 * Lecture, elle se lit comme un mode opératoire ; en mode Édition, chaque texte se modifie d'un clic, les images
 * s'annotent, les items se déplacent. Plusieurs personnes l'écrivent ensemble, item par item.
 */
const props = defineProps<{ nodeId: number; spaceId: number; users: readonly UserSummaryDTO[]; focusItem?: string | null }>();
const emit = defineEmits<{ open: [nodeId: number]; closed: []; run: [runId: number]; history: [] }>();

const store = useTestingStore();
const app = useAppStore();
const auth = useAuthStore();
const router = useRouter();
const confirm = useConfirm();
const session = useProcedure(toRef(props, 'nodeId'));
const doc = session.doc;
const node = session.node;

// --- Mode ---
const MODE_KEY = 'fb.tests.mode';
const storedMode = (() => {
  try {
    return localStorage.getItem(MODE_KEY) === 'edit' ? 'edit' : 'read';
  } catch {
    return 'read';
  }
})();
const mode = ref<'read' | 'edit'>(storedMode);
watch(mode, (value) => {
  try {
    localStorage.setItem(MODE_KEY, value);
  } catch {
    // Choix gardé pour cette page seulement.
  }
});
const modes = computed(() => [
  { value: 'read', label: t('Lecture'), icon: 'pi pi-book' },
  { value: 'edit', label: t('Édition'), icon: 'pi pi-pencil' },
]);
const canEdit = computed(() => store.canEdit && !connection.offline);
const editMode = computed(() => mode.value === 'edit' && store.canEdit);
const writable = computed(() => editMode.value && canEdit.value);
// Une procédure vide s'ouvre directement en édition pour qui peut l'écrire.
watch(doc, (value, previous) => {
  if (value && !previous && store.canEdit && !value.chapters.length) mode.value = 'edit';
});

const isTemplate = computed(() => node.value?.kind === 'template');
const title = computed(() => (node.value ? testTitle(node.value.path) : ''));
const folder = computed(() => (node.value?.path.includes('/') ? node.value.path.slice(0, node.value.path.lastIndexOf('/')) : ''));
const items = computed(() => (doc.value ? procedureItems(doc.value) : []));
const numbers = computed(() => new Map(items.value.map((entry) => [entry.item.id, entry.number])));
const people = computed(() => props.users);
// Les pièces jointes de la procédure se citent par `@` dans tous ses textes.
provide(
  TEST_MENTION_EXTRA,
  computed(() => (doc.value?.attachments ?? []).map((attachment) => ({ key: attachment.id, label: attachment.name, hint: t('Pièce jointe'), icon: docFileIcon(attachment.name), insert: testAttachmentLink(attachment) }))),
);
const userOf = (id: number) => props.users.find((user) => user.id === id) ?? { id, name: '?', avatarVersion: 0 };

// --- Présence : qui modifie quoi ---
const locks = computed(() => store.editorsOf(props.nodeId, auth.user?.id));
const viewers = computed(() => [...new Set(store.editors.filter((editor) => editor.nodeId === props.nodeId && editor.userId !== auth.user?.id).map((editor) => editor.userId))].map(userOf));
let blurTimer = 0;
function focusOn(target: string): void {
  window.clearTimeout(blurTimer);
  store.setFocus(props.nodeId, target);
}
function blurOff(): void {
  window.clearTimeout(blurTimer);
  blurTimer = window.setTimeout(() => store.setFocus(props.nodeId, null), 500);
}
watch(
  () => props.nodeId,
  () => store.setFocus(props.nodeId, null),
  { immediate: true },
);
onBeforeUnmount(() => {
  window.clearTimeout(blurTimer);
  store.setFocus(null, null);
});

// --- Opérations ---
const send = (ops: TestOp[]): void => session.send(ops);
const meta = (patch: Extract<TestOp, { op: 'meta' }>['patch']): void => send([{ op: 'meta', patch }]);

function addChapter(index?: number): void {
  if (!doc.value) return;
  const chapter = newChapter(t('Chapitre {n}', { n: doc.value.chapters.length + 1 }));
  send([{ op: 'chapter.add', index: index ?? doc.value.chapters.length, chapter }]);
  void nextTick(() => document.getElementById(`chapter-${chapter.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

function moveChapter(chapter: TestChapter, delta: number): void {
  const index = doc.value?.chapters.findIndex((entry) => entry.id === chapter.id) ?? -1;
  if (index < 0) return;
  send([{ op: 'chapter.move', id: chapter.id, index: Math.max(0, index + delta) }]);
}

function removeChapter(chapter: TestChapter): void {
  const count = chapter.steps.filter((step) => step.type === 'item').length;
  confirm.require({
    header: t('Supprimer le chapitre « {name} » ?', { name: chapter.title || t('Sans titre') }),
    message: count ? t('Ses {n} items partent avec lui. L’historique garde la version d’avant.', { n: count }) : t('L’historique garde la version d’avant.'),
    icon: 'pi pi-trash',
    acceptLabel: t('Supprimer'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: () => send([{ op: 'chapter.remove', id: chapter.id }]),
  });
}

function addStep(chapter: TestChapter, index: number, step: TestStep): void {
  if (chapter.steps.length >= TEST_LIMITS.steps) {
    notify('warn', t('Chapitre plein'), t('Un chapitre compte au plus {n} étapes.', { n: TEST_LIMITS.steps }));
    return;
  }
  send([{ op: 'step.add', chapterId: chapter.id, index, step }]);
  if (step.type === 'item') void nextTick(() => document.getElementById(`item-${step.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
}

const updateStep = (id: string, patch: TestStepPatch): void => send([{ op: 'step.update', id, patch }]);

/** Monte ou descend une étape ; au bord d'un chapitre, elle passe au chapitre voisin. */
function moveStep(chapter: TestChapter, step: TestStep, delta: number): void {
  if (!doc.value) return;
  const chapters = doc.value.chapters;
  const chapterIndex = chapters.findIndex((entry) => entry.id === chapter.id);
  const index = chapter.steps.findIndex((entry) => entry.id === step.id);
  const target = index + delta;
  if (target >= 0 && target < chapter.steps.length) {
    send([{ op: 'step.move', id: step.id, chapterId: chapter.id, index: target }]);
    return;
  }
  const neighbour = chapters[chapterIndex + delta];
  if (!neighbour) return;
  send([{ op: 'step.move', id: step.id, chapterId: neighbour.id, index: delta < 0 ? neighbour.steps.length : 0 }]);
}

function isEdge(chapter: TestChapter, step: TestStep, delta: number): boolean {
  if (!doc.value) return true;
  const chapterIndex = doc.value.chapters.findIndex((entry) => entry.id === chapter.id);
  const index = chapter.steps.findIndex((entry) => entry.id === step.id);
  const target = index + delta;
  return (target < 0 || target >= chapter.steps.length) && !doc.value.chapters[chapterIndex + delta];
}

function duplicateStep(chapter: TestChapter, step: TestStep): void {
  const index = chapter.steps.findIndex((entry) => entry.id === step.id);
  addStep(chapter, index + 1, renewStep(step));
}

function removeStep(step: TestStep): void {
  const empty = step.type === 'item' ? !step.action.trim() && !step.expected.trim() && !step.media.length : !step.text.trim();
  if (empty) {
    send([{ op: 'step.remove', id: step.id }]);
    return;
  }
  confirm.require({
    header: step.type === 'item' ? t('Supprimer l’item {number} ?', { number: numbers.value.get(step.id) ?? '' }) : t('Supprimer l’encart ?'),
    message: t('L’historique garde la version d’avant.'),
    icon: 'pi pi-trash',
    acceptLabel: t('Supprimer'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: () => send([{ op: 'step.remove', id: step.id }]),
  });
}

function insertNote(chapter: TestChapter, after: TestStep, kind: TestNoteKind): void {
  const index = chapter.steps.findIndex((entry) => entry.id === after.id);
  addStep(chapter, index + 1, newNote(kind));
}

/** Chapitres d'un modèle de l'espace, ajoutés à la fin (copiés : le modèle peut ensuite changer sans eux). */
async function insertTemplate(templateId: number): Promise<void> {
  try {
    const { procedure } = await api.testProcedure(templateId);
    if (!doc.value) return;
    const start = doc.value.chapters.length;
    send(procedure.chapters.map((chapter, offset) => ({ op: 'chapter.add', index: start + offset, chapter: renewChapter(chapter) })));
    notify('success', t('Modèle inséré'), t('{n} chapitre ajouté|{n} chapitres ajoutés', { n: procedure.chapters.length }));
  } catch (error) {
    notifyError(error);
  }
}

// --- Titre ---
const renaming = ref(false);
const titleDraft = ref('');
function startRename(): void {
  if (!writable.value) return;
  titleDraft.value = title.value;
  renaming.value = true;
}
async function commitRename(): Promise<void> {
  if (!renaming.value) return;
  renaming.value = false;
  const name = titleDraft.value.trim().replace(/\//g, ' ');
  if (!name || name === title.value || !node.value) return;
  try {
    await api.testMoveNode(props.nodeId, isTemplate.value || !folder.value ? name : `${folder.value}/${name}`);
  } catch (error) {
    notifyError(error, t('Renommage impossible'));
  }
}

// --- Statut et importance ---
const statusOptions = computed(() => TEST_PROCEDURE_STATUSES.map((status) => ({ value: status, label: t(TEST_PROCEDURE_STATUS_META[status].label), color: TEST_PROCEDURE_STATUS_META[status].color, icon: TEST_PROCEDURE_STATUS_META[status].icon })));
const priorityOptions = computed(() => TEST_PRIORITIES.map((priority) => ({ value: priority, label: t(TEST_PRIORITY_META[priority].label), color: TEST_PRIORITY_META[priority].color })));

// --- Commentaires ---
const comments = ref<TestCommentDTO[]>([]);
const commentsOpen = ref(false);
const commentTarget = ref<string | null>(null);
async function loadComments(): Promise<void> {
  const id = props.nodeId;
  try {
    const result = await api.testComments(id);
    if (id === props.nodeId) comments.value = result.comments;
  } catch {
    comments.value = [];
  }
}
watch(() => props.nodeId, () => void loadComments(), { immediate: true });
const stopComments = store.onMessage((message) => {
  if (message.t === 'tests.comments' && message.nodeId === props.nodeId) comments.value = message.comments;
});
onBeforeUnmount(stopComments);
const openComments = computed(() => comments.value.filter((comment) => comment.parentId === null && !comment.resolvedAt));
const commentCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const comment of openComments.value) counts.set(comment.target, (counts.get(comment.target) ?? 0) + 1);
  return counts;
});
const targetLabels = computed(() => {
  const labels = new Map<string, string>();
  doc.value?.chapters.forEach((chapter, index) => labels.set(chapter.id, t('Chapitre {n} · {title}', { n: index + 1, title: chapter.title || t('Sans titre') })));
  for (const [id, number] of numbers.value) labels.set(id, t('Item {number}', { number }));
  labels.set('meta', t('En-tête'));
  return labels;
});
function showComments(target: string | null): void {
  commentTarget.value = target;
  commentsOpen.value = true;
  linksOpen.value = false;
}

// --- Liens et rétroliens ---
const linksOpen = ref(false);
const links = ref<BoardLinksDTO | null>(null);
async function loadLinks(): Promise<void> {
  const id = props.nodeId;
  links.value = null;
  try {
    const result = await api.testLinks(id);
    if (id === props.nodeId) links.value = result;
  } catch {
    if (id === props.nodeId) links.value = { backlinks: { notes: [], tickets: [], boards: [], tests: [] }, outgoing: { notes: [], tickets: [], boards: [], tests: [] } };
  }
}
function toggleLinks(): void {
  linksOpen.value = !linksOpen.value;
  if (linksOpen.value) {
    commentsOpen.value = false;
    void loadLinks();
  }
}
watch(
  () => props.nodeId,
  () => {
    if (linksOpen.value) void loadLinks();
  },
);
function reveal(target: string): void {
  const element = document.getElementById(`item-${target}`) ?? document.getElementById(`chapter-${target}`);
  element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  highlighted.value = target;
}

// --- Item cité (?item=…) ---
const highlighted = ref<string | null>(null);
watch(
  () => [props.focusItem, doc.value !== null] as const,
  ([item, ready]) => {
    if (!item || !ready) return;
    highlighted.value = item;
    void nextTick(() => window.setTimeout(() => document.getElementById(`item-${item}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50));
  },
  { immediate: true },
);

// --- Actions ---
async function startRun(): Promise<void> {
  try {
    const { run } = await api.testStartRun(props.nodeId, auth.user?.id ?? null);
    emit('run', run.id);
  } catch (error) {
    notifyError(error, t('Exécution non lancée'));
  }
}

async function duplicate(kind?: 'template' | 'procedure'): Promise<void> {
  try {
    const { node: copy } = await api.testDuplicate(props.nodeId, kind ? { kind } : {});
    notify('success', kind === 'template' ? t('Modèle enregistré') : kind === 'procedure' ? t('Procédure créée depuis le modèle') : t('Procédure dupliquée'));
    emit('open', copy.id);
  } catch (error) {
    notifyError(error);
  }
}

function remove(): void {
  confirm.require({
    header: t('Mettre « {name} » à la corbeille ?', { name: title.value }),
    message: t('Elle y reste {n} jours ; ses exécutions passées restent lisibles.', { n: TEST_LIMITS.retentionDays }),
    icon: 'pi pi-trash',
    acceptLabel: t('Mettre à la corbeille'),
    rejectLabel: t('Annuler'),
    acceptProps: { severity: 'danger' },
    rejectProps: { severity: 'secondary', text: true },
    accept: async () => {
      try {
        await api.testDeleteNode(props.nodeId);
        emit('closed');
      } catch (error) {
        notifyError(error);
      }
    },
  });
}

function copyLink(): void {
  void copyText(`${location.origin}${router.resolve({ name: 'test-file', params: { nodeId: props.nodeId } }).href}`).then(() => notify('success', t('Lien copié')));
}

const templates = computed(() => store.nodes.filter((entry) => entry.kind === 'template' && entry.id !== props.nodeId));
const moreMenu = ref<InstanceType<typeof Menu> | null>(null);
const templateMenu = ref<InstanceType<typeof Menu> | null>(null);
// --- Export PDF : la procédure telle qu'à l'écran (sans les notes de rédaction), images annotées comprises ---
const pdfBusy = ref(false);
async function exportPdf(): Promise<void> {
  const current = doc.value;
  if (!current || pdfBusy.value) return;
  pdfBusy.value = true;
  notify('info', t('PDF en préparation'), t('« {name} » arrive dans vos téléchargements dans un instant.', { name: title.value }));
  try {
    const { exportProcedurePdf } = await import('./procedurePdf');
    await exportProcedurePdf(title.value, current, { spaceName: store.space?.name ?? '', path: node.value?.path ?? title.value, users: props.users });
  } catch (error) {
    notifyError(error, t('Export PDF impossible'));
  } finally {
    pdfBusy.value = false;
  }
}

const moreItems = computed<MenuItem[]>(() => [
  { label: t('Copier le lien'), icon: 'pi pi-link', command: copyLink },
  { label: t('Historique des versions'), icon: 'pi pi-history', command: () => emit('history') },
  ...(isTemplate.value ? [] : [graphMenuItem('test', props.nodeId, title.value)]),
  { label: t('Exporter (.zip)'), icon: 'pi pi-download', disabled: connection.offline, command: () => downloadTestExport('procedure', props.nodeId) },
  { label: t('Exporter en PDF'), icon: 'pi pi-file-pdf', disabled: pdfBusy.value || !doc.value, command: () => void exportPdf() },
  ...(store.canEdit
    ? [
        { separator: true },
        isTemplate.value
          ? { label: t('Nouvelle procédure depuis ce modèle'), icon: 'pi pi-file-plus', disabled: connection.offline, command: () => void duplicate('procedure') }
          : { label: t('Enregistrer comme modèle'), icon: 'pi pi-clone', disabled: connection.offline, command: () => void duplicate('template') },
        { label: t('Dupliquer'), icon: 'pi pi-copy', disabled: connection.offline, command: () => void duplicate() },
        { separator: true },
        { label: t('Mettre à la corbeille'), icon: 'pi pi-trash', class: 'menu-danger', disabled: connection.offline, command: remove },
      ]
    : []),
]);
const templateItems = computed<MenuItem[]>(() =>
  templates.value.length
    ? templates.value.map((template) => ({ label: testTitle(template.path), icon: 'pi pi-clone', command: () => void insertTemplate(template.id) }))
    : [{ label: t('Aucun modèle dans cet espace'), disabled: true }],
);

const outlineOpen = ref(true);
const plain = (text: string): string => text.replace(/[#*_`>[\]()!~|-]/g, '').replace(/@\[([^\]]+)\]\([^)]*\)/g, '@$1').replace(/\s+/g, ' ').trim();
const shownSteps = (chapter: TestChapter): TestStep[] => chapter.steps.filter((step) => editMode.value || step.type === 'item' || step.kind !== 'editor');
</script>

<template>
  <div class="procedure-shell">
    <div class="procedure-main">
      <div v-if="session.loading.value && !doc" class="state muted"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</div>
      <div v-else-if="session.failed.value || !doc || !node" class="state">
        <i class="pi pi-exclamation-circle icon"></i>
        <p class="muted">{{ connection.offline ? $t('Hors ligne : cette procédure n’a pas été ouverte sur cet appareil avant la coupure.') : $t('Procédure indisponible.') }}</p>
        <Button :label="$t('Réessayer')" icon="pi pi-refresh" severity="secondary" outlined size="small" @click="session.reload()" />
      </div>
      <template v-else>
        <header class="hero">
          <div class="hero-top">
            <span v-if="isTemplate" class="template-badge"><i class="pi pi-clone"></i> {{ $t('Modèle') }}</span>
            <span v-if="folder" class="muted small folder"><i class="pi pi-folder"></i> {{ folder }}</span>
            <span class="grow"></span>
            <UserAvatarGroup v-if="viewers.length" v-tooltip.bottom="$t('Modifient cette procédure : {names}', { names: viewers.map((user) => user.name).join(', ') })" :users="viewers" size="small" />
            <span v-if="session.saving.value" class="muted small saving"><i class="pi pi-spin pi-spinner"></i> {{ $t('Enregistrement…') }}</span>
            <span v-else-if="connection.offline" class="muted small saving"><i class="pi pi-lock"></i> {{ $t('Lecture seule') }}</span>
            <SelectButton v-if="store.canEdit" v-model="mode" :options="modes" option-value="value" :allow-empty="false" size="small" class="modes" :aria-label="$t('Mode')" data-test="procedure-mode">
              <template #option="{ option }"><i :class="option.icon"></i> {{ option.label }}</template>
            </SelectButton>
          </div>
          <h1 v-if="!renaming" class="title" :class="{ editable: writable }" :title="writable ? $t('Renommer') : undefined" @click="startRename">{{ title }}</h1>
          <form v-else class="rename" @submit.prevent="commitRename">
            <InputText v-model="titleDraft" autofocus fluid :maxlength="TEST_LIMITS.nameMax" class="rename-input" :aria-label="$t('Nom de la procédure')" @blur="commitRename" @keydown.escape="renaming = false" />
          </form>
          <div class="facts">
            <Select v-if="writable" :model-value="doc.status" :options="statusOptions" option-label="label" option-value="value" size="small" class="fact-select" :aria-label="$t('Statut de la rédaction')" @update:model-value="(status) => meta({ status })">
              <template #value="{ value }"><span class="pill" :style="{ '--pill': TEST_PROCEDURE_STATUS_META[value as 'draft'].color }"><i :class="TEST_PROCEDURE_STATUS_META[value as 'draft'].icon"></i> {{ $t(TEST_PROCEDURE_STATUS_META[value as 'draft'].label) }}</span></template>
              <template #option="{ option }"><span class="pill" :style="{ '--pill': option.color }"><i :class="option.icon"></i> {{ option.label }}</span></template>
            </Select>
            <span v-else class="pill" :style="{ '--pill': TEST_PROCEDURE_STATUS_META[doc.status].color }"><i :class="TEST_PROCEDURE_STATUS_META[doc.status].icon"></i> {{ $t(TEST_PROCEDURE_STATUS_META[doc.status].label) }}</span>
            <Select v-if="writable" :model-value="doc.priority" :options="priorityOptions" option-label="label" option-value="value" size="small" class="fact-select" :aria-label="$t('Importance')" @update:model-value="(priority) => meta({ priority })">
              <template #value="{ value }"><span class="priority"><span class="dot" :style="{ background: TEST_PRIORITY_META[value as 'low'].color }"></span>{{ $t(TEST_PRIORITY_META[value as 'low'].label) }}</span></template>
              <template #option="{ option }"><span class="priority"><span class="dot" :style="{ background: option.color }"></span>{{ option.label }}</span></template>
            </Select>
            <span v-else class="priority"><span class="dot" :style="{ background: TEST_PRIORITY_META[doc.priority].color }"></span>{{ $t('Importance : {level}', { level: $t(TEST_PRIORITY_META[doc.priority].label) }) }}</span>
            <span class="muted small count"><i class="pi pi-list"></i> {{ $t('{n} chapitre|{n} chapitres', { n: doc.chapters.length }) }} · {{ $t('{n} item|{n} items', { n: items.length }) }}</span>
            <span v-if="node.lastRun" v-tooltip.bottom="$t('Dernier passage {when}', { when: formatRelative(node.lastRun.at) })" class="pill run" :style="{ '--pill': TEST_RUN_META[node.lastRun.status].color }"><i :class="TEST_RUN_META[node.lastRun.status].icon"></i> {{ $t(TEST_RUN_META[node.lastRun.status].label) }}</span>
            <span class="grow"></span>
            <ReactionBar v-if="!isTemplate" kind="test" :target-id="nodeId" :users="users" compact />
            <Button v-if="!isTemplate" v-tooltip.bottom="$t('Liens et rétroliens')" icon="pi pi-link" text size="small" :severity="linksOpen ? undefined : 'secondary'" :aria-label="$t('Liens et rétroliens')" data-test="procedure-links" @click="toggleLinks" />
            <Button v-tooltip.bottom="$t('Commentaires')" :label="openComments.length ? String(openComments.length) : undefined" icon="pi pi-comments" text size="small" severity="secondary" :aria-label="$t('Commentaires')" @click="commentsOpen ? (commentsOpen = false) : showComments(null)" />
            <Button v-if="!isTemplate && store.canEdit" :label="$t('Passer le test')" icon="pi pi-play" size="small" :disabled="connection.offline || !items.length" data-test="procedure-run" @click="startRun" />
            <Button v-tooltip.bottom="$t('Plus d’actions')" icon="pi pi-ellipsis-v" text rounded size="small" severity="secondary" :aria-label="$t('Plus d’actions')" aria-haspopup="true" @click="moreMenu?.toggle($event)" />
            <Menu ref="moreMenu" :model="moreItems" popup />
          </div>
        </header>

        <div class="layout" :class="{ 'no-outline': !outlineOpen || !doc.chapters.length }">
          <nav v-if="outlineOpen && doc.chapters.length" class="outline" :aria-label="$t('Sommaire')">
            <div class="outline-head">
              <strong>{{ $t('Sommaire') }}</strong>
              <Button v-tooltip.right="$t('Masquer le sommaire')" icon="pi pi-angle-double-left" text rounded size="small" severity="secondary" :aria-label="$t('Masquer le sommaire')" @click="outlineOpen = false" />
            </div>
            <ol class="outline-list">
              <li v-for="(chapter, chapterIndex) in doc.chapters" :key="chapter.id">
                <a :href="`#chapter-${chapter.id}`" class="outline-chapter" @click.prevent="reveal(chapter.id)">
                  <span class="outline-number">{{ chapterIndex + 1 }}</span> <span class="truncate">{{ chapter.title || $t('Sans titre') }}</span>
                </a>
                <ol class="outline-items">
                  <li v-for="step in chapter.steps.filter((entry) => entry.type === 'item')" :key="step.id">
                    <a :href="`#item-${step.id}`" class="outline-item" :class="{ locked: locks.has(step.id), current: highlighted === step.id }" @click.prevent="reveal(step.id)">
                      <span class="outline-number">{{ numbers.get(step.id) }}</span>
                      <span class="truncate">{{ step.type === 'item' ? plain(step.action) || $t('Item sans action') : '' }}</span>
                    </a>
                  </li>
                </ol>
              </li>
            </ol>
          </nav>

          <div class="content">
            <Button v-if="!outlineOpen && doc.chapters.length" :label="$t('Sommaire')" icon="pi pi-list" text size="small" severity="secondary" class="outline-toggle" @click="outlineOpen = true" />

            <section class="card intro" :class="{ locked: locks.has('meta') }">
              <div class="intro-grid">
                <div class="intro-block">
                  <h3 class="block-title"><i class="pi pi-flag"></i> {{ $t('Objectif') }}</h3>
                  <TestTextField :model-value="doc.description" :editable="writable && !locks.has('meta')" :people="people" :placeholder="$t('Ce que vérifie cette procédure…')" @commit="(description) => meta({ description })" @focus="focusOn('meta')" @blur="blurOff" />
                  <p v-if="!doc.description.trim() && !writable" class="muted small none">{{ $t('Pas d’objectif précisé.') }}</p>
                </div>
                <div class="intro-block">
                  <h3 class="block-title"><i class="pi pi-key"></i> {{ $t('Prérequis') }}</h3>
                  <TestTextField :model-value="doc.prerequisites" :editable="writable && !locks.has('meta')" :people="people" :placeholder="$t('Compte de test, données, environnement…')" @commit="(prerequisites) => meta({ prerequisites })" @focus="focusOn('meta')" @blur="blurOff" />
                  <p v-if="!doc.prerequisites.trim() && !writable" class="muted small none">{{ $t('Aucun prérequis.') }}</p>
                </div>
                <div class="intro-block">
                  <h3 class="block-title"><i class="pi pi-link"></i> {{ $t('Exigences couvertes') }}</h3>
                  <TestRequirements :ticket-ids="doc.requirements" :editable="writable" :others="doc.docRequirements.length" @update="(requirements) => meta({ requirements })" />
                  <TestDocRequirements
                    v-if="app.info.docs"
                    :requirements="doc.docRequirements"
                    :editable="writable"
                    :allow-latest="store.space?.allowLatest ?? false"
                    @update="(docRequirements) => meta({ docRequirements })"
                  />
                </div>
                <div v-if="writable || doc.attachments.length" class="intro-block" data-test="procedure-attachments">
                  <h3 class="block-title"><i class="pi pi-paperclip"></i> {{ $t('Pièces jointes') }}</h3>
                  <TestAttachmentList :attachments="doc.attachments" :space-id="spaceId" :editable="writable && !locks.has('meta')" @update="(attachments) => meta({ attachments })" />
                </div>
              </div>
            </section>

            <div v-if="!doc.chapters.length" class="card empty">
              <i class="pi pi-list-check icon"></i>
              <h3>{{ $t('Procédure vide') }}</h3>
              <p class="muted">{{ writable ? $t('Découpez la procédure en chapitres, puis en items : une action, un résultat attendu, et des images pour montrer où cliquer.') : $t('Rien n’a encore été écrit.') }}</p>
              <div v-if="writable" class="empty-actions">
                <Button :label="$t('Commencer la procédure')" icon="pi pi-plus" data-test="procedure-start" @click="addChapter()" />
                <Button v-if="templates.length" :label="$t('Partir d’un modèle')" icon="pi pi-clone" severity="secondary" outlined aria-haspopup="true" @click="templateMenu?.toggle($event)" />
              </div>
            </div>

            <section v-for="(chapter, chapterIndex) in doc.chapters" :id="`chapter-${chapter.id}`" :key="chapter.id" class="chapter" :data-test="`chapter-${chapterIndex}`">
              <header class="chapter-head" :class="{ locked: locks.has(chapter.id) }">
                <span class="chapter-number">{{ chapterIndex + 1 }}</span>
                <div class="chapter-title">
                  <TestTextField
                    :model-value="chapter.title"
                    :editable="writable && !locks.has(chapter.id)"
                    :people="people"
                    :placeholder="$t('Titre du chapitre')"
                    small
                    :maxlength="TEST_LIMITS.titleMax"
                    class="chapter-title-field"
                    @commit="(value) => send([{ op: 'chapter.update', id: chapter.id, patch: { title: value } }])"
                    @focus="focusOn(chapter.id)"
                    @blur="blurOff"
                  />
                </div>
                <UserAvatarGroup v-if="locks.get(chapter.id)" :users="locks.get(chapter.id)!.map(userOf)" size="small" />
                <Button v-if="commentCounts.get(chapter.id)" v-tooltip.top="$t('Commentaires')" :label="String(commentCounts.get(chapter.id))" icon="pi pi-comment" text size="small" @click="showComments(chapter.id)" />
                <div v-if="writable" class="chapter-tools">
                  <Button v-tooltip.top="$t('Commenter le chapitre')" icon="pi pi-comment" text rounded size="small" severity="secondary" :aria-label="$t('Commenter le chapitre')" @click="showComments(chapter.id)" />
                  <Button v-tooltip.top="$t('Monter le chapitre')" icon="pi pi-arrow-up" text rounded size="small" severity="secondary" :aria-label="$t('Monter le chapitre')" :disabled="chapterIndex === 0" @click="moveChapter(chapter, -1)" />
                  <Button v-tooltip.top="$t('Descendre le chapitre')" icon="pi pi-arrow-down" text rounded size="small" severity="secondary" :aria-label="$t('Descendre le chapitre')" :disabled="chapterIndex === doc.chapters.length - 1" @click="moveChapter(chapter, 1)" />
                  <Button v-tooltip.top="$t('Supprimer le chapitre')" icon="pi pi-trash" text rounded size="small" severity="danger" :aria-label="$t('Supprimer le chapitre')" @click="removeChapter(chapter)" />
                </div>
              </header>
              <TestTextField
                v-if="chapter.intro.trim() || writable"
                :model-value="chapter.intro"
                :editable="writable && !locks.has(chapter.id)"
                :people="people"
                :placeholder="$t('Introduction du chapitre (facultatif)…')"
                class="chapter-intro"
                @commit="(intro) => send([{ op: 'chapter.update', id: chapter.id, patch: { intro } }])"
                @focus="focusOn(chapter.id)"
                @blur="blurOff"
              />

              <div class="steps">
                <template v-for="(step, stepIndex) in shownSteps(chapter)" :key="step.id">
                  <TestItemCard
                    v-if="step.type === 'item'"
                    :item="step"
                    :number="numbers.get(step.id) ?? ''"
                    :space-id="spaceId"
                    :editable="writable"
                    :edit-mode="editMode"
                    :people="people"
                    :locked-by="locks.get(step.id) ?? []"
                    :comment-count="commentCounts.get(step.id) ?? 0"
                    :highlighted="highlighted === step.id"
                    :first="isEdge(chapter, step, -1)"
                    :last="isEdge(chapter, step, 1)"
                    @update="(patch) => updateStep(step.id, patch)"
                    @remove="removeStep(step)"
                    @duplicate="duplicateStep(chapter, step)"
                    @move="(delta) => moveStep(chapter, step, delta)"
                    @insert-note="(kind) => insertNote(chapter, step, kind)"
                    @comments="showComments(step.id)"
                    @focus="focusOn(step.id)"
                    @blur="blurOff"
                  />
                  <div v-else class="step-note">
                    <TestNoteCard
                      :note="step"
                      :editable="writable"
                      :locked="locks.has(step.id)"
                      :people="people"
                      @update="(patch) => updateStep(step.id, patch)"
                      @remove="removeStep(step)"
                      @focus="focusOn(step.id)"
                      @blur="blurOff"
                    />
                    <div v-if="writable" class="note-moves">
                      <Button v-tooltip.left="$t('Monter')" icon="pi pi-arrow-up" text rounded size="small" severity="secondary" :aria-label="$t('Monter')" :disabled="isEdge(chapter, step, -1)" @click="moveStep(chapter, step, -1)" />
                      <Button v-tooltip.left="$t('Descendre')" icon="pi pi-arrow-down" text rounded size="small" severity="secondary" :aria-label="$t('Descendre')" :disabled="isEdge(chapter, step, 1)" @click="moveStep(chapter, step, 1)" />
                    </div>
                  </div>
                  <div v-if="writable && stepIndex < shownSteps(chapter).length - 1" class="insert">
                    <button type="button" class="insert-button" @click="addStep(chapter, chapter.steps.indexOf(step) + 1, newItem())"><i class="pi pi-plus"></i> {{ $t('Item') }}</button>
                    <button type="button" class="insert-button" @click="addStep(chapter, chapter.steps.indexOf(step) + 1, newNote('info'))"><i class="pi pi-info-circle"></i> {{ $t('Encart') }}</button>
                  </div>
                </template>
                <p v-if="!chapter.steps.length && !writable" class="muted small">{{ $t('Chapitre vide.') }}</p>
              </div>
              <div v-if="writable" class="chapter-foot">
                <Button :label="$t('Ajouter un item')" icon="pi pi-plus" text size="small" :data-test="`chapter-add-item-${chapterIndex}`" @click="addStep(chapter, chapter.steps.length, newItem())" />
                <Button :label="$t('Ajouter un encart')" icon="pi pi-info-circle" text size="small" severity="secondary" @click="addStep(chapter, chapter.steps.length, newNote('info'))" />
                <Button :label="$t('Note de rédaction')" icon="pi pi-pen-to-square" text size="small" severity="secondary" @click="addStep(chapter, chapter.steps.length, newNote('editor'))" />
              </div>
            </section>

            <div v-if="writable && doc.chapters.length" class="add-chapter">
              <Button :label="$t('Ajouter un chapitre')" icon="pi pi-plus" outlined data-test="procedure-add-chapter" @click="addChapter()" />
              <Button v-if="templates.length" :label="$t('Insérer un modèle')" icon="pi pi-clone" severity="secondary" text aria-haspopup="true" @click="templateMenu?.toggle($event)" />
            </div>
            <Menu ref="templateMenu" :model="templateItems" popup />
          </div>
        </div>
      </template>
    </div>
    <TestCommentsPanel
      v-if="commentsOpen && doc"
      v-model:target="commentTarget"
      :node-id="nodeId"
      :comments="comments"
      :labels="targetLabels"
      :people="users"
      :me-id="auth.user?.id ?? null"
      :is-owner="store.isOwner"
      @close="commentsOpen = false"
      @reveal="reveal"
    />
    <TestLinksPanel v-if="linksOpen && doc" :links="links" @close="linksOpen = false" />
  </div>
</template>

<style scoped>
.procedure-shell {
  display: flex;
  flex: 1;
  min-height: 0;
}
.procedure-main {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 1.25rem 1.5rem 4rem;
  /* La mise en page suit la place laissée par les panneaux (commentaires, liens), pas la fenêtre. */
  container-type: inline-size;
}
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
.hero {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  max-width: 78rem;
  margin: 0 auto 1rem;
}
.hero-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
  min-height: 2rem;
}
.grow {
  flex: 1;
}
.folder {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.template-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.05rem 0.5rem;
  border-radius: 999px;
  background: color-mix(in srgb, #a855f7 16%, transparent);
  color: #a855f7;
  font-size: 0.78rem;
  font-weight: 700;
}
.saving {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.modes :deep(.p-togglebutton) {
  gap: 0.35rem;
}
.title {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 800;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}
.title.editable {
  border-radius: 8px;
  cursor: text;
}
.title.editable:hover {
  background: var(--fb-panel-alt);
}
.rename-input {
  font-size: 1.4rem;
  font-weight: 700;
}
.facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
}
.fact-select {
  min-width: 9rem;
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
}
.priority {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.85rem;
}
.dot {
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 999px;
}
.count {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
}
.layout {
  display: grid;
  grid-template-columns: 15rem minmax(0, 1fr);
  gap: 1.5rem;
  max-width: 78rem;
  margin: 0 auto;
}
.layout.no-outline {
  grid-template-columns: minmax(0, 1fr);
}
@container (max-width: 860px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .outline {
    display: none;
  }
}
.outline {
  position: sticky;
  top: 0;
  align-self: start;
  max-height: calc(100vh - 8rem);
  overflow-y: auto;
  padding: 0.6rem 0.4rem;
  border: 1px solid var(--fb-border);
  border-radius: 12px;
  background: var(--fb-panel);
  font-size: 0.85rem;
}
.outline-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0.35rem 0.35rem;
}
.outline-list,
.outline-items {
  margin: 0;
  padding: 0;
  list-style: none;
}
.outline-items {
  margin: 0.1rem 0 0.45rem 0.6rem;
}
.outline-chapter,
.outline-item {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.22rem 0.4rem;
  border-radius: 6px;
  color: inherit;
  text-decoration: none;
}
.outline-chapter {
  font-weight: 700;
}
.outline-item {
  color: var(--fb-muted);
}
.outline-chapter:hover,
.outline-item:hover,
.outline-item.current {
  background: var(--fb-panel-alt);
  color: var(--fb-text);
}
.outline-item.locked {
  box-shadow: inset 3px 0 0 var(--fb-module-tests);
}
.outline-number {
  flex: none;
  min-width: 1.6rem;
  color: var(--fb-module-tests);
  font-size: 0.75rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.content {
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
  min-width: 0;
}
.outline-toggle {
  align-self: flex-start;
}
.intro {
  padding: 1rem 1.15rem;
}
.intro.locked {
  border-style: dashed;
}
.intro-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
  gap: 1rem 1.5rem;
}
.intro-block {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
}
.block-title {
  display: flex;
  font-family: inherit;
  align-items: center;
  gap: 0.4rem;
  margin: 0;
  color: var(--fb-muted);
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.block-title .pi {
  color: var(--fb-module-tests);
}
.none {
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
.empty p {
  max-width: 34rem;
}
.empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: center;
}
.chapter {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  scroll-margin-top: 1rem;
}
.chapter-head {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding-bottom: 0.4rem;
  border-bottom: 2px solid color-mix(in srgb, var(--fb-module-tests) 30%, var(--fb-border));
}
.chapter-number {
  display: inline-grid;
  flex: none;
  place-items: center;
  width: 2.1rem;
  height: 2.1rem;
  border-radius: 10px;
  background: var(--fb-module-tests);
  color: #fff;
  font-weight: 800;
}
.chapter-title {
  flex: 1;
  min-width: 0;
  font-size: 1.2rem;
  font-weight: 750;
}
.chapter-title-field :deep(.view p) {
  margin: 0;
}
.chapter-tools {
  display: flex;
  gap: 0.05rem;
  opacity: 0;
  transition: opacity 0.15s;
}
.chapter-head:hover .chapter-tools,
.chapter-head:focus-within .chapter-tools {
  opacity: 1;
}
@media (hover: none) {
  .chapter-tools {
    opacity: 1;
  }
}
.chapter-intro {
  color: var(--fb-text);
}
.steps {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.step-note {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.4rem;
  margin-left: 3.6rem;
}
.note-moves {
  display: flex;
  flex-direction: column;
  opacity: 0;
}
.step-note:hover .note-moves {
  opacity: 1;
}
.insert {
  display: flex;
  justify-content: center;
  gap: 0.4rem;
  height: 0.6rem;
  margin: -0.3rem 0;
  opacity: 0;
  transition: opacity 0.15s;
}
.insert:hover {
  opacity: 1;
}
.insert-button {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  height: 1.4rem;
  margin-top: -0.4rem;
  padding: 0 0.6rem;
  border: 1px solid var(--fb-border);
  border-radius: 999px;
  background: var(--fb-panel);
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.insert-button:hover {
  border-color: var(--fb-module-tests);
  color: var(--fb-module-tests);
}
.chapter-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin-left: 3.2rem;
}
.add-chapter {
  display: flex;
  gap: 0.5rem;
  padding: 0.5rem 0 1rem;
}
</style>
