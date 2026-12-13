<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import Popover from 'primevue/popover';
import type { BoardLinksDTO, BoardSearchHitDTO } from '@shared/boards';
import type { DocLinkNoteDTO } from '@shared/docs';
import { api } from '@/api';
import { useDocLinks } from '@/composables/useDocLinks';
import { linkedBoardRoute, linkedLinesHint, linkedNoteRoute } from '@/utils/citations';
import { ticketRoute, vOpenRoute } from '@/utils/openRoute';
import { useProjectStore } from '@/stores/project';
import TestLinkEntries from '@/components/testing/TestLinkEntries.vue';
import { TEST_RUN_META } from '@shared/testing';

/**
 * Liens d'un ticket, en bas à droite de sa fenêtre comme dans la documentation : ses rétroliens (notes et tickets qui
 * le mentionnent, tableaux blancs qui le montrent) et ses liens (ce que mentionnent sa description et ses
 * commentaires). Un clic ouvre la liste ; un clic sur une entrée ouvre l'élément.
 */
const props = defineProps<{ ticketId: number; stamp: string }>();
const router = useRouter();
const project = useProjectStore();
const { openTicket } = useDocLinks(
  () => [],
  () => undefined,
);

const links = ref<BoardLinksDTO | null>(null);
const loading = ref(false);
const popover = ref<InstanceType<typeof Popover> | null>(null);
const shown = ref<'back' | 'out'>('back');

const NONE: BoardLinksDTO['backlinks'] = { notes: [], tickets: [], boards: [] };
const count = (group: BoardLinksDTO['backlinks'] | undefined): number => (group ? group.notes.length + group.tickets.length + group.boards.length + (group.tests?.length ?? 0) : 0);
/** Procédures qui vérifient ce ticket (exigence couverte), et le pire de leurs derniers passages. */
const covering = computed(() => (links.value?.backlinks.tests ?? []).filter((test) => test.covers));
const RUN_ORDER = ['failed', 'blocked', 'running', 'todo', 'passed'] as const;
const worst = computed(() => RUN_ORDER.find((status) => covering.value.some((test) => test.lastRun?.status === status)) ?? null);
const backCount = computed(() => count(links.value?.backlinks));
const outCount = computed(() => count(links.value?.outgoing));
const group = computed(() => (shown.value === 'back' ? (links.value?.backlinks ?? NONE) : (links.value?.outgoing ?? NONE)));

let run = 0;
async function load(): Promise<void> {
  const current = ++run;
  loading.value = true;
  try {
    const result = await api.ticketLinks(props.ticketId);
    if (current === run) links.value = result;
  } catch {
    // Hors ligne ou ticket fermé : les compteurs gardent leur dernière valeur.
  } finally {
    if (current === run) loading.value = false;
  }
}
// Le ticket change, ou sa description, ou ses commentaires : les liens aussi.
const comments = computed(() => (project.comments[props.ticketId] ?? []).map((comment) => `${comment.id}:${comment.updatedAt ?? ''}:${comment.deleted}`).join(','));
watch(
  () => [props.ticketId, props.stamp, comments.value],
  ([id], previous) => {
    if (!previous || previous[0] !== id) links.value = null;
    void load();
  },
  { immediate: true },
);

function toggle(event: MouseEvent, which: 'back' | 'out'): void {
  shown.value = which;
  popover.value?.toggle(event);
}

/** Un rétrolien s'ouvre là où il cite le ticket : les lignes de la note, les Fast Elements du tableau. */
function openBoard(board: BoardSearchHitDTO): void {
  popover.value?.hide();
  void router.push(linkedBoardRoute(board));
}
function pickTicket(id: number): void {
  popover.value?.hide();
  openTicket(id);
}
function pickNote(note: DocLinkNoteDTO): void {
  popover.value?.hide();
  void router.push(linkedNoteRoute(note));
}
</script>

