<script setup lang="ts">
import { computed } from 'vue';
import { TEST_RUN_META } from '@shared/testing';
import { t } from '@/i18n';
import type { CoverageResult } from '@/utils/docCoverage';

/**
 * Bilan de la vue couverture d'une note : part des lignes couvertes, procédures, celles qui couvrent toute la note, et
 * les zones visées introuvables dans le texte affiché.
 */
const props = defineProps<{ result: CoverageResult | null; loading: boolean }>();
const emit = defineEmits<{ close: [] }>();

const missingText = computed(() => (props.result?.missing ?? []).map((entry) => `${entry.procedure} · ${entry.zone}${entry.tag ? ` (${entry.tag})` : ''}`).join('\n'));
const tone = computed(() => {
  const percent = props.result?.percent ?? 0;
  return percent >= 80 ? '#10b981' : percent >= 40 ? '#f59e0b' : '#ef4444';
});
</script>

<template>
  <div class="coverage-bar" role="status" data-test="coverage-bar">
    <i class="pi pi-verified lead"></i>
    <strong>{{ $t('Couverture') }}</strong>
    <span v-if="loading" class="muted"><i class="pi pi-spin pi-spinner"></i></span>
    <template v-else-if="result">
      <span v-if="!result.procedures" class="muted">{{ $t('Aucune procédure de test ne couvre cette note.') }}</span>
      <template v-else>
        <span class="percent" :style="{ '--tone': tone }">{{ $t('{n} % des lignes', { n: result.percent }) }}</span>
        <span class="muted">{{ $t('{n} procédure|{n} procédures', { n: result.procedures }) }}</span>
        <span v-if="result.whole.length" v-tooltip.top="result.whole.map((entry) => `${entry.title}${entry.tag ? ` · ${entry.tag}` : ''}`).join('\n')" class="whole">
          <i class="pi pi-file"></i> {{ $t('Toute la note : {n}', { n: result.whole.length }) }}
          <span v-for="entry in result.whole.slice(0, 3)" :key="`${entry.id}-${entry.tag}`" class="dot" :style="{ background: entry.run ? TEST_RUN_META[entry.run].color : '#94a3b8' }"></span>
        </span>
        <span v-if="result.missing.length" v-tooltip.top="missingText" class="missing"><i class="pi pi-exclamation-triangle"></i> {{ $t('{n} zone introuvable|{n} zones introuvables', { n: result.missing.length }) }}</span>
      </template>
    </template>
    <button type="button" class="close" :aria-label="t('Quitter la vue couverture')" @click="emit('close')"><i class="pi pi-times"></i></button>
  </div>
</template>

<style scoped>
.coverage-bar {
  position: absolute;
  right: 1.2rem;
  bottom: 3.1rem;
  z-index: 8;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.6rem;
  max-width: calc(100% - 2.4rem);
  padding: 0.35rem 0.4rem 0.35rem 0.75rem;
  border: 1px solid color-mix(in srgb, var(--fb-module-tests) 45%, var(--fb-border));
  border-radius: 999px;
  background: var(--fb-panel);
  box-shadow: var(--fb-shadow-lg);
  color: var(--fb-text);
  font-size: 0.85rem;
}
.lead {
  color: var(--fb-module-tests);
}
.percent {
  padding: 0 0.45rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--tone) 16%, transparent);
  color: var(--tone);
  font-weight: 700;
}
.whole {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}
.dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 999px;
}
.missing {
  color: #dc2626;
}
.close {
  display: grid;
  place-items: center;
  width: 1.6rem;
  height: 1.6rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--fb-muted);
  cursor: pointer;
}
.close:hover {
  background: var(--fb-panel-alt);
  color: var(--fb-text);
}
</style>
