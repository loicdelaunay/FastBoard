<script setup lang="ts">
import { computed } from 'vue';
import { countsProgress, TEST_RESULT_META, type TestResultCounts, type TestResultStatus } from '@shared/testing';
import { t } from '@/i18n';

/** Avancement d'une exécution ou d'une campagne : une barre par résultat (réussi, échoué, bloqué, non applicable, restant). */
const props = withDefaults(defineProps<{ counts: TestResultCounts; total: number; showLabel?: boolean; thin?: boolean }>(), { showLabel: true, thin: false });

const ORDER: TestResultStatus[] = ['passed', 'failed', 'blocked', 'skipped', 'untested'];
const segments = computed(() => ORDER.map((status) => ({ status, count: props.counts[status], width: props.total ? (props.counts[status] / props.total) * 100 : 0 })).filter((segment) => segment.count > 0));
const percent = computed(() => countsProgress(props.counts, props.total));
const summary = computed(() => ORDER.filter((status) => props.counts[status] > 0).map((status) => `${t(TEST_RESULT_META[status].label)} : ${props.counts[status]}`).join(' · '));
</script>

<template>
  <div class="progress" :class="{ thin }">
    <div v-tooltip.top="summary || $t('Rien à passer')" class="bar" role="img" :aria-label="summary || $t('Rien à passer')">
      <span v-for="segment in segments" :key="segment.status" class="segment" :class="segment.status" :style="{ width: `${segment.width}%`, background: segment.status === 'untested' ? undefined : TEST_RESULT_META[segment.status].color }"></span>
    </div>
    <span v-if="showLabel" class="label">{{ percent }} %</span>
  </div>
</template>

<style scoped>
.progress {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}
.bar {
  display: flex;
  flex: 1;
  overflow: hidden;
  height: 0.55rem;
  border-radius: 999px;
  background: var(--fb-panel-alt);
}
.thin .bar {
  height: 0.35rem;
}
.segment {
  height: 100%;
}
.segment.untested {
  background: transparent;
}
.label {
  flex: none;
  min-width: 2.6rem;
  color: var(--fb-muted);
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
</style>