<template>
  <div class="links-bar" role="toolbar" :aria-label="$t('Liens du ticket')">
    <i v-if="loading && !links" class="pi pi-spin pi-spinner muted small"></i>
    <button v-if="covering.length" v-tooltip.top="$t('Procédures de test qui vérifient ce ticket')" type="button" class="status-item tests" data-test="ticket-tests" @click="toggle($event, 'back')">
      <i :class="worst ? TEST_RUN_META[worst].icon : 'pi pi-verified'" :style="{ color: worst ? TEST_RUN_META[worst].color : 'var(--fb-module-tests)' }"></i> {{ $t('{n} test|{n} tests', { n: covering.length }) }}
    </button>
    <button v-tooltip.top="$t('Notes, tickets et tableaux qui citent ce ticket')" type="button" class="status-item" data-test="ticket-backlinks" @click="toggle($event, 'back')">
      <i class="pi pi-reply"></i> {{ $t('{n} rétrolien|{n} rétroliens', { n: backCount }) }}
    </button>
    <button v-tooltip.top="$t('Ce que cite ce ticket')" type="button" class="status-item" data-test="ticket-links" @click="toggle($event, 'out')">
      <i class="pi pi-link"></i> {{ $t('{n} lien|{n} liens', { n: outCount }) }}
    </button>
    <Popover ref="popover">
      <div class="links-list" data-test="ticket-links-list">
        <div class="tabs">
          <button type="button" :class="{ active: shown === 'back' }" @click="shown = 'back'">{{ $t('Rétroliens') }} <span class="muted">{{ backCount }}</span></button>
          <button type="button" :class="{ active: shown === 'out' }" @click="shown = 'out'">{{ $t('Liens') }} <span class="muted">{{ outCount }}</span></button>
        </div>
        <p v-if="!count(group)" class="muted small empty">{{ shown === 'back' ? $t('Rien ne cite ce ticket.') : $t('Ce ticket ne mentionne aucune note, aucun ticket ni aucun tableau.') }}</p>
        <button v-for="note in group.notes" :key="`n${note.id}`" type="button" v-open-route="linkedNoteRoute(note)" class="entry" :title="note.path" :data-note="note.id" @click="pickNote(note)">
          <i class="pi pi-file"></i>
          <span class="names"><strong class="truncate">{{ note.title }}</strong><small class="muted truncate">{{ note.spaceName }} · {{ note.path }}</small></span>
          <small v-if="note.lines?.length" class="where muted">{{ linkedLinesHint(note.lines) }}</small>
        </button>
        <button v-for="entry in group.tickets" :key="`t${entry.id}`" type="button" v-open-route="ticketRoute(entry)" class="entry" :data-ticket="entry.id" @click="pickTicket(entry.id)">
          <i class="pi pi-ticket"></i>
          <span class="names"><strong class="truncate">{{ entry.key }}</strong><small class="muted truncate">{{ entry.title }}</small></span>
        </button>
        <button v-for="board in group.boards" :key="`b${board.id}`" type="button" v-open-route="linkedBoardRoute(board)" class="entry" :data-board="board.id" @click="openBoard(board)">
          <i class="pi pi-objects-column"></i>
          <span class="names"><strong class="truncate">{{ board.title }}</strong><small class="muted truncate">{{ board.spaceName }} · {{ board.path }}</small></span>
        </button>
        <TestLinkEntries :tests="group.tests ?? []" @picked="popover?.hide()" />
      </div>
    </Popover>
  </div>
</template>

<style scoped>
.links-bar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.25rem;
  width: 100%;
}
.status-item {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.5rem;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.status-item:hover {
  background: color-mix(in srgb, var(--fb-text) 7%, transparent);
  color: var(--fb-text);
}
.links-list {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  width: min(22rem, 80vw);
  max-height: 50vh;
  overflow-y: auto;
}
.tabs {
  display: flex;
  gap: 0.25rem;
  margin-bottom: 0.3rem;
  border-bottom: 1px solid var(--fb-border);
}
.tabs button {
  padding: 0.3rem 0.6rem;
  border: 0;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}
.tabs button.active {
  border-bottom-color: var(--fb-accent);
  color: var(--fb-text);
  font-weight: 600;
}
.empty {
  margin: 0.4rem 0.2rem;
}
.entry {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
  padding: 0.4rem 0.5rem;
  border: 0;
  border-radius: 7px;
  background: none;
  color: var(--fb-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.entry:hover {
  background: color-mix(in srgb, var(--fb-text) 6%, transparent);
}
.entry > .pi {
  color: var(--fb-muted);
}
.names {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.where {
  flex: none;
  margin-left: auto;
  font-size: 0.72rem;
  white-space: nowrap;
}
</style>
