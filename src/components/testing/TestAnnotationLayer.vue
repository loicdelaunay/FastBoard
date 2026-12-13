<script setup lang="ts">
import { computed } from 'vue';
import { ANNOTATION_HEX, type TestAnnotation } from '@shared/testing';

/**
 * Annotations d'une image, dessinées par-dessus elle : un SVG à la taille réelle de l'image (les proportions restent
 * justes à toute taille d'affichage) et, pour les zones floutées, des cadres HTML qui floutent ce qu'il y a dessous
 * (une image animée reste animée).
 */
const props = withDefaults(
  defineProps<{
    annotations: readonly TestAnnotation[];
    /** Taille réelle de l'image (ou ses proportions). */
    width: number;
    height: number;
    /** Annotation choisie dans l'éditeur : soulignée. */
    selectedId?: string | null;
  }>(),
  { selectedId: null },
);

const W = computed(() => (props.width > 0 ? props.width : 1000));
const H = computed(() => (props.height > 0 ? props.height : Math.round(W.value * 0.6)));
/** Épaisseur des traits : proportionnelle à l'image, lisible en vignette comme en grand. */
const stroke = computed(() => Math.max(2, Math.round(Math.min(W.value, H.value * 1.6) * 0.006)));

const hex = (color: TestAnnotation['color']): string => ANNOTATION_HEX[color];
const markerId = `arrow-${Math.random().toString(36).slice(2, 9)}`;
const arrowColors = computed(() => [...new Set(props.annotations.filter((mark) => mark.type === 'arrow').map((mark) => mark.color))]);

/** Numéro de chaque pastille, dans l'ordre où elles sont posées. */
const badgeNumbers = computed(() => {
  const numbers = new Map<string, number>();
  for (const mark of props.annotations) if (mark.type === 'badge') numbers.set(mark.id, numbers.size + 1);
  return numbers;
});

type BoxMark = Extract<TestAnnotation, { w: number }>;
const blurs = computed(() => props.annotations.filter((mark): mark is BoxMark => mark.type === 'blur'));
const drawn = computed(() => props.annotations.filter((mark) => mark.type !== 'blur'));
const textSize = (size: 's' | 'm' | 'l'): number => Math.round(W.value * (size === 's' ? 0.022 : size === 'l' ? 0.045 : 0.032));
const penPath = (points: readonly number[]): string => {
  let path = '';
  for (let index = 0; index + 1 < points.length; index += 2) path += `${index === 0 ? 'M' : 'L'}${(points[index]! * W.value).toFixed(1)},${(points[index + 1]! * H.value).toFixed(1)} `;
  return path.trim();
};
function arrowLine(mark: Extract<TestAnnotation, { type: 'arrow' }>): { x1: number; y1: number; x2: number; y2: number } {
  const x1 = mark.x1 * W.value;
  const y1 = mark.y1 * H.value;
  const x2 = mark.x2 * W.value;
  const y2 = mark.y2 * H.value;
  return { x1, y1, x2, y2 };
}
</script>

<template>
  <div class="layer" aria-hidden="true">
    <div
      v-for="mark in blurs"
      :key="mark.id"
      class="blur"
      :class="{ selected: mark.id === selectedId }"
      :style="{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%`, width: `${mark.w * 100}%`, height: `${mark.h * 100}%` }"
    ></div>
    <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="xMidYMid meet" class="vectors">
      <defs>
        <marker v-for="color in arrowColors" :id="`${markerId}-${color}`" :key="color" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="4.2" markerHeight="4.2" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" :fill="hex(color)" />
        </marker>
      </defs>
      <g v-for="mark in drawn" :key="mark.id" :class="{ selected: mark.id === selectedId }">
        <template v-if="mark.type === 'arrow'">
          <line v-bind="arrowLine(mark)" :stroke-width="stroke * 2.4" stroke-linecap="round" class="halo" />
          <line v-bind="arrowLine(mark)" :stroke="hex(mark.color)" :stroke-width="stroke * 1.3" stroke-linecap="round" :marker-end="`url(#${markerId}-${mark.color})`" />
        </template>
        <rect v-else-if="mark.type === 'rect'" :x="mark.x * W" :y="mark.y * H" :width="mark.w * W" :height="mark.h * H" :rx="stroke * 1.5" fill="none" :stroke="hex(mark.color)" :stroke-width="stroke" />
        <ellipse v-else-if="mark.type === 'ellipse'" :cx="(mark.x + mark.w / 2) * W" :cy="(mark.y + mark.h / 2) * H" :rx="(mark.w / 2) * W" :ry="(mark.h / 2) * H" fill="none" :stroke="hex(mark.color)" :stroke-width="stroke" />
        <rect v-else-if="mark.type === 'highlight'" :x="mark.x * W" :y="mark.y * H" :width="mark.w * W" :height="mark.h * H" :rx="stroke" :fill="hex(mark.color)" fill-opacity="0.32" :stroke="hex(mark.color)" stroke-opacity="0.55" :stroke-width="stroke / 2" />
        <g v-else-if="mark.type === 'badge'">
          <circle :cx="mark.x * W" :cy="mark.y * H" :r="stroke * 5.5" :fill="hex(mark.color)" stroke="#fff" :stroke-width="stroke * 0.8" />
          <text :x="mark.x * W" :y="mark.y * H" text-anchor="middle" dominant-baseline="central" :font-size="stroke * 6.5" font-weight="700" :fill="mark.color === 'white' || mark.color === 'yellow' ? '#111827' : '#fff'">{{ badgeNumbers.get(mark.id) }}</text>
        </g>
        <text
          v-else-if="mark.type === 'text'"
          :x="mark.x * W"
          :y="mark.y * H"
          :font-size="textSize(mark.size)"
          font-weight="700"
          :fill="hex(mark.color)"
          :stroke="mark.color === 'white' || mark.color === 'yellow' ? '#111827' : '#fff'"
          :stroke-width="textSize(mark.size) * 0.16"
          paint-order="stroke"
          stroke-linejoin="round"
          dominant-baseline="hanging"
          >{{ mark.text }}</text
        >
        <path v-else-if="mark.type === 'pen'" :d="penPath(mark.points)" fill="none" :stroke="hex(mark.color)" :stroke-width="stroke" stroke-linecap="round" stroke-linejoin="round" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.vectors {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}
.blur {
  position: absolute;
  border-radius: 4px;
  backdrop-filter: blur(9px);
  background: rgb(127 127 127 / 18%);
}
.blur.selected,
.selected > :is(rect, ellipse, path, line:last-child, circle) {
  filter: drop-shadow(0 0 3px #3b82f6) drop-shadow(0 0 1px #3b82f6);
}
.blur.selected {
  outline: 2px dashed #3b82f6;
}
.halo {
  stroke: #fff;
  stroke-opacity: 0.7;
}
</style>
