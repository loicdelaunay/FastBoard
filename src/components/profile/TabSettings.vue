<script setup lang="ts">
import { computed, ref } from 'vue';
import ToggleSwitch from 'primevue/toggleswitch';
import { useAppStore } from '@/stores/app';
import { useAuthStore } from '@/stores/auth';
import { t } from '@/i18n';
import { notifyError } from '@/utils/notify';
import { TAB_KINDS, type TabKind } from '@/utils/tabTitle';

/**
 * Onglet du navigateur : il porte toujours le nom de ce qu'on regarde ; ce réglage du compte y ajoute un rond de la
 * couleur du module (devant le nom et sur l'icône), pour retrouver d'un coup d'œil un ticket, une note ou un test.
 */
const auth = useAuthStore();
const app = useAppStore();
const saving = ref(false);
const enabled = computed(() => auth.user?.appearance.tabDot === true);
const kinds = Object.entries(TAB_KINDS) as Array<[TabKind, (typeof TAB_KINDS)[TabKind]]>;
const shown = computed(() => kinds.filter(([kind]) => (kind !== 'docs' || app.info.docs) && (kind !== 'boards' || app.info.boards) && (kind !== 'tests' || app.info.tests)));

async function toggle(value: boolean): Promise<void> {
  const current = auth.user?.appearance;
  if (!current || current.tabDot === value) return;
  saving.value = true;
  try {
    await auth.updateProfile({ appearance: { ...current, tabDot: value } });
  } catch (error) {
    notifyError(error, t('Réglage non enregistré'));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="tab-settings">
    <div class="head">
      <h4 class="title"><i class="pi pi-window-maximize"></i> {{ $t('Onglet du navigateur') }}</h4>
      <i v-if="saving" class="pi pi-spin pi-spinner muted"></i>
    </div>
    <label class="option" for="pref-tab-dot">
      <ToggleSwitch input-id="pref-tab-dot" :model-value="enabled" :disabled="saving" data-test="pref-tab-dot" @update:model-value="toggle" />
      <span class="text">
        <strong>{{ $t('Rond de couleur selon le type d’élément') }}</strong>
        <span class="muted small">{{ $t('L’onglet porte toujours le nom du ticket, de la note, du tableau ou du test ouvert. Le rond, devant ce nom et sur l’icône de l’onglet, aide à les distinguer d’un coup d’œil.') }}</span>
        <span class="legend">
          <span v-for="[kind, meta] in shown" :key="kind" class="kind"><span class="dot" :style="{ background: meta.color }"></span>{{ $t(meta.label) }}</span>
        </span>
        <span class="preview" aria-hidden="true">
          <span class="tab"><span v-if="enabled" class="dot" :style="{ background: TAB_KINDS.projects.color }"></span>APP-12 {{ $t('Paiement par carte') }} · {{ app.name }}</span>
        </span>
      </span>
    </label>
  </section>
</template>

<style scoped>
.tab-settings {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  margin-bottom: 1.25rem;
}
.head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.title {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--fb-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.option {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  padding: 0.75rem 0.85rem;
  border: 1px solid var(--fb-border);
  border-radius: 10px;
  background: var(--fb-panel);
  cursor: pointer;
}
.text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.9rem;
  font-size: 0.82rem;
}
.kind {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}
.dot {
  display: inline-block;
  flex: none;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 50%;
}
.preview {
  display: flex;
  margin-top: 0.2rem;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  max-width: 100%;
  padding: 0.3rem 0.75rem;
  overflow: hidden;
  border: 1px solid var(--fb-border);
  border-bottom: 0;
  border-radius: 8px 8px 0 0;
  background: var(--fb-bg);
  font-size: 0.78rem;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>
