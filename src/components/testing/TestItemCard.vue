<script setup lang="ts">
import { computed, ref } from 'vue';
import Button from 'primevue/button';
import Menu from 'primevue/menu';
import type { MenuItem } from 'primevue/menuitem';
import { newNote, TEST_LIMITS, TEST_NOTE_KINDS, TEST_NOTE_META, type TestItem, type TestMedia, type TestNote, type TestNoteKind, type TestStepPatch } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import UserAvatarGroup from '@/components/common/UserAvatarGroup.vue';
import { t } from '@/i18n';
import TestMediaStrip from './TestMediaStrip.vue';
import TestNoteCard from './TestNoteCard.vue';
import TestTextField from './TestTextField.vue';

/**
 * Un item de procédure : ce qu'il faut faire, ce qu'on doit constater, les images annotées qui montrent où et comment,
 * et ses encarts. En édition, une barre d'outils apparaît au survol ; quelqu'un d'autre qui modifie l'item le verrouille.
 */
const props = withDefaults(
  defineProps<{
    item: TestItem;
    number: string;
    spaceId: number;
    editable?: boolean;
    /** Mode édition (les notes de rédaction se montrent). */
    editMode?: boolean;
    people?: readonly UserSummaryDTO[];
    /** Autres personnes en train de modifier cet item. */
    lockedBy?: readonly number[];
    commentCount?: number;
    highlighted?: boolean;
    first?: boolean;
    last?: boolean;
  }>(),
  { editable: false, editMode: false, people: () => [], lockedBy: () => [], commentCount: 0, highlighted: false, first: false, last: false },
);
const emit = defineEmits<{ update: [patch: TestStepPatch]; remove: []; duplicate: []; move: [delta: number]; insertNote: [kind: TestNoteKind]; comments: []; focus: []; blur: [] }>();

const strip = ref<InstanceType<typeof TestMediaStrip> | null>(null);
const expectedStrip = ref<InstanceType<typeof TestMediaStrip> | null>(null);
/** Colonne visée par un dépôt de fichiers (action ou résultat attendu). */
const dropping = ref<'action' | 'expected' | null>(null);
/** Dernière colonne où l'on a écrit : ce qu'on colle y va. */
const lastSide = ref<'action' | 'expected'>('action');
const noteMenu = ref<InstanceType<typeof Menu> | null>(null);

const locked = computed(() => props.lockedBy.length > 0);
const canWrite = computed(() => props.editable && !locked.value);
const lockers = computed(() => props.lockedBy.map((id) => props.people.find((user) => user.id === id) ?? { id, name: '?', avatarVersion: 0 }));
const shownNotes = computed(() => props.item.notes.filter((note) => props.editMode || note.kind !== 'editor'));

const noteItems = computed<MenuItem[]>(() => [
  { label: t('Dans l’item'), disabled: true, class: 'menu-heading' },
  ...TEST_NOTE_KINDS.map((kind) => ({ label: t(TEST_NOTE_META[kind].label), icon: TEST_NOTE_META[kind].icon, command: () => addNote(kind) })),
  { separator: true },
  { label: t('Entre les items'), disabled: true, class: 'menu-heading' },
  ...TEST_NOTE_KINDS.map((kind) => ({ label: t(TEST_NOTE_META[kind].label), icon: TEST_NOTE_META[kind].icon, command: () => emit('insertNote', kind) })),
]);

function updateMedia(media: TestMedia[]): void {
  emit('update', { media });
}

function updateExpectedMedia(expectedMedia: TestMedia[]): void {
  emit('update', { expectedMedia });
}

/** Colonne d'un évènement (sous la souris ou dans le champ), sinon la dernière utilisée. */
function sideOf(event: Event): 'action' | 'expected' {
  const side = (event.target as HTMLElement | null)?.closest?.('[data-side]')?.getAttribute('data-side');
  return side === 'expected' || side === 'action' ? side : lastSide.value;
}

const stripOf = (side: 'action' | 'expected') => (side === 'expected' ? expectedStrip.value : strip.value);

function addNote(kind: TestNoteKind): void {
  if (props.item.notes.length >= TEST_LIMITS.media) return;
  emit('update', { notes: [...props.item.notes, newNote(kind)] });
}

