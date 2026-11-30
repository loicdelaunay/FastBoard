<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import Button from 'primevue/button';
import Dialog from 'primevue/dialog';
import ProgressBar from 'primevue/progressbar';
import { t } from '@/i18n';
import { formatBytes } from '@/utils/files';
import { PDF_WEBP_MAX_PAGES, pdfToWebp, type PdfWebp } from '@/utils/pdfToWebp';

/**
 * PDF glissé dans une note : l'enregistrer tel quel (pièce jointe, dans le dossier des pièces jointes), ou « optimisé »
 * (chaque page en image WebP, rangée avec les images et montrée dans la note). La conversion démarre aussitôt pour
 * afficher le gain de place réel avant de choisir.
 */
export type PdfDropChoice = { mode: 'cancel' } | { mode: 'pdf' } | { mode: 'webp'; pages: File[] };

const props = defineProps<{ file: File | null }>();
const emit = defineEmits<{ choose: [choice: PdfDropChoice] }>();

const visible = computed(() => props.file !== null);
const done = ref(0);
const total = ref(0);
const result = ref<PdfWebp | null>(null);
const failure = ref('');
let run = 0;

watch(
  () => props.file,
  (file) => {
    run += 1;
    const current = run;
    done.value = 0;
    total.value = 0;
    result.value = null;
    failure.value = '';
    if (!file) return;
    void pdfToWebp(
      file,
      (page, pages) => {
        if (current !== run) return;
        done.value = page;
        total.value = pages;
      },
      () => current !== run,
    )
      .then((converted) => {
        if (current === run) result.value = converted;
      })
      .catch((error: unknown) => {
        if (current === run) failure.value = error instanceof Error ? error.message : String(error);
      });
  },
  { immediate: true },
);

const converting = computed(() => !result.value && !failure.value);
/** Gain en pourcentage (négatif : les images pèsent plus que le PDF). */
const saving = computed(() => (result.value && props.file?.size ? Math.round((1 - result.value.bytes / props.file.size) * 100) : 0));
/** Images au moins deux fois plus lourdes : « 26 fois plus lourd » se lit mieux que « 2 555 % ». */
const heavier = computed(() => (result.value && props.file?.size ? result.value.bytes / props.file.size : 1));
const verdict = computed(() => {
  if (saving.value > 0) return t('{n} % d’espace gagné', { n: saving.value });
  if (heavier.value >= 2) return t('{n} fois plus lourd en images : le PDF est déjà compact', { n: Math.round(heavier.value) });
  return t('{n} % plus lourd en images : le PDF est déjà compact', { n: -saving.value });
});

function choose(choice: PdfDropChoice): void {
  run += 1;
  emit('choose', choice);
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="$t('Importer un PDF')"
    :style="{ width: 'min(40rem, 96vw)' }"
    class="pdf-drop"
    @update:visible="(open: boolean) => !open && choose({ mode: 'cancel' })"
  >
    <div v-if="file" class="body">
      <p class="file"><i class="pi pi-file-pdf"></i><strong class="truncate">{{ file.name }}</strong><span class="muted">{{ formatBytes(file.size) }}</span></p>
      <p class="muted intro">{{ $t('Enregistrez-le tel quel, en pièce jointe liée à la note, ou optimisé : chaque page devient une image WebP, rangée avec les images et affichée dans la note.') }}</p>

      <div v-if="converting" class="state">
        <span>{{ total ? $t('Conversion de la page {n} sur {total}…', { n: Math.min(done + 1, total), total }) : $t('Lecture du PDF…') }}</span>
        <ProgressBar :value="total ? Math.round((done / total) * 100) : 0" :show-value="false" style="height: 0.4rem" />
      </div>
      <p v-else-if="failure" class="state warn"><i class="pi pi-exclamation-triangle"></i>{{ failure }}</p>
      <div v-else-if="result" class="gain" :class="{ worse: saving <= 0 }" data-test="pdf-gain">
        <div class="sizes">
          <span>{{ $t('PDF') }} <strong>{{ formatBytes(file.size) }}</strong></span>
          <i class="pi pi-arrow-right"></i>
          <span>{{ $t('{n} image WebP|{n} images WebP', { n: result.pages.length }) }} <strong>{{ formatBytes(result.bytes) }}</strong></span>
        </div>
        <strong class="percent">{{ verdict }}</strong>
      </div>
      <p class="muted hint">{{ $t('Au plus {max} pages pour la version optimisée.', { max: PDF_WEBP_MAX_PAGES }) }}</p>
    </div>
    <template #footer>
      <Button :label="$t('Annuler')" text severity="secondary" @click="choose({ mode: 'cancel' })" />
      <Button :label="$t('Continuer en PDF')" icon="pi pi-file-pdf" severity="secondary" outlined @click="choose({ mode: 'pdf' })" />
      <Button
        :label="$t('Sauvegarder optimisé')"
        icon="pi pi-bolt"
        :loading="converting"
        :disabled="!result"
        data-test="pdf-optimize"
        @click="result && choose({ mode: 'webp', pages: result.pages })"
      />
    </template>
  </Dialog>
</template>

<style>
/* Fenêtre téléportée hors du composant : règles non limitées à lui. */
.pdf-drop .p-dialog-footer {
  flex-wrap: wrap;
}
.pdf-drop .p-dialog-footer .p-button-label {
  white-space: nowrap;
}
/* Thème sombre : des teintes plus claires, lisibles sur le fond foncé. */
.app-dark .pdf-drop .gain {
  background: color-mix(in srgb, #10b981 16%, transparent);
}
.app-dark .pdf-drop .gain.worse {
  background: color-mix(in srgb, #f59e0b 16%, transparent);
}
.app-dark .pdf-drop .gain .percent {
  color: #6ee7b7;
}
.app-dark .pdf-drop .gain.worse .percent {
  color: #fcd34d;
}
</style>

<style scoped>
.body {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.file {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  min-width: 0;
}
.file .pi {
  color: #dc2626;
  font-size: 1.2rem;
}
.intro,
.hint {
  margin: 0;
  font-size: 0.85rem;
}
.state {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  font-size: 0.85rem;
}
.state.warn {
  flex-direction: row;
  align-items: center;
  color: var(--p-orange-600, #d97706);
  margin: 0;
}
.gain {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.75rem 0.9rem;
  border-radius: 8px;
  background: color-mix(in srgb, #10b981 12%, transparent);
}
.gain.worse {
  background: color-mix(in srgb, #f59e0b 14%, transparent);
}
.sizes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.88rem;
}
.percent {
  font-size: 1.05rem;
  color: #059669;
}
.worse .percent {
  color: #b45309;
}

</style>
