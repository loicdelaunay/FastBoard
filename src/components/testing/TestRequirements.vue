<script setup lang="ts">
import { ref, watch } from 'vue';
import AutoComplete from 'primevue/autocomplete';
import Button from 'primevue/button';
import { TEST_LIMITS } from '@shared/testing';
import type { SearchTicketHit, TicketPreviewDTO } from '@shared/types';
import { api } from '@/api';

/**
 * Exigences couvertes : les tickets que la procédure vérifie. Chacun se montre avec sa clé, son titre et son statut ; un
 * ticket qu'on ne peut pas voir reste compté sans être montré. En édition, on en ajoute par la recherche.
 */
/** `others` : exigences d'autres sortes (documents), montrées à côté : sans elles, « Aucune exigence liée ». */
const props = withDefaults(defineProps<{ ticketIds: readonly number[]; editable?: boolean; others?: number }>(), { editable: false, others: 0 });
const emit = defineEmits<{ update: [ids: number[]] }>();

const previews = ref(new Map<number, TicketPreviewDTO | null>());
const query = ref<string | SearchTicketHit>('');
const suggestions = ref<SearchTicketHit[]>([]);

watch(
  () => [...props.ticketIds],
  async (ids) => {
    for (const id of ids) {
      if (previews.value.has(id)) continue;
      previews.value.set(id, null);
      try {
        const { preview } = await api.ticketPreview(id);
        previews.value = new Map(previews.value).set(id, preview);
      } catch {
        // Ticket supprimé ou hors des droits : compté, pas montré.
      }
    }
  },
  { immediate: true },
);

async function search(event: { query: string }): Promise<void> {
  const text = event.query.trim();
  if (!text) {
    suggestions.value = [];
    return;
  }
  try {
    const result = await api.search(text, { type: ['tickets'], limit: 10 });
    suggestions.value = result.tickets.items.filter((hit) => !props.ticketIds.includes(hit.id));
  } catch {
    suggestions.value = [];
  }
}

function add(event: { value: SearchTicketHit }): void {
  query.value = '';
  if (props.ticketIds.includes(event.value.id) || props.ticketIds.length >= TEST_LIMITS.requirements) return;
  emit('update', [...props.ticketIds, event.value.id]);
}

function remove(id: number): void {
  emit(
    'update',
    props.ticketIds.filter((entry) => entry !== id),
  );
}

const hidden = (): number => props.ticketIds.filter((id) => !previews.value.get(id)).length;
</script>

<template>
  <div class="requirements">
    <ul v-if="ticketIds.length" class="chips">
      <template v-for="id in ticketIds" :key="id">
        <li v-if="previews.get(id)" class="chip">
          <router-link :to="{ name: 'project', params: { projectId: previews.get(id)!.projectId }, query: { ticket: String(id) } }" class="link" :title="previews.get(id)!.title">
            <span class="dot" :style="{ background: previews.get(id)!.statusColor }"></span>
            <strong>{{ previews.get(id)!.key }}</strong>
            <span class="truncate title">{{ previews.get(id)!.title }}</span>
            <span class="muted small status">{{ previews.get(id)!.statusLabel }}</span>
          </router-link>
          <Button v-if="editable" v-tooltip.top="$t('Retirer')" icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="$t('Retirer')" @click="remove(id)" />
        </li>
      </template>
      <li v-if="hidden()" class="muted small">{{ $t('{n} ticket non visible|{n} tickets non visibles', { n: hidden() }) }}</li>
    </ul>
    <p v-else-if="!editable && !others" class="muted small none">{{ $t('Aucune exigence liée.') }}</p>
    <AutoComplete
      v-if="editable"
      v-model="query"
      :suggestions="suggestions"
      option-label="key"
      :placeholder="$t('Lier un ticket (clé ou titre)…')"
      size="small"
      fluid
      :delay="200"
      :aria-label="$t('Lier un ticket')"
      @complete="search"
      @option-select="add"
    >
      <template #option="{ option }">
        <span class="option"><strong>{{ option.key }}</strong> {{ option.title }} <span class="muted small">· {{ option.projectName }}</span></span>
      </template>
    </AutoComplete>
  </div>
</template>

<style scoped>
.requirements {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.chips {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.chip {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.link {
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
  font-size: 0.88rem;
}
.link:hover {
  border-color: var(--fb-accent);
}
.dot {
  flex: none;
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 999px;
}
.title {
  flex: 1;
  min-width: 0;
}
.status {
  flex: none;
}
.none {
  margin: 0;
}
.option {
  font-size: 0.88rem;
}
</style>
