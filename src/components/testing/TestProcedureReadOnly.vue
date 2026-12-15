<script setup lang="ts">
import { computed } from 'vue';
import { itemNumbers, type TestProcedure } from '@shared/testing';
import type { UserSummaryDTO } from '@shared/types';
import MarkdownView from '@/components/common/MarkdownView.vue';
import { docResolver } from '@/utils/docRender';
import TestMediaStrip from './TestMediaStrip.vue';
import TestNoteCard from './TestNoteCard.vue';
import TestAttachmentList from './TestAttachmentList.vue';
import { decorateTestFiles as finish } from './testMentions';

/** Procédure en lecture seule (version de l'historique, procédure copiée dans une exécution) : sans notes de rédaction. */
const props = withDefaults(defineProps<{ procedure: TestProcedure; spaceId: number; users?: readonly UserSummaryDTO[] }>(), { users: () => [] });

const numbers = computed(() => itemNumbers(props.procedure));
const resolver = computed(() => docResolver([...props.users]));
</script>

<template>
  <div class="readonly">
    <section v-if="procedure.description.trim() || procedure.prerequisites.trim() || procedure.attachments.length" class="intro">
      <div v-if="procedure.description.trim()">
        <h4 class="label"><i class="pi pi-flag"></i> {{ $t('Objectif') }}</h4>
        <MarkdownView :text="procedure.description" :resolver="resolver" :finish="finish" />
      </div>
      <div v-if="procedure.prerequisites.trim()">
        <h4 class="label"><i class="pi pi-key"></i> {{ $t('Prérequis') }}</h4>
        <MarkdownView :text="procedure.prerequisites" :resolver="resolver" :finish="finish" />
      </div>
      <div v-if="procedure.attachments.length">
        <h4 class="label"><i class="pi pi-paperclip"></i> {{ $t('Pièces jointes') }}</h4>
        <TestAttachmentList :attachments="procedure.attachments" />
      </div>
    </section>
    <section v-for="(chapter, index) in procedure.chapters" :key="chapter.id" class="chapter">
      <h3 class="chapter-title"><span class="chapter-number">{{ index + 1 }}</span> {{ chapter.title || $t('Sans titre') }}</h3>
      <MarkdownView v-if="chapter.intro.trim()" :text="chapter.intro" :resolver="resolver" :finish="finish" />
      <template v-for="step in chapter.steps" :key="step.id">
        <article v-if="step.type === 'item'" class="item">
          <span class="number">{{ numbers.get(step.id) }}</span>
          <div class="body">
            <div class="columns">
              <div>
                <h4 class="label"><i class="pi pi-arrow-circle-right"></i> {{ $t('Action') }}</h4>
                <MarkdownView :text="step.action || '—'" :resolver="resolver" :finish="finish" />
                <TestMediaStrip v-if="step.media.length" :media="step.media" :space-id="spaceId" compact />
              </div>
              <div>
                <h4 class="label"><i class="pi pi-check-circle"></i> {{ $t('Résultat attendu') }}</h4>
                <MarkdownView :text="step.expected || '—'" :resolver="resolver" :finish="finish" />
                <TestMediaStrip v-if="step.expectedMedia.length" :media="step.expectedMedia" :space-id="spaceId" compact />
              </div>
            </div>
            <TestNoteCard v-for="note in step.notes.filter((entry) => entry.kind !== 'editor')" :key="note.id" :note="note" :people="users" />
          </div>
        </article>
        <TestNoteCard v-else-if="step.kind !== 'editor'" :note="step" :people="users" class="step-note" />
      </template>
    </section>
    <p v-if="!procedure.chapters.length" class="muted">{{ $t('Procédure vide.') }}</p>
  </div>
</template>

<style scoped>
.readonly {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.intro {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: 0.75rem 1.25rem;
}
.label {
  display: flex;
  font-family: inherit;
  align-items: center;
  gap: 0.35rem;
  margin: 0 0 0.2rem;
  color: var(--fb-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.chapter {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}
.chapter-title {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 1.05rem;
}
.chapter-number {
  display: inline-grid;
  place-items: center;
  width: 1.7rem;
  height: 1.7rem;
  border-radius: 8px;
  background: var(--fb-module-tests);
  color: #fff;
  font-size: 0.85rem;
}
.item {
  display: grid;
  grid-template-columns: 2.6rem minmax(0, 1fr);
  gap: 0.6rem;
  padding: 0.7rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
}
.number {
  color: var(--fb-module-tests);
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.body {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  min-width: 0;
}
.columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: 0.75rem;
}
.step-note {
  margin-left: 3.2rem;
}
</style>