function updateNote(note: TestNote, patch: { kind?: TestNoteKind; text?: string }): void {
  emit('update', { notes: props.item.notes.map((entry) => (entry.id === note.id ? { ...entry, ...patch } : entry)) });
}

function removeNote(note: TestNote): void {
  emit('update', { notes: props.item.notes.filter((entry) => entry.id !== note.id) });
}

function filesOf(event: ClipboardEvent | DragEvent): File[] {
  const list = 'clipboardData' in event ? event.clipboardData?.files : event.dataTransfer?.files;
  return Array.from(list ?? []).filter((file) => file.type.startsWith('image/') || file.type.startsWith('video/'));
}

function onPaste(event: ClipboardEvent): void {
  if (!canWrite.value) return;
  const files = filesOf(event);
  if (!files.length) return;
  event.preventDefault();
  void stripOf(sideOf(event))?.addFiles(files);
}

function onDragOver(event: DragEvent): void {
  if (!canWrite.value || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dropping.value = sideOf(event);
}

function onDrop(event: DragEvent): void {
  const side = dropping.value ?? sideOf(event);
  dropping.value = null;
  if (!canWrite.value) return;
  const files = filesOf(event);
  if (!files.length) return;
  event.preventDefault();
  void stripOf(side)?.addFiles(files);
}

function focusSide(side: 'action' | 'expected'): void {
  lastSide.value = side;
  emit('focus');
}
</script>

<template>
  <article
    :id="`item-${item.id}`"
    class="item"
    :class="{ editable: canWrite, locked, highlighted, dropping: dropping !== null }"
    :data-test="`item-${item.id}`"
    @paste="onPaste"
    @dragover="onDragOver"
    @dragleave="dropping = null"
    @drop="onDrop"
  >
    <div class="rail">
      <span class="number">{{ number }}</span>
      <button v-if="commentCount" v-tooltip.right="$t('{n} commentaire|{n} commentaires', { n: commentCount })" type="button" class="comment-badge" :aria-label="$t('{n} commentaire|{n} commentaires', { n: commentCount })" @click="emit('comments')">
        <i class="pi pi-comment"></i> {{ commentCount }}
      </button>
    </div>
    <div class="body">
      <div v-if="locked" class="lock">
        <UserAvatarGroup :users="lockers" size="small" />
        <span>{{ lockers.length === 1 ? $t('{name} modifie cet item', { name: lockers[0]!.name }) : $t('{n} personnes modifient cet item', { n: lockers.length }) }}</span>
      </div>
      <div class="columns">
        <section class="col" data-side="action" :class="{ target: dropping === 'action' }">
          <h4 class="label action"><i class="pi pi-arrow-circle-right"></i> {{ $t('Action') }}</h4>
          <TestTextField :model-value="item.action" :editable="canWrite" :people="people" :placeholder="$t('Ce qu’il faut faire…')" @commit="(action) => emit('update', { action })" @focus="focusSide('action')" @blur="emit('blur')" />
          <TestMediaStrip v-if="item.media.length || canWrite" ref="strip" :media="item.media" :space-id="spaceId" :editable="canWrite" compact data-test="action-media" @update="updateMedia" />
        </section>
        <section class="col" data-side="expected" :class="{ target: dropping === 'expected' }">
          <h4 class="label expected"><i class="pi pi-check-circle"></i> {{ $t('Résultat attendu') }}</h4>
          <TestTextField :model-value="item.expected" :editable="canWrite" :people="people" :placeholder="$t('Ce qu’on doit constater…')" @commit="(expected) => emit('update', { expected })" @focus="focusSide('expected')" @blur="emit('blur')" />
          <TestMediaStrip v-if="item.expectedMedia.length || canWrite" ref="expectedStrip" :media="item.expectedMedia" :space-id="spaceId" :editable="canWrite" compact data-test="expected-media" @update="updateExpectedMedia" />
        </section>
      </div>
      <TestNoteCard
        v-for="note in shownNotes"
        :key="note.id"
        :note="note"
        :editable="canWrite"
        :people="people"
        @update="(patch) => updateNote(note, patch)"
        @remove="removeNote(note)"
        @focus="emit('focus')"
        @blur="emit('blur')"
      />
    </div>
    <div class="tools">
      <Button v-tooltip.left="$t('Commenter')" icon="pi pi-comment" text rounded size="small" severity="secondary" :aria-label="$t('Commenter')" @click="emit('comments')" />
      <template v-if="canWrite">
        <Button v-tooltip.left="$t('Image ou GIF pour l’action')" icon="pi pi-image" text rounded size="small" severity="secondary" :aria-label="$t('Image ou GIF pour l’action')" @click="strip?.pick()" />
        <Button v-tooltip.left="$t('Image ou GIF pour le résultat attendu')" icon="pi pi-images" text rounded size="small" severity="secondary" :aria-label="$t('Image ou GIF pour le résultat attendu')" @click="expectedStrip?.pick()" />
        <Button v-tooltip.left="$t('Ajouter un encart')" icon="pi pi-info-circle" text rounded size="small" severity="secondary" :aria-label="$t('Ajouter un encart')" aria-haspopup="true" @click="noteMenu?.toggle($event)" />
        <Menu ref="noteMenu" :model="noteItems" popup />
        <Button v-tooltip.left="$t('Dupliquer l’item')" icon="pi pi-copy" text rounded size="small" severity="secondary" :aria-label="$t('Dupliquer l’item')" @click="emit('duplicate')" />
        <Button v-tooltip.left="$t('Monter')" icon="pi pi-arrow-up" text rounded size="small" severity="secondary" :aria-label="$t('Monter')" :disabled="first" @click="emit('move', -1)" />
        <Button v-tooltip.left="$t('Descendre')" icon="pi pi-arrow-down" text rounded size="small" severity="secondary" :aria-label="$t('Descendre')" :disabled="last" @click="emit('move', 1)" />
        <Button v-tooltip.left="$t('Supprimer l’item')" icon="pi pi-trash" text rounded size="small" severity="danger" :aria-label="$t('Supprimer l’item')" @click="emit('remove')" />
      </template>
    </div>
  </article>
</template>

<style scoped>
.item {
  position: relative;
  display: grid;
  container-type: inline-size;
  grid-template-columns: 3rem minmax(0, 1fr) auto;
  gap: 0.75rem;
  padding: 0.9rem 0.75rem 0.9rem 0.6rem;
  border: 1px solid var(--fb-border);
  border-radius: 12px;
  background: var(--fb-panel);
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}
.item:hover {
  border-color: color-mix(in srgb, var(--fb-module-tests) 45%, var(--fb-border));
}
.item.highlighted {
  border-color: var(--fb-module-tests);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--fb-module-tests) 22%, transparent);
}
.item.locked {
  border-style: dashed;
}
.item.dropping {
  border-color: var(--fb-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--fb-accent) 25%, transparent);
}
.rail {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.number {
  display: inline-grid;
  place-items: center;
  min-width: 2.4rem;
  height: 1.9rem;
  padding: 0 0.4rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fb-module-tests) 14%, transparent);
  color: var(--fb-module-tests);
  font-size: 0.85rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
}
.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}
/* Action et résultat attendu l'un sous l'autre quand la carte est étroite (petit écran, panneau ouvert). */
@container (max-width: 560px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
.col {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
  min-width: 0;
  margin: -0.3rem;
  padding: 0.3rem;
  border-radius: 8px;
  transition: background 0.15s;
}
.col.target {
  background: var(--fb-accent-soft);
}
.label {
  display: flex;
  font-family: inherit;
  align-items: center;
  gap: 0.35rem;
  margin: 0;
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
.lock {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--fb-muted);
  font-size: 0.82rem;
}
.tools {
  display: flex;
  flex-direction: column;
  gap: 0.05rem;
  opacity: 0;
  transition: opacity 0.15s;
}
.item:hover .tools,
.item:focus-within .tools {
  opacity: 1;
}
.comment-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  margin-top: 0.4rem;
  padding: 0.1rem 0.45rem;
  border: 0;
  border-radius: 999px;
  background: var(--fb-accent-soft);
  color: var(--fb-accent);
  font: inherit;
  font-size: 0.75rem;
  font-weight: 700;
  cursor: pointer;
}
@media (hover: none) {
  .tools {
    opacity: 1;
  }
}
</style>
