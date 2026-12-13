<script setup lang="ts">
import { useRouter } from 'vue-router';
import { TEST_PROCEDURE_STATUS_META, TEST_RUN_META, type TestLinkDTO } from '@shared/testing';
import { linkedTestRoute } from '@/utils/citations';
import { vOpenRoute } from '@/utils/openRoute';

/** Procédures citées ou qui citent (liens d'un ticket, d'une note, d'un tableau) : statut, dernier passage, exigence couverte. */
defineProps<{ tests: readonly TestLinkDTO[] }>();
const emit = defineEmits<{ picked: [] }>();
const router = useRouter();

function open(test: TestLinkDTO): void {
  emit('picked');
  void router.push(linkedTestRoute(test));
}
</script>

<template>
  <button v-for="test in tests" :key="`q${test.id}`" type="button" v-open-route="linkedTestRoute(test)" class="test-entry" :title="test.path" :data-test-link="test.id" @click="open(test)">
    <i class="pi pi-verified icon"></i>
    <span class="names">
      <strong class="truncate">{{ test.title }}</strong>
      <small class="muted truncate"><span class="dot" :style="{ background: TEST_PROCEDURE_STATUS_META[test.status].color }"></span>{{ test.spaceName }} · {{ $t(TEST_PROCEDURE_STATUS_META[test.status].label) }}</small>
    </span>
    <span v-if="test.covers" v-tooltip.top="$t('Cette procédure vérifie ce ticket (exigence couverte)')" class="covers">{{ $t('couvre') }}</span>
    <i v-if="test.lastRun" v-tooltip.top="$t(TEST_RUN_META[test.lastRun.status].label)" :class="TEST_RUN_META[test.lastRun.status].icon" class="run" :style="{ color: TEST_RUN_META[test.lastRun.status].color }"></i>
  </button>
</template>

<style scoped>
.test-entry {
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
.test-entry:hover {
  background: color-mix(in srgb, var(--fb-text) 6%, transparent);
}
.icon {
  color: var(--fb-module-tests);
}
.names {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.names small {
  display: flex;
  align-items: center;
  gap: 0.3rem;
}
.dot {
  flex: none;
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 999px;
}
.covers {
  flex: none;
  padding: 0 0.4rem;
  border-radius: 999px;
  background: color-mix(in srgb, var(--fb-module-tests) 15%, transparent);
  color: var(--fb-module-tests);
  font-size: 0.7rem;
  font-weight: 700;
}
.run {
  flex: none;
}
</style>
