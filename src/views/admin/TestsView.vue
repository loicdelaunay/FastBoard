<script setup lang="ts">
import { onMounted, ref } from 'vue';
import ToggleSwitch from 'primevue/toggleswitch';
import { api } from '@/api';
import { t } from '@/i18n';
import { useAppStore } from '@/stores/app';
import { notify, notifyError } from '@/utils/notify';

/** Active ou coupe le module Tests sur le site (activé d'office). */
const app = useAppStore();
const state = ref<{ enabled: boolean; spaces: number; procedures: number; campaigns: number } | null>(null);
const saving = ref(false);

async function load(): Promise<void> {
  try {
    state.value = await api.adminTests();
  } catch (error) {
    notifyError(error, t('Réglages du module Tests indisponibles'));
  }
}
onMounted(() => void load());

async function toggle(enabled: boolean): Promise<void> {
  saving.value = true;
  try {
    const result = await api.adminSetTests(enabled);
    app.set(result.app);
    notify('success', enabled ? t('Module Tests activé') : t('Module Tests coupé'));
    await load();
  } catch (error) {
    notifyError(error, t('Enregistrement impossible'));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="page">
    <header class="head">
      <h1 class="page-title">{{ $t('Tests') }}</h1>
      <p class="muted">{{ $t('Procédures de test écrites chapitre par chapitre et item par item, avec des images annotées, puis passées en campagnes, à la façon de Squash TM.') }}</p>
    </header>

    <section v-if="state" class="card block">
      <label class="row master">
        <ToggleSwitch :model-value="state.enabled" :disabled="saving" :aria-label="$t('Activer le module Tests')" @update:model-value="toggle" />
        <strong>{{ $t('Activer le module Tests') }}</strong>
      </label>
      <p class="muted small">{{ state.enabled ? $t('L’entrée « Tests » est visible dans la barre latérale.') : $t('L’entrée « Tests » est masquée ; les procédures et les campagnes restent en base.') }}</p>
      <dl class="stats">
        <div><dt class="muted small">{{ $t('Espaces') }}</dt><dd>{{ state.spaces }}</dd></div>
        <div><dt class="muted small">{{ $t('Procédures') }}</dt><dd>{{ state.procedures }}</dd></div>
        <div><dt class="muted small">{{ $t('Campagnes') }}</dt><dd>{{ state.campaigns }}</dd></div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.head {
  margin-bottom: 1rem;
}
.head p {
  margin: 0.25rem 0 0;
}
.block {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding: 1.1rem 1.25rem;
}
.block p {
  margin: 0;
}
.master {
  gap: 0.6rem;
  cursor: pointer;
}
.stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
  gap: 1rem;
  margin: 0;
}
.stats dd {
  margin: 0.15rem 0 0;
  font-size: 1.4rem;
  font-weight: 700;
}
</style>
