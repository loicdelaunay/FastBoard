<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import Button from 'primevue/button';
import type { BoardLinksDTO } from '@shared/boards';
import { useDocLinks } from '@/composables/useDocLinks';
import { t } from '@/i18n';
import { linkedBoardRoute, linkedLinesHint, linkedNoteRoute } from '@/utils/citations';
import { ticketRoute, vOpenRoute } from '@/utils/openRoute';
import TestLinkEntries from './TestLinkEntries.vue';

/** Liens d'une procédure : ce qui la cite (notes, tickets, tableaux, procédures) et ce qu'elle cite (mentions, exigences). */
const props = defineProps<{ links: BoardLinksDTO | null }>();
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const { openTicket } = useDocLinks(
  () => [],
  () => undefined,
);

const NONE: BoardLinksDTO['backlinks'] = { notes: [], tickets: [], boards: [], tests: [] };
const groups = computed(() => [
  { key: 'back', label: t('Rétroliens'), ...(props.links?.backlinks ?? NONE), empty: t('Rien ne cite cette procédure.') },
  { key: 'out', label: t('Liens de la procédure'), ...(props.links?.outgoing ?? NONE), empty: t('Cette procédure ne cite rien.') },
]);
const count = (group: BoardLinksDTO['backlinks']): number => group.notes.length + group.tickets.length + group.boards.length + (group.tests?.length ?? 0);
</script>

<template>
  <aside class="panel" :aria-label="$t('Liens')">
    <header class="head">
      <i class="pi pi-link"></i>
      <strong>{{ $t('Liens') }}</strong>
      <span class="grow"></span>
      <Button v-tooltip.left="$t('Fermer')" icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="$t('Fermer')" @click="emit('close')" />
    </header>
    <div class="body">
      <p v-if="!links" class="muted small"><i class="pi pi-spin pi-spinner"></i> {{ $t('Chargement…') }}</p>
      <section v-for="group in groups" v-else :key="group.key" class="group">
        <h4>{{ group.label }} <span class="muted">{{ count(group) }}</span></h4>
        <p v-if="!count(group)" class="muted small">{{ group.empty }}</p>
        <button v-for="note in group.notes" :key="`n${note.id}`" type="button" v-open-route="linkedNoteRoute(note)" class="entry" :title="note.path" @click="router.push(linkedNoteRoute(note))">
          <i class="pi pi-file"></i>
          <span class="names"><strong class="truncate">{{ note.title }}</strong><small class="muted truncate">{{ note.spaceName }} · {{ note.path }}</small></span>
          <small v-if="note.lines?.length" class="where muted">{{ linkedLinesHint(note.lines) }}</small>
        </button>
        <button v-for="ticket in group.tickets" :key="`t${ticket.id}`" type="button" v-open-route="ticketRoute(ticket)" class="entry" @click="openTicket(ticket.id)">
          <i class="pi pi-ticket"></i>
          <span class="names"><strong class="truncate">{{ ticket.key }}</strong><small class="muted truncate">{{ ticket.title }}</small></span>
        </button>
        <button v-for="board in group.boards" :key="`b${board.id}`" type="button" v-open-route="linkedBoardRoute(board)" class="entry" @click="router.push(linkedBoardRoute(board))">
          <i class="pi pi-objects-column"></i>
          <span class="names"><strong class="truncate">{{ board.title }}</strong><small class="muted truncate">{{ board.spaceName }} · {{ board.path }}</small></span>
        </button>
        <TestLinkEntries :tests="group.tests ?? []" />
      </section>
    </div>
  </aside>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  width: 22rem;
  max-width: 100%;
  min-height: 0;
  border-left: 1px solid var(--fb-border);
  background: var(--fb-panel);
}
.head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--fb-border);
}
.grow {
  flex: 1;
}
.body {
  flex: 1;
  min-height: 0;
  padding: 0.5rem 0.6rem;
  overflow-y: auto;
}
.group {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  margin-bottom: 1rem;
}
.group h4 {
  margin: 0.25rem 0.3rem 0.35rem;
  font-family: inherit;
  font-size: 0.82rem;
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
}
</style>
