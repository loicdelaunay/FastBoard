<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import type { GraphEdgeDTO, GraphEdgeKind, GraphNodeDTO, GraphNodeKind } from '@shared/graph';

/**
 * Dessin du graphe, comme dans Obsidian : des points qui se repoussent, des liens qui les rapprochent. On zoome à la
 * molette, on déplace le fond ou un point en le glissant ; le survol éclaire un point et ses voisins, le clic ouvre
 * l'élément, le clic droit recentre le graphe sur lui. Dessiné sur un canevas, pour rester fluide avec des centaines de
 * points.
 */
interface SimNode extends SimulationNodeDatum {
  data: GraphNodeDTO;
  radius: number;
}
interface SimLink extends SimulationLinkDatum<SimNode> {
  data: GraphEdgeDTO;
}

const props = defineProps<{
  nodes: GraphNodeDTO[];
  edges: GraphEdgeDTO[];
  rootId: string | null;
  /** Points à faire ressortir (recherche) ; `null` : aucun filtre. */
  matches: ReadonlySet<string> | null;
  labels: boolean;
}>();
const emit = defineEmits<{ open: [node: GraphNodeDTO, newTab: boolean]; focus: [node: GraphNodeDTO] }>();

const host = ref<HTMLDivElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);
// Pas de proxy réactif autour du point : le dessin le compare à ceux de la simulation.
const hovered = shallowRef<SimNode | null>(null);
const tip = ref<{ x: number; y: number; node: GraphNodeDTO } | null>(null);

const KIND_COLOR: Record<GraphNodeKind, string> = { doc: '', ticket: '#f59e0b', board: '#14b8a6', test: '#8b5cf6' };
const DASH: Record<GraphEdgeKind, number[]> = { link: [], mention: [], embed: [5, 3], dependency: [], parent: [2, 2.5], covers: [7, 3] };

let simulation: Simulation<SimNode, SimLink> | null = null;
let simNodes: SimNode[] = [];
let simLinks: SimLink[] = [];
let around = new Map<string, Set<string>>();
/** Positions gardées d'un dessin à l'autre : filtrer ne rebat pas les cartes. */
const remembered = new Map<string, { x: number; y: number }>();
const view = { x: 0, y: 0, k: 1 };
let size = { width: 0, height: 0 };
let touched = false;
let frame = 0;
let colors = { accent: '#6366f1', text: '#1f2937', muted: '#6b7280', edge: '#94a3b8', panel: '#ffffff', danger: '#ef4444' };

