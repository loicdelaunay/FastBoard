<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import InputText from 'primevue/inputtext';
import type { BoardElement } from '@shared/boards';
import { findFields, findMatches, findPattern, replacementPatch } from '@shared/boardFind';

/**
 * Chercher et remplacer dans le tableau (Ctrl F, Ctrl H), comme dans la documentation : les textes des éléments, le
 * nombre de résultats, le précédent et le suivant (Entrée, Maj Entrée), la casse et le mot entier ; remplacer celui-ci
 * ou tous. Le tableau cadre le résultat choisi et entoure tous les autres.
 */
const props = defineProps<{ elements: readonly BoardElement[]; editable: boolean; withReplace: boolean }>();
const emit = defineEmits<{
  /** Éléments trouvés (pour les entourer) et celui du résultat choisi. */
  marks: [ids: string[], current: string | null];
  /** Cadrer cet élément. */
  focus: [id: string];
  /** Remplacements à écrire. */
  patch: [patches: Map<string, Record<string, unknown>>];
  close: [];
}>();

const query = ref('');
const replacement = ref('');
const caseSensitive = ref(false);
const wholeWord = ref(false);
const showReplace = ref(props.withReplace);
const position = ref(0);
const input = ref<{ $el: HTMLInputElement } | null>(null);

watch(
  () => props.withReplace,
  (value) => {
    if (value) showReplace.value = true;
  },
);

const options = computed(() => ({ caseSensitive: caseSensitive.value, wholeWord: wholeWord.value }));
const fields = computed(() => findFields(props.elements));
const matches = computed(() => findMatches(fields.value, query.value, options.value));
const current = computed(() => matches.value[Math.min(position.value, matches.value.length - 1)] ?? null);
const currentId = computed(() => (current.value ? fields.value[current.value.field]!.id : null));
const editableMatches = computed(() => matches.value.filter((match) => fields.value[match.field]!.editable));

watch([query, caseSensitive, wholeWord], () => {
  position.value = 0;
});
// Un remplacement fait disparaître le résultat choisi : on passe au suivant (le premier après le dernier).
watch(
  () => matches.value.length,
  (length) => {
    if (position.value >= length) position.value = 0;
  },
);
watch(
  [matches, currentId],
  () => {
    emit('marks', [...new Set(matches.value.map((match) => fields.value[match.field]!.id))], currentId.value);
  },
  { immediate: true },
);
watch(currentId, (id) => {
  if (id) emit('focus', id);
});

function step(delta: number): void {
  if (!matches.value.length) return;
  position.value = (position.value + delta + matches.value.length) % matches.value.length;
  if (currentId.value) emit('focus', currentId.value);
}

const byId = computed(() => new Map(props.elements.map((element) => [element.id, element])));

function replaceOne(): void {
  const match = current.value;
  const pattern = findPattern(query.value, options.value);
  if (!match || !pattern || !props.editable) return;
  const field = fields.value[match.field]!;
  const element = byId.value.get(field.id);
  if (!field.editable || !element) {
    step(1);
    return;
  }
  const patch = replacementPatch(element, field, pattern, replacement.value, match.nth);
  if (patch) emit('patch', new Map([[field.id, patch]]));
}

function replaceAll(): void {
  const pattern = findPattern(query.value, options.value);
  if (!pattern || !props.editable) return;
  const patches = new Map<string, Record<string, unknown>>();
  // Les champs d'un même élément (cellules d'un tableau) se remplacent les uns après les autres sur la même copie.
  const working = new Map(byId.value);
  for (const [index, field] of fields.value.entries()) {
    if (!field.editable || !matches.value.some((match) => match.field === index)) continue;
    const element = working.get(field.id);
    if (!element) continue;
    const fresh = field.key === 'cell' && element.type === 'table' ? { ...field, value: element.rows[field.row!]![field.col!]! } : field;
    const patch = replacementPatch(element, fresh, pattern, replacement.value, 'all');
    if (!patch) continue;
    patches.set(field.id, { ...(patches.get(field.id) ?? {}), ...patch });
    working.set(field.id, { ...element, ...patch } as BoardElement);
  }
  if (patches.size) emit('patch', patches);
}

