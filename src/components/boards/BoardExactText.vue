<script setup lang="ts">
import { computed } from 'vue';
import type { ShapeElement, TextElement } from '@shared/boards';
import { runStyle, textStyle } from './editor/look';

/**
 * Texte d'un élément à l'apparence exacte (diagramme draw.io) : ses lignes mises en forme (gras, couleurs, tailles,
 * polices, liens), placées comme draw.io le fait : un bloc de la largeur de sa plus longue ligne (les lignes alignées à
 * gauche partent de son bord), posé selon l'alignement de l'élément, centré verticalement ou non, interligne 1,2,
 * débordement visible.
 */
const props = defineProps<{ element: ShapeElement | TextElement }>();
const look = computed(() => props.element.look!);
const style = computed(() => textStyle(props.element));
const safeHref = (href: string): string | undefined => (/^(https?:|mailto:)/i.test(href) ? href : undefined);
</script>

<template>
  <div class="exact" :class="`v-${look.valign ?? 'middle'}`">
    <div class="exact-row" :class="`h-${element.format?.align ?? look.align ?? (element.type === 'text' ? element.align : 'center')}`">
    <div class="exact-body" :style="style">
      <template v-if="look.rich">
        <div v-for="(line, at) in look.rich" :key="at" class="exact-line" :style="line.a ? { textAlign: line.a } : undefined">
          <template v-for="(run, position) in line.r" :key="position">
            <a v-if="run.href && safeHref(run.href)" :href="safeHref(run.href)" target="_blank" rel="noopener noreferrer" class="exact-link" :style="runStyle(run)">{{ run.t }}</a>
            <span v-else :style="runStyle(run)">{{ run.t }}</span>
          </template>
        </div>
      </template>
      <template v-else>{{ element.text }}</template>
    </div>
    </div>
  </div>
</template>

<style scoped>
.exact {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: visible;
  overflow-wrap: normal;
  tab-size: 8;
}
.exact.v-top {
  justify-content: flex-start;
}
.exact.v-middle {
  justify-content: center;
}
.exact.v-bottom {
  justify-content: flex-end;
}
.exact-row {
  width: 100%;
  font-size: 0;
  line-height: 0;
}
.exact-row.h-left {
  text-align: left;
}
.exact-row.h-center {
  text-align: center;
}
.exact-row.h-right {
  text-align: right;
}
.exact-body {
  display: inline-block;
  max-width: 100%;
  line-height: 1.2;
  vertical-align: top;
  text-align: inherit;
}
.exact-line {
  min-height: 1.2em;
}
.exact-link {
  color: #0000ee;
  text-decoration: underline;
}
.app-dark .exact-link {
  color: #93c5fd;
}
</style>