function readColors(): void {
  const style = getComputedStyle(host.value ?? document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  colors = {
    accent: read('--fb-accent', '#6366f1'),
    text: read('--fb-text', '#1f2937'),
    muted: read('--fb-muted', '#6b7280'),
    edge: read('--fb-muted', '#94a3b8'),
    panel: read('--fb-panel', '#ffffff'),
    danger: '#ef4444',
  };
  schedule();
}

const colorOf = (node: GraphNodeDTO): string => KIND_COLOR[node.kind] || colors.accent;

function build(): void {
  simulation?.stop();
  for (const node of simNodes) remembered.set(node.data.id, { x: node.x ?? 0, y: node.y ?? 0 });
  const degree = new Map<string, number>();
  for (const edge of props.edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  around = new Map();
  for (const edge of props.edges) {
    if (!around.has(edge.source)) around.set(edge.source, new Set());
    if (!around.has(edge.target)) around.set(edge.target, new Set());
    around.get(edge.source)!.add(edge.target);
    around.get(edge.target)!.add(edge.source);
  }
  simNodes = props.nodes.map((data, index) => {
    const kept = remembered.get(data.id);
    // Nouveaux points : en spirale autour du centre, pour un départ sans à-coups.
    const angle = index * 2.4;
    const distance = 12 * Math.sqrt(index + 1);
    return {
      data,
      radius: (data.id === props.rootId ? 8 : 4.5) + Math.min(9, Math.sqrt(degree.get(data.id) ?? 0) * 1.8),
      x: kept?.x ?? Math.cos(angle) * distance,
      y: kept?.y ?? Math.sin(angle) * distance,
    };
  });
  const byId = new Map(simNodes.map((node) => [node.data.id, node]));
  simLinks = props.edges.flatMap((data) => {
    const source = byId.get(data.source);
    const target = byId.get(data.target);
    return source && target ? [{ data, source, target }] : [];
  });
  if (hovered.value && !byId.has(hovered.value.data.id)) hovered.value = null;
  const crowd = simNodes.length;
  simulation = forceSimulation<SimNode, SimLink>(simNodes)
    .force('link', forceLink<SimNode, SimLink>(simLinks).distance(crowd > 200 ? 45 : 60).strength(0.6))
    .force('charge', forceManyBody<SimNode>().strength(crowd > 300 ? -70 : -140).distanceMax(600))
    .force('collide', forceCollide<SimNode>().radius((node) => node.radius + 3))
    // Comme la « force centrale » d'Obsidian : les points isolés restent près des autres.
    .force('x', forceX<SimNode>(0).strength(0.06))
    .force('y', forceY<SimNode>(0).strength(0.06))
    .alpha(remembered.size && simNodes.every((node) => remembered.has(node.data.id)) ? 0.3 : 1)
    .on('tick', () => {
      // Tant qu'on n'a ni zoomé ni déplacé, le cadrage suit la disposition qui se stabilise.
      if (!touched) fit(false);
      schedule();
    })
    .on('end', () => {
      if (!touched) fit(false);
      schedule();
    });
  // Une disposition neuve se dégrossit d'avance : le graphe s'ouvre presque en place, sans explosion.
  if (simulation.alpha() === 1) simulation.tick(Math.min(120, 40 + simNodes.length / 4));
  if (!touched) fit(false);
}

function fit(mark = true): void {
  if (!simNodes.length || !size.width) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of simNodes) {
    minX = Math.min(minX, (node.x ?? 0) - node.radius);
    minY = Math.min(minY, (node.y ?? 0) - node.radius);
    maxX = Math.max(maxX, (node.x ?? 0) + node.radius);
    maxY = Math.max(maxY, (node.y ?? 0) + node.radius);
  }
  const margin = 48;
  const k = Math.min(1.6, Math.max(0.08, Math.min((size.width - margin * 2) / Math.max(1, maxX - minX), (size.height - margin * 2) / Math.max(1, maxY - minY))));
  view.k = k;
  view.x = size.width / 2 - ((minX + maxX) / 2) * k;
  view.y = size.height / 2 - ((minY + maxY) / 2) * k;
  if (mark) touched = false;
  schedule();
}

function schedule(): void {
  if (!frame) frame = requestAnimationFrame(draw);
}

function draw(): void {
  frame = 0;
  const element = canvas.value;
  const context = element?.getContext('2d');
  if (!element || !context) return;
  const ratio = window.devicePixelRatio || 1;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, size.width, size.height);
  context.save();
  context.translate(view.x, view.y);
  context.scale(view.k, view.k);

  const focus = hovered.value;
  const near = focus ? (around.get(focus.data.id) ?? new Set<string>()) : null;
  const lit = (node: SimNode): boolean => !focus || node === focus || near!.has(node.data.id);
  const found = (node: SimNode): boolean => !props.matches || props.matches.has(node.data.id);

  // Liens.
  for (const link of simLinks) {
    const source = link.source as SimNode;
    const target = link.target as SimNode;
    const touching = focus !== null && (source === focus || target === focus);
    const faded = (focus !== null && !touching) || !found(source) || !found(target);
    context.globalAlpha = faded ? 0.06 : touching ? 0.95 : 0.32;
    context.strokeStyle = touching ? colors.accent : link.data.kind === 'dependency' ? colors.danger : colors.edge;
    context.lineWidth = (touching ? 1.8 : 1) / Math.max(0.6, Math.sqrt(view.k));
    context.setLineDash(DASH[link.data.kind].map((value) => value / Math.max(0.6, Math.sqrt(view.k))));
    context.beginPath();
    context.moveTo(source.x ?? 0, source.y ?? 0);
    context.lineTo(target.x ?? 0, target.y ?? 0);
    context.stroke();
    if (touching) arrow(context, source, target);
  }
  context.setLineDash([]);

  // Points.
  for (const node of simNodes) {
    const faded = !lit(node) || !found(node);
    context.globalAlpha = faded ? 0.14 : node.data.inScope ? 1 : 0.5;
    context.fillStyle = colorOf(node.data);
    context.beginPath();
    context.arc(node.x ?? 0, node.y ?? 0, node.radius, 0, Math.PI * 2);
    context.fill();
    if (node.data.id === props.rootId || node === focus || (props.matches && found(node))) {
      context.globalAlpha = faded ? 0.3 : 1;
      context.strokeStyle = node === focus ? colors.text : colors.accent;
      context.lineWidth = 2 / Math.max(0.6, Math.sqrt(view.k));
      context.beginPath();
      context.arc(node.x ?? 0, node.y ?? 0, node.radius + 3 / Math.max(0.6, Math.sqrt(view.k)), 0, Math.PI * 2);
      context.stroke();
    }
  }

  // Noms : quand on s'approche, et toujours pour le point survolé, ses voisins, le départ et les résultats.
  const fontSize = 12 / view.k;
  context.font = `500 ${fontSize}px Inter, system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  for (const node of simNodes) {
    const important = node === focus || node.data.id === props.rootId || (focus !== null && near!.has(node.data.id)) || (props.matches !== null && found(node));
    if (!important && (!props.labels || view.k < 0.75)) continue;
    if (!lit(node) || !found(node)) continue;
    const label = node.data.key ? `${node.data.key} ${node.data.title}` : node.data.title;
    const text = label.length > 42 ? `${label.slice(0, 41)}…` : label;
    const y = (node.y ?? 0) + node.radius + 3 / view.k;
    context.globalAlpha = important || view.k >= 1 ? 1 : Math.min(1, (view.k - 0.75) * 4);
    context.lineWidth = 3 / view.k;
    context.strokeStyle = colors.panel;
    context.strokeText(text, node.x ?? 0, y);
    context.fillStyle = node === focus ? colors.text : colors.muted;
    context.fillText(text, node.x ?? 0, y);
  }
  context.restore();
  context.globalAlpha = 1;
}

/** Petite flèche vers la cible : qui cite qui. */
function arrow(context: CanvasRenderingContext2D, source: SimNode, target: SimNode): void {
  const dx = (target.x ?? 0) - (source.x ?? 0);
  const dy = (target.y ?? 0) - (source.y ?? 0);
  const length = Math.hypot(dx, dy);
  if (length < target.radius * 2) return;
  const ux = dx / length;
  const uy = dy / length;
  const tipX = (target.x ?? 0) - ux * (target.radius + 2);
  const tipY = (target.y ?? 0) - uy * (target.radius + 2);
  const head = 7 / Math.max(0.6, Math.sqrt(view.k));
  context.fillStyle = colors.accent;
  context.beginPath();
  context.moveTo(tipX, tipY);
  context.lineTo(tipX - ux * head - uy * head * 0.5, tipY - uy * head + ux * head * 0.5);
  context.lineTo(tipX - ux * head + uy * head * 0.5, tipY - uy * head - ux * head * 0.5);
  context.closePath();
  context.fill();
}

// --- Interaction ------------------------------------------------------------------------------------------------------

const toGraph = (event: PointerEvent | MouseEvent | WheelEvent) => {
  const box = canvas.value!.getBoundingClientRect();
  return { sx: event.clientX - box.left, sy: event.clientY - box.top, x: (event.clientX - box.left - view.x) / view.k, y: (event.clientY - box.top - view.y) / view.k };
};

function nodeAt(x: number, y: number): SimNode | null {
  let best: SimNode | null = null;
  let bestDistance = Infinity;
  const slack = 4 / view.k;
  for (const node of simNodes) {
    const distance = Math.hypot((node.x ?? 0) - x, (node.y ?? 0) - y);
    if (distance <= node.radius + slack && distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

let drag: { node: SimNode | null; startX: number; startY: number; viewX: number; viewY: number; moved: boolean } | null = null;

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const point = toGraph(event);
  const node = nodeAt(point.x, point.y);
  drag = { node, startX: event.clientX, startY: event.clientY, viewX: view.x, viewY: view.y, moved: false };
  canvas.value?.setPointerCapture(event.pointerId);
  if (node) {
    node.fx = node.x;
    node.fy = node.y;
  }
}

function onPointerMove(event: PointerEvent): void {
  const point = toGraph(event);
  if (drag) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 3) drag.moved = true;
    if (!drag.moved) return;
    touched = true;
    tip.value = null;
    if (drag.node) {
      drag.node.fx = point.x;
      drag.node.fy = point.y;
      simulation?.alphaTarget(0.25).restart();
    } else {
      view.x = drag.viewX + event.clientX - drag.startX;
      view.y = drag.viewY + event.clientY - drag.startY;
    }
    schedule();
    return;
  }
  const node = nodeAt(point.x, point.y);
  if (node !== hovered.value) {
    hovered.value = node;
    schedule();
  }
  tip.value = node ? { x: point.sx, y: point.sy, node: node.data } : null;
}

function onPointerUp(event: PointerEvent): void {
  if (!drag) return;
  const { node, moved } = drag;
  drag = null;
  if (node) {
    node.fx = null;
    node.fy = null;
    simulation?.alphaTarget(0);
    if (!moved) emit('open', node.data, event.ctrlKey || event.metaKey || event.shiftKey);
  }
}

function onLeave(): void {
  if (drag) return;
  hovered.value = null;
  tip.value = null;
  schedule();
}

function onWheel(event: WheelEvent): void {
  event.preventDefault();
  touched = true;
  const point = toGraph(event);
  const k = Math.min(6, Math.max(0.05, view.k * Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015))));
  view.x = point.sx - point.x * k;
  view.y = point.sy - point.y * k;
  view.k = k;
  schedule();
}

function onContextMenu(event: MouseEvent): void {
  const point = toGraph(event);
  const node = nodeAt(point.x, point.y);
  if (!node) return;
  event.preventDefault();
  emit('focus', node.data);
}

function zoomBy(factor: number): void {
  touched = true;
  const cx = size.width / 2;
  const cy = size.height / 2;
  const k = Math.min(6, Math.max(0.05, view.k * factor));
  view.x = cx - ((cx - view.x) / view.k) * k;
  view.y = cy - ((cy - view.y) / view.k) * k;
  view.k = k;
  schedule();
}

/** Réveille la disposition (bouton « Réorganiser »). */
function shake(): void {
  touched = false;
  simulation?.alpha(0.8).restart();
}

defineExpose({ fit, zoomBy, shake });

// --- Cycle de vie -----------------------------------------------------------------------------------------------------

let resizer: ResizeObserver | null = null;
let themeWatcher: MutationObserver | null = null;

function resize(): void {
  const element = canvas.value;
  const box = host.value?.getBoundingClientRect();
  if (!element || !box) return;
  const ratio = window.devicePixelRatio || 1;
  size = { width: box.width, height: box.height };
  element.width = Math.round(box.width * ratio);
  element.height = Math.round(box.height * ratio);
  element.style.width = `${box.width}px`;
  element.style.height = `${box.height}px`;
  if (!touched) fit(false);
  schedule();
}

onMounted(() => {
  readColors();
  resizer = new ResizeObserver(resize);
  if (host.value) resizer.observe(host.value);
  // Thème clair ou sombre changé pendant que le graphe est ouvert.
  themeWatcher = new MutationObserver(readColors);
  themeWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  build();
});

watch(
  () => [props.nodes, props.edges],
  () => build(),
);
watch(
  () => [props.matches, props.labels, props.rootId],
  () => schedule(),
);

onBeforeUnmount(() => {
  simulation?.stop();
  resizer?.disconnect();
  themeWatcher?.disconnect();
  if (frame) cancelAnimationFrame(frame);
});
</script>

<template>
  <div ref="host" class="graph-host">
    <canvas
      ref="canvas"
      class="graph-canvas"
      :class="{ pointing: hovered !== null }"
      role="img"
      :aria-label="$t('Graphe : {n} élément, {m} lien|Graphe : {n} éléments, {m} liens', { n: nodes.length, m: edges.length })"
      data-test="graph-canvas"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @pointerleave="onLeave"
      @wheel="onWheel"
      @dblclick="fit()"
      @contextmenu="onContextMenu"
    ></canvas>
    <div v-if="tip" class="tip" :style="{ left: `${tip.x + 14}px`, top: `${tip.y + 14}px` }">
      <span class="tip-kind" :class="tip.node.kind"></span>
      <strong>{{ tip.node.key ? `${tip.node.key} · ` : '' }}{{ tip.node.title }}</strong>
      <span class="muted">{{ tip.node.group }}</span>
    </div>
  </div>
</template>

<style scoped>
.graph-host {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.graph-canvas {
  display: block;
  touch-action: none;
  cursor: grab;
}
.graph-canvas:active {
  cursor: grabbing;
}
.graph-canvas.pointing {
  cursor: pointer;
}
.tip {
  position: absolute;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  max-width: 22rem;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--fb-border);
  border-radius: 8px;
  background: var(--fb-panel);
  box-shadow: var(--fb-shadow);
  font-size: 0.8rem;
  pointer-events: none;
}
.tip strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tip-kind {
  display: none;
}
</style>