function onKey(event: KeyboardEvent): void {
  // Ctrl F / Ctrl H dans la barre : on y reste (pas la recherche du navigateur).
  if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === 'f' || event.key.toLowerCase() === 'h')) {
    event.preventDefault();
    event.stopPropagation();
    focusQuery(event.key.toLowerCase() === 'h' && props.editable);
    return;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    emit('close');
  } else if (event.key === 'Enter' && (event.target as HTMLElement).dataset.role === 'query') {
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
  } else if (event.key === 'Enter' && (event.target as HTMLElement).dataset.role === 'replace') {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) replaceAll();
    else replaceOne();
  }
  // Les touches tapées ici ne vont pas au tableau (suppression, raccourcis).
  event.stopPropagation();
}

/** Remet le curseur dans la recherche (Ctrl F à nouveau), avec le texte sélectionné. */
function focusQuery(withReplace = false): void {
  if (withReplace) showReplace.value = true;
  void nextTick(() => {
    input.value?.$el.focus();
    input.value?.$el.select();
  });
}
defineExpose({ focusQuery });
focusQuery();
</script>

<template>
  <div class="find-bar board-ui" role="search" :aria-label="$t('Chercher dans le tableau')" data-test="board-find" @keydown="onKey" @pointerdown.stop @wheel.stop>
    <div class="row">
      <button v-if="editable" type="button" class="icon" :aria-label="showReplace ? $t('Masquer le remplacement') : $t('Remplacer')" :aria-expanded="showReplace" @click="showReplace = !showReplace">
        <i class="pi" :class="showReplace ? 'pi-chevron-down' : 'pi-chevron-right'"></i>
      </button>
      <InputText ref="input" v-model="query" size="small" data-role="query" :placeholder="$t('Rechercher')" :aria-label="$t('Rechercher')" class="field" />
      <button type="button" class="icon toggle" :class="{ on: caseSensitive }" :aria-pressed="caseSensitive" :title="$t('Respecter la casse')" @click="caseSensitive = !caseSensitive">Aa</button>
      <button type="button" class="icon toggle" :class="{ on: wholeWord }" :aria-pressed="wholeWord" :title="$t('Mot entier')" @click="wholeWord = !wholeWord"><u>ab</u></button>
      <span class="count" :class="{ none: query && !matches.length }" data-test="find-count">{{ query ? (matches.length ? $t('{n} sur {total}', { n: position + 1, total: matches.length }) : $t('Aucun résultat')) : '' }}</span>
      <button type="button" class="icon" :disabled="!matches.length" :aria-label="$t('Précédent')" @click="step(-1)"><i class="pi pi-arrow-up"></i></button>
      <button type="button" class="icon" :disabled="!matches.length" :aria-label="$t('Suivant')" @click="step(1)"><i class="pi pi-arrow-down"></i></button>
      <button type="button" class="icon" :aria-label="$t('Fermer')" @click="emit('close')"><i class="pi pi-times"></i></button>
    </div>
    <div v-if="showReplace && editable" class="row">
      <span class="spacer"></span>
      <InputText v-model="replacement" size="small" data-role="replace" :placeholder="$t('Remplacer par')" :aria-label="$t('Remplacer par')" class="field" data-test="find-replace" />
      <button type="button" class="text" :disabled="!editableMatches.length" data-test="replace-one" @click="replaceOne">{{ $t('Remplacer') }}</button>
      <button type="button" class="text" :disabled="!editableMatches.length" data-test="replace-all" @click="replaceAll">{{ $t('Tout remplacer') }}</button>
    </div>
  </div>
</template>

<style scoped>
.find-bar {
  position: absolute;
  top: 0.75rem;
  right: 0.75rem;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.4rem 0.45rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-panel);
  box-shadow: 0 10px 28px rgb(0 0 0 / 14%);
}
.row {
  display: flex;
  align-items: center;
  gap: 0.25rem;
}
.field {
  width: 15rem;
}
.spacer {
  width: 1.7rem;
  flex: none;
}
.icon,
.text {
  display: inline-grid;
  place-items: center;
  min-width: 1.7rem;
  height: 1.7rem;
  padding: 0 0.3rem;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.text {
  padding: 0 0.55rem;
  color: var(--fb-text);
}
.icon:hover:not(:disabled),
.text:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fb-text) 8%, transparent);
  color: var(--fb-text);
}
.icon:disabled,
.text:disabled {
  opacity: 0.4;
  cursor: default;
}
.toggle.on {
  background: color-mix(in srgb, var(--fb-accent) 16%, transparent);
  color: var(--fb-accent);
}
.count {
  min-width: 5.5rem;
  color: var(--fb-muted);
  font-size: 0.78rem;
  text-align: center;
  white-space: nowrap;
}
.count.none {
  color: var(--fb-danger, #dc2626);
}
@media (max-width: 640px) {
  .field {
    width: 9rem;
  }
}
</style>
