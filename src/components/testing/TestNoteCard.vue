<script setup lang="ts">
import Button from 'primevue/button';
import Select from 'primevue/select';
import { computed } from 'vue';
import { TEST_NOTE_KINDS, TEST_NOTE_META, type TestNote, type TestNoteKind } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import { t } from '@/i18n';
import TestTextField from './TestTextField.vue';

/** Encart d'une procédure : info, astuce, attention, ou note de rédaction (visible seulement en édition). */
const props = withDefaults(defineProps<{ note: TestNote; editable?: boolean; people?: readonly UserSummaryDTO[]; locked?: boolean }>(), { editable: false, people: () => [], locked: false });
const emit = defineEmits<{ update: [patch: { kind?: TestNoteKind; text?: string }]; remove: []; focus: []; blur: [] }>();

const meta = computed(() => TEST_NOTE_META[props.note.kind]);
const kinds = computed(() => TEST_NOTE_KINDS.map((kind) => ({ value: kind, label: t(TEST_NOTE_META[kind].label), icon: TEST_NOTE_META[kind].icon })));
</script>

<template>
  <aside class="note" :class="[note.kind, { locked }]" :style="{ '--note': meta.color }" :data-test="`note-${note.kind}`">
    <header class="top">
      <i :class="meta.icon" class="icon" aria-hidden="true"></i>
      <strong class="kind">{{ $t(meta.label) }}</strong>
      <span v-if="note.kind === 'editor'" class="muted small private"><i class="pi pi-eye-slash"></i> {{ $t('visible seulement en édition') }}</span>
      <span class="grow"></span>
      <template v-if="editable && !locked">
        <Select
          :model-value="note.kind"
          :options="kinds"
          option-label="label"
          option-value="value"
          size="small"
          class="kind-select"
          :aria-label="$t('Type d’encart')"
          @update:model-value="(kind: TestNoteKind) => emit('update', { kind })"
        >
          <template #option="{ option }"><i :class="option.icon" class="option-icon"></i> {{ option.label }}</template>
        </Select>
        <Button v-tooltip.top="$t('Retirer l’encart')" icon="pi pi-times" text rounded size="small" severity="secondary" :aria-label="$t('Retirer l’encart')" @click="emit('remove')" />
      </template>
    </header>
    <TestTextField :model-value="note.text" :editable="editable && !locked" :people="people" :placeholder="$t('Texte de l’encart…')" small @commit="(text) => emit('update', { text })" @focus="emit('focus')" @blur="emit('blur')" />
  </aside>
</template>

<style scoped>
.note {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.55rem 0.75rem 0.6rem;
  border: 1px solid color-mix(in srgb, var(--note) 35%, transparent);
  border-left: 4px solid var(--note);
  border-radius: 8px;
  background: color-mix(in srgb, var(--note) 9%, var(--fb-panel));
}
.note.editor {
  border-style: dashed;
  border-left-style: solid;
}
.top {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-height: 1.6rem;
}
.icon {
  color: var(--note);
}
.kind {
  color: var(--note);
  font-size: 0.82rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.private {
  font-size: 0.75rem;
}
.grow {
  flex: 1;
}
.kind-select {
  min-width: 9rem;
}
.option-icon {
  margin-right: 0.35rem;
}
</style>
