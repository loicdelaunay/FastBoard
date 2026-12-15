<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { UserSummaryDTO } from '@shared/types';
import MarkdownEditor from '@/components/common/MarkdownEditor.vue';
import MarkdownView from '@/components/common/MarkdownView.vue';
import { docResolver } from '@/utils/docRender';
import { decorateTestFiles, TEST_MENTION_EXTRA } from './testMentions';

/**
 * Texte d'une procédure (action, résultat attendu, introduction, note…) : rendu en Markdown, et modifiable d'un clic en
 * édition. Ce qui est tapé part tout seul après une courte pause, et à la sortie du champ.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string;
    editable?: boolean;
    placeholder?: string;
    /** Personnes proposées par `@`. */
    people?: readonly UserSummaryDTO[];
    /** Champ court (titre d'une note…) : moins haut. */
    small?: boolean;
    maxlength?: number;
  }>(),
  { editable: false, placeholder: '', people: () => [], small: false, maxlength: 20_000 },
);
const emit = defineEmits<{ commit: [value: string]; focus: []; blur: [] }>();

const editing = ref(false);
const draft = ref('');
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null);
let timer = 0;
let committed = '';

const resolver = computed(() => docResolver([...props.people]));
/** Pièces jointes de la procédure ouverte, proposées par `@`. */
const extra = inject(TEST_MENTION_EXTRA, computed(() => []));

function start(): void {
  if (!props.editable || editing.value) return;
  draft.value = props.modelValue;
  committed = props.modelValue;
  editing.value = true;
  emit('focus');
  void nextTick(() => editor.value?.focus());
}

function flush(): void {
  window.clearTimeout(timer);
  if (draft.value !== committed) {
    committed = draft.value;
    emit('commit', draft.value);
  }
}

watch(draft, () => {
  if (!editing.value) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(flush, 600);
});

function stop(): void {
  if (!editing.value) return;
  flush();
  editing.value = false;
  emit('blur');
}

// Plus modifiable (hors ligne, droits retirés) : ce qui est tapé part, puis le champ se referme.
watch(
  () => props.editable,
  (editable) => {
    if (!editable) stop();
  },
);
onBeforeUnmount(flush);

defineExpose({ start });
</script>

<template>
  <div class="text-field" :class="{ editable, editing, small, empty: !modelValue.trim() }">
    <MarkdownEditor
      v-if="editing"
      ref="editor"
      v-model="draft"
      :people="[...people]"
      :extra="extra"
      auto-resize
      :rows="small ? 1 : 2"
      fluid
      :maxlength="maxlength"
      :placeholder="placeholder"
      class="editor"
      @blur="stop"
      @escape="stop"
    />
    <div v-else-if="modelValue.trim()" class="view" :role="editable ? 'button' : undefined" :tabindex="editable ? 0 : undefined" @click="start" @keydown.enter.prevent="start">
      <MarkdownView :text="modelValue" :resolver="resolver" :finish="decorateTestFiles" />
    </div>
    <button v-else-if="editable" type="button" class="placeholder" @click="start">{{ placeholder }}</button>
  </div>
</template>

<style scoped>
.text-field {
  min-width: 0;
}
.view {
  min-width: 0;
  border-radius: 6px;
  overflow-wrap: anywhere;
}
.view :deep(> :first-child > :first-child) {
  margin-top: 0;
}
.view :deep(> :first-child > :last-child) {
  margin-bottom: 0;
}
.editable .view {
  margin: -0.25rem -0.4rem;
  padding: 0.25rem 0.4rem;
  cursor: text;
}
.editable .view:hover {
  background: var(--fb-panel-alt);
}
.placeholder {
  display: block;
  width: 100%;
  padding: 0.3rem 0.45rem;
  border: 1px dashed var(--fb-border);
  border-radius: 6px;
  background: transparent;
  color: var(--fb-muted);
  font: inherit;
  font-size: 0.9rem;
  text-align: left;
  cursor: text;
}
.placeholder:hover {
  border-color: var(--fb-accent);
  color: var(--fb-text);
}
.editor :deep(.area) {
  min-height: 3.2rem;
}
.small .editor :deep(.area) {
  min-height: 2.2rem;
}
</style>
