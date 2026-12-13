<script setup lang="ts">
import { computed, ref } from 'vue';
import type { TestMedia } from '@shared/testing';
import { useTestAssetUrl } from './assetUrl';
import TestAnnotationLayer from './TestAnnotationLayer.vue';

/** Image, GIF ou vidéo d'une procédure, avec ses annotations par-dessus (elles suivent l'image à toute taille). */
const props = withDefaults(defineProps<{ media: TestMedia; selectedId?: string | null; controls?: boolean }>(), { selectedId: null, controls: false });

/** Dimensions lues sur l'image quand elles n'ont pas été notées à l'envoi. */
const natural = ref<{ width: number; height: number } | null>(null);
const width = computed(() => props.media.width || natural.value?.width || 0);
const height = computed(() => props.media.height || natural.value?.height || 0);
const ratio = computed(() => (width.value > 0 && height.value > 0 ? `${width.value} / ${height.value}` : undefined));
const isVideo = computed(() => props.media.mime.startsWith('video/'));
const failed = ref(false);
const testAssetUrl = useTestAssetUrl();

function measure(event: Event): void {
  const target = event.target as HTMLImageElement | HTMLVideoElement;
  const w = 'naturalWidth' in target ? target.naturalWidth : target.videoWidth;
  const h = 'naturalHeight' in target ? target.naturalHeight : target.videoHeight;
  if (w > 0 && h > 0) natural.value = { width: w, height: h };
}
</script>

<template>
  <div class="annotated" :class="{ failed }" :style="{ aspectRatio: ratio }">
    <video v-if="isVideo" :src="testAssetUrl(media.asset)" :controls="controls" muted loop playsinline preload="metadata" class="picture" @loadedmetadata="measure" @error="failed = true"></video>
    <img v-else :src="testAssetUrl(media.asset)" :alt="media.caption || media.name" class="picture" draggable="false" loading="lazy" @load="measure" @error="failed = true" />
    <TestAnnotationLayer v-if="media.annotations.length && width && height" :annotations="media.annotations" :width="width" :height="height" :selected-id="selectedId" />
    <span v-if="failed" class="missing"><i class="pi pi-image"></i> {{ $t('Image indisponible') }}</span>
  </div>
</template>

<style scoped>
.annotated {
  position: relative;
  overflow: hidden;
  width: 100%;
  background: repeating-conic-gradient(var(--fb-panel-alt) 0% 25%, var(--fb-panel) 0% 50%) 50% / 16px 16px;
  line-height: 0;
}
.picture {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
}
.annotated.failed {
  min-height: 5rem;
}
.missing {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
  color: var(--fb-muted);
  font-size: 0.85rem;
  line-height: 1.2;
}
</style>
