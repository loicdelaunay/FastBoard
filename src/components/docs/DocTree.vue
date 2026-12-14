<script setup lang="ts">
import { graphMenuItem } from '@/composables/useGraphView';
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import Button from 'primevue/button';
import ContextMenu from 'primevue/contextmenu';
import IconField from 'primevue/iconfield';
import InputIcon from 'primevue/inputicon';
import InputText from 'primevue/inputtext';
import Popover from 'primevue/popover';
import ToggleSwitch from 'primevue/toggleswitch';
import type { MenuItem } from 'primevue/menuitem';
import { DOC_DEFAULT_ATTACHMENT_FOLDER, DOC_DEFAULT_IMAGE_FOLDER, docBaseName, docFileIcon, docParent, docTitle, hiddenDocFolders, inHiddenDocFolder, normalizeDocPath, type DocNodeDTO } from '@shared/docs';
import { useDocsStore } from '@/stores/docs';
import { matchesQuery } from '@/utils/search';
import { folderIcon, folderIconStyle } from '@/utils/docFolders';

import { t } from '@/i18n';
/**
 * Arbre d'un espace : dossiers, notes et images. Un clic sélectionne un élément (et ouvre un fichier) ; comme dans un
 * explorateur de fichiers, Ctrl (Cmd) + clic ajoute ou retire un élément de la sélection, Maj + clic sélectionne une
 * plage, et Maj + flèches l'étend au clavier. Le clic du milieu ouvre un fichier dans un nouvel onglet. Clic droit pour
 * agir (sur toute la sélection), glisser pour déplacer. En bas, les modèles de notes de l'espace.
 */
const props = defineProps<{ nodes: DocNodeDTO[]; templates: DocNodeDTO[]; selectedId: number | null; editable: boolean; spaceId: number }>();
const emit = defineEmits<{
  open: [node: DocNodeDTO, newTab: boolean];
  create: [kind: 'folder' | 'markdown' | 'template', folder: string];
  /** Nouvelle note d'après ce modèle. */
  useTemplate: [template: DocNodeDTO, folder: string];
  /** Nouveau modèle d'après cette note. */
  saveAsTemplate: [node: DocNodeDTO];
  rename: [node: DocNodeDTO];
  remove: [node: DocNodeDTO];
  /** Plusieurs éléments à mettre à la corbeille (le contenu d'un dossier choisi n'est pas répété). */
  removeMany: [nodes: DocNodeDTO[]];
  move: [node: DocNodeDTO, folder: string];
  /** Vers un autre espace (le contenu d'un dossier choisi n'est pas répété). */
  moveTo: [nodes: DocNodeDTO[]];
  /** `null` : tout l'espace. */
  export: [node: DocNodeDTO | null];
  /** Une note (ou un modèle) en PDF. */
  exportPdf: [node: DocNodeDTO];
  import: [node: DocNodeDTO | null];
  info: [node: DocNodeDTO];
  memo: [node: DocNodeDTO];
  /** Icône et couleur d'un dossier. */
  style: [node: DocNodeDTO];
  /** Masque la colonne des fichiers. */
  collapse: [];
}>();

const store = useDocsStore();

interface Row {
  node: DocNodeDTO;
  depth: number;
  open: boolean;
  /** Résultat du filtre en liste à plat : son dossier s'affiche à côté du nom. */
  flat?: boolean;
}

const search = ref('');
const query = computed(() => search.value.trim());

// --- Réglages du filtre (menu ⋯ à droite du champ), retenus sur l'appareil ---
interface FilterOptions {
  /** Les dossiers se filtrent aussi : un dossier qui correspond s'affiche avec tout son contenu. */
  folders: boolean;
  /** Les résultats restent rangés dans leurs dossiers ; sinon, une liste à plat. */
  tree: boolean;
}
const FILTER_KEY = 'fb.docs.filter';
const FILTER_DEFAULTS: FilterOptions = { folders: true, tree: true };
function storedFilter(): FilterOptions {
  try {
    const stored = JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}') as Partial<FilterOptions>;
    return { folders: stored.folders !== false, tree: stored.tree !== false };
  } catch {
    return { ...FILTER_DEFAULTS };
  }
}
const filterOptions = ref<FilterOptions>(storedFilter());
watch(
  filterOptions,
  (options) => {
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(options));
    } catch {
      // Stockage indisponible : le réglage vaut pour cette page seulement.
    }
  },
  { deep: true },
);
// --- Dossiers masqués (menu ⋯ et clic droit d'un dossier), retenus sur l'appareil pour chaque espace ---
interface HiddenOptions {
  /** Le dossier des images (celui de l'espace, ou du site). */
  images: boolean;
  /** Le dossier des pièces jointes. */
  attachments: boolean;
  /** Noms (tous les dossiers de ce nom) ou chemins (`Archives/2023`) ajoutés à la main. */
  folders: string[];
}
const HIDDEN_MAX = 50;
const hiddenKey = computed(() => `fb.docs.hidden.${props.spaceId}`);
const hiddenOptions = ref<HiddenOptions>({ images: false, attachments: false, folders: [] });
function loadHidden(): void {
  try {
    const stored = JSON.parse(localStorage.getItem(hiddenKey.value) ?? '{}') as Partial<HiddenOptions>;
    const folders = Array.isArray(stored.folders) ? stored.folders.filter((entry): entry is string => typeof entry === 'string').slice(0, HIDDEN_MAX) : [];
    hiddenOptions.value = { images: stored.images === true, attachments: stored.attachments === true, folders };
  } catch {
    hiddenOptions.value = { images: false, attachments: false, folders: [] };
  }
}
watch(hiddenKey, loadHidden, { immediate: true });
watch(
  hiddenOptions,
  (options) => {
    try {
      localStorage.setItem(hiddenKey.value, JSON.stringify(options));
    } catch {
      // Stockage indisponible : le réglage vaut pour cette page seulement.
    }
  },
  { deep: true },
);
const imageFolder = computed(() => store.space?.imageFolder ?? store.space?.defaultImageFolder ?? DOC_DEFAULT_IMAGE_FOLDER);
const attachmentFolder = computed(() => store.space?.attachmentFolder ?? store.space?.defaultAttachmentFolder ?? DOC_DEFAULT_ATTACHMENT_FOLDER);
const hiddenRules = computed(() => [...(hiddenOptions.value.images ? [imageFolder.value] : []), ...(hiddenOptions.value.attachments ? [attachmentFolder.value] : []), ...hiddenOptions.value.folders]);
/** Chemins des dossiers masqués de l'espace. */
const hiddenFolders = computed(() => hiddenDocFolders(props.nodes.filter((node) => node.kind === 'folder').map((node) => node.path), hiddenRules.value));
/** Ce que montre l'arbre : tout, sauf les dossiers masqués et leur contenu. */
const visibleNodes = computed(() => (hiddenFolders.value.size ? props.nodes.filter((node) => !inHiddenDocFolder(node.path, hiddenFolders.value)) : props.nodes));
const newHidden = ref('');
/** Noms et chemins des dossiers de l'espace, proposés en tapant. */
const folderSuggestions = computed(() => [...new Set(props.nodes.filter((node) => node.kind === 'folder').flatMap((node) => [docBaseName(node.path), node.path]))].sort((a, b) => a.localeCompare(b)));

function addHidden(raw: string): void {
  const rule = normalizeDocPath(raw);
  if (!rule) return;
  newHidden.value = '';
  if (hiddenOptions.value.folders.some((entry) => entry.toLowerCase() === rule.toLowerCase()) || hiddenOptions.value.folders.length >= HIDDEN_MAX) return;
  hiddenOptions.value.folders = [...hiddenOptions.value.folders, rule];
}
function removeHidden(index: number): void {
  hiddenOptions.value.folders = hiddenOptions.value.folders.filter((_, position) => position !== index);
}

const filterChanged = computed(() => filterOptions.value.folders !== FILTER_DEFAULTS.folders || filterOptions.value.tree !== FILTER_DEFAULTS.tree || hiddenRules.value.length > 0);
const filterPanel = ref<InstanceType<typeof Popover> | null>(null);
/** Pendant un filtre, les dossiers se replient à part (tous ouverts au départ), sans toucher à l'état retenu de l'arbre. */
const filterClosed = ref(new Set<number>());
watch(query, () => (filterClosed.value = new Set()));
const storageKey = computed(() => `fb.docs.closed.${props.spaceId}`);
const closed = ref(new Set<number>());
/** Éléments sélectionnés (dossiers et fichiers) : un seul après un clic simple, plusieurs avec Ctrl ou Maj. */
const selection = ref(new Set<number>());
/** Point de départ d'une sélection avec Maj, et dernier élément choisi. */
const anchorId = ref<number | null>(null);

function loadClosed(): void {
  try {
    closed.value = new Set(JSON.parse(localStorage.getItem(storageKey.value) ?? '[]') as number[]);
  } catch {
    closed.value = new Set();
  }
}
watch(storageKey, loadClosed, { immediate: true });

function saveClosed(): void {
  try {
    localStorage.setItem(storageKey.value, JSON.stringify([...closed.value]));
  } catch {
    // Stockage indisponible : l'état vaut pour cette page seulement.
  }
}

function toggle(node: DocNodeDTO, open?: boolean): void {
  if (query.value) {
    const next = new Set(filterClosed.value);
    if (open ?? next.has(node.id)) next.delete(node.id);
    else next.add(node.id);
    filterClosed.value = next;
    return;
  }
  open ??= closed.value.has(node.id);
  const next = new Set(closed.value);
  if (open) next.delete(node.id);
  else next.add(node.id);
  closed.value = next;
  saveClosed();
}

const folders = computed(() => visibleNodes.value.filter((node) => node.kind === 'folder'));
const allClosed = computed(() => folders.value.length > 0 && folders.value.every((node) => closed.value.has(node.id)));

function toggleAll(): void {
  closed.value = allClosed.value ? new Set() : new Set(folders.value.map((node) => node.id));
  saveClosed();
}

// Le fichier ouvert reste visible : ses dossiers se déplient, et la sélection d'un dossier s'efface.
watch(
  () => props.selectedId,
  (id) => {
    const node = props.nodes.find((entry) => entry.id === id);
    if (!node) return;
    // Le fichier ouvert devient la sélection : jamais un fichier et un dossier choisis chacun de leur côté.
    if (!selection.value.has(node.id) || selection.value.size > 1) selection.value = new Set([node.id]);
    anchorId.value = node.id;
    const next = new Set(closed.value);
    let changed = false;
    for (let parent = docParent(node.path); parent; parent = docParent(parent)) {
      const folder = props.nodes.find((entry) => entry.path === parent);
      if (folder && next.delete(folder.id)) changed = true;
    }
    if (changed) {
      closed.value = next;
      saveClosed();
    }
  },
  { immediate: true },
);

/**
 * Ce que retient le filtre. Avec « Filtrer aussi les dossiers », tout ce dont le chemin correspond : un dossier trouvé
 * vient avec tout son contenu (le chemin de ses fichiers le contient). Sinon, les fichiers dont le nom correspond.
 */
const matched = computed<DocNodeDTO[] | null>(() => {
  const text = query.value;
  if (!text) return null;
  return filterOptions.value.folders
    ? visibleNodes.value.filter((node) => matchesQuery(text, [node.path]))
    : visibleNodes.value.filter((node) => node.kind !== 'folder' && matchesQuery(text, [docBaseName(node.path)]));
});

const rank = (node: DocNodeDTO) => (node.kind === 'folder' ? 0 : 1);
const byName = (a: DocNodeDTO, b: DocNodeDTO) => rank(a) - rank(b) || a.path.localeCompare(b.path, undefined, { sensitivity: 'base' });

/**
 * Dossiers d'abord, puis fichiers, chacun par ordre alphabétique, à chaque niveau. Pendant un filtre, l'arbre ne garde
 * que les résultats et les dossiers qui y mènent, tous ouverts ; ou, au choix, la liste à plat des résultats.
 */
const rows = computed<Row[]>(() => {
  const found = matched.value;
  if (found && !filterOptions.value.tree) return [...found].sort(byName).map((node) => ({ node, depth: 0, open: false, flat: true }));
  let shown: Set<number> | null = null;
  if (found) {
    const byPath = new Map(visibleNodes.value.map((node) => [node.path, node]));
    shown = new Set(found.map((node) => node.id));
    for (const node of found) {
      for (let parent = docParent(node.path); parent; parent = docParent(parent)) {
        const folder = byPath.get(parent);
        if (!folder || shown.has(folder.id)) break;
        shown.add(folder.id);
      }
    }
  }
  const children = new Map<string, DocNodeDTO[]>();
  for (const node of visibleNodes.value) {
    if (shown && !shown.has(node.id)) continue;
    const parent = docParent(node.path);
    children.set(parent, [...(children.get(parent) ?? []), node]);
  }
  const folded = shown ? filterClosed.value : closed.value;
  const list: Row[] = [];
  const walk = (folder: string, depth: number): void => {
    const entries = [...(children.get(folder) ?? [])].sort(byName);
    for (const node of entries) {
      const open = !folded.has(node.id);
      list.push({ node, depth, open });
      if (node.kind === 'folder' && open) walk(node.path, depth + 1);
    }
  };
  walk('', 0);
  return list;
});

/** Retrait d'un niveau : la largeur du chevron et de l'espace qui le suit, pour que les enfants s'alignent sous l'icône du dossier. */
const INDENT_REM = 1.3;
const indent = (depth: number): string => `${0.2 + depth * INDENT_REM}rem`;

// --- Dossiers collants : en faisant défiler, les dossiers ouverts du fichier en haut de la liste y restent (façon VS Code) ---
const list = ref<HTMLElement | null>(null);
const stuck = ref<Row[]>([]);
let stickFrame = 0;

/** Dossiers ouverts (de la liste) qui contiennent la ligne `index`, du plus haut au plus proche. */
function ancestorsOf(index: number): Row[] {
  const row = rows.value[index];
  if (!row) return [];
  const result: Row[] = [];
  let depth = row.depth;
  for (let cursor = index - 1; cursor >= 0 && depth > 0; cursor -= 1) {
    const candidate = rows.value[cursor]!;
    if (candidate.node.kind === 'folder' && candidate.depth < depth) {
      result.unshift(candidate);
      depth = candidate.depth;
    }
  }
  return result;
}

function updateStuck(): void {
  stickFrame = 0;
  const element = list.value;
  if (!element || (query.value && !filterOptions.value.tree)) {
    stuck.value = [];
    return;
  }
  const items = [...element.querySelectorAll<HTMLElement>(':scope > .row')];
  const height = items[0]?.offsetHeight ?? 0;
  if (!height || element.scrollTop <= 0) {
    stuck.value = [];
    return;
  }
  // La ligne qui passe sous les dossiers collés ; deux passes, car leur nombre change la hauteur qu'ils couvrent.
  let ancestors: Row[] = [];
  for (let pass = 0; pass < 2; pass += 1) {
    const edge = element.scrollTop + ancestors.length * height;
    const index = Math.max(0, items.findIndex((item) => item.offsetTop + item.offsetHeight > edge));
    ancestors = ancestorsOf(index).filter((row) => {
      const item = items[rows.value.indexOf(row)];
      return item !== undefined && item.offsetTop < element.scrollTop + ancestors.length * height;
    });
  }
  stuck.value = ancestors;
}

function onListScroll(): void {
  if (memoTip.value) memoTip.value = null;
  if (!stickFrame) stickFrame = requestAnimationFrame(updateStuck);
}

/** Un dossier collé ramène la liste jusqu'à lui. */
function revealRow(row: Row): void {
  const element = list.value;
  const index = rows.value.indexOf(row);
  const item = element?.querySelectorAll<HTMLElement>(':scope > .row')[index];
  if (element && item) element.scrollTo({ top: Math.max(0, item.offsetTop - ancestorsOf(index).length * item.offsetHeight), behavior: 'smooth' });
}

watch(rows, () => void nextTick(updateStuck));
onBeforeUnmount(() => cancelAnimationFrame(stickFrame));

// --- Note d'un fichier ou d'un dossier : une petite fenêtre au survol (ou au clavier), à droite de la ligne ---
const memoTip = ref<{ node: DocNodeDTO; top: number; left: number } | null>(null);
let memoShow = 0;
let memoHide = 0;
const MEMO_WIDTH = 288;

function showMemo(event: MouseEvent | FocusEvent, node: DocNodeDTO): void {
  window.clearTimeout(memoHide);
  window.clearTimeout(memoShow);
  if (!node.memo || dragged.value.length) return;
  const row = event.currentTarget as HTMLElement;
  memoShow = window.setTimeout(() => {
    const rect = row.getBoundingClientRect();
    // À droite de la ligne ; au bord de l'écran, elle passe à gauche ; jamais sous le bas de la fenêtre.
    const left = rect.right + 10 + MEMO_WIDTH > window.innerWidth ? Math.max(8, rect.left - MEMO_WIDTH - 10) : rect.right + 10;
    memoTip.value = { node, top: Math.max(8, Math.min(rect.top - 6, window.innerHeight - 220)), left };
  }, event.type === 'focus' ? 0 : 350);
}

function hideMemo(): void {
  window.clearTimeout(memoShow);
  window.clearTimeout(memoHide);
  memoHide = window.setTimeout(() => (memoTip.value = null), 160);
}

function keepMemo(): void {
  window.clearTimeout(memoHide);
}

function editMemo(node: DocNodeDTO): void {
  memoTip.value = null;
  emit('memo', node);
}

// La note d'une ligne qui change (note retirée, élément supprimé) suit ; un défilement la ferme.
watch(
  () => [props.nodes, props.templates],
  () => {
    const shown = memoTip.value;
    if (!shown) return;
    const fresh = [...props.nodes, ...props.templates].find((node) => node.id === shown.node.id);
    memoTip.value = fresh?.memo ? { ...shown, node: fresh } : null;
  },
);
onBeforeUnmount(() => {
  window.clearTimeout(memoShow);
  window.clearTimeout(memoHide);
});

const ICONS: Record<DocNodeDTO['kind'], string> = { folder: 'pi pi-folder', markdown: 'pi pi-file', image: 'pi pi-image', file: 'pi pi-paperclip', template: 'pi pi-clone' };

// --- Modèles ---
const TEMPLATES_KEY = 'fb.docs.templatesClosed';
function storedTemplatesOpen(): boolean {
  try {
    return localStorage.getItem(TEMPLATES_KEY) !== '1';
  } catch {
    return true;
  }
}
const templatesOpen = ref(storedTemplatesOpen());
watch(templatesOpen, (open) => {
  try {
    localStorage.setItem(TEMPLATES_KEY, open ? '0' : '1');
  } catch {
    // Stockage indisponible : le choix vaut pour cette page seulement.
  }
});
const shownTemplates = computed(() => props.templates.filter((node) => !query.value || matchesQuery(query.value, [node.path])));

/** Où créer une note : le dossier choisi (ou celui du fichier choisi), sinon celui du fichier ouvert. */
const currentFolder = computed(() => {
  const chosen = props.nodes.find((node) => node.id === anchorId.value && selection.value.has(node.id));
  if (chosen) return chosen.kind === 'folder' ? chosen.path : docParent(chosen.path);
  const open = props.nodes.find((node) => node.id === props.selectedId);
  return open ? docParent(open.path) : '';
});

/** Éléments sélectionnés, dans l'ordre de l'arbre. */
const selectedNodes = computed(() => props.nodes.filter((node) => selection.value.has(node.id)).sort((a, b) => a.path.localeCompare(b.path)));

/** Sans ce que contient déjà un dossier choisi : il l'emporte avec lui (corbeille, déplacement). */
function outermost(nodes: readonly DocNodeDTO[]): DocNodeDTO[] {
  const folders = nodes.filter((node) => node.kind === 'folder').map((node) => `${node.path}/`);
  return nodes.filter((node) => !folders.some((folder) => node.path.startsWith(folder)));
}

/** Lignes visibles de `from` à `to`, dans un sens ou dans l'autre. */
function rangeIds(from: number, to: number): number[] {
  const ids = rows.value.map((row) => row.node.id);
  const start = ids.indexOf(from);
  const end = ids.indexOf(to);
  if (start < 0 || end < 0) return [to];
  return ids.slice(Math.min(start, end), Math.max(start, end) + 1);
}

function select(row: Row, event: MouseEvent | KeyboardEvent): void {
  const id = row.node.id;
  if (event.shiftKey && anchorId.value !== null) {
    selection.value = new Set(rangeIds(anchorId.value, id));
    return;
  }
  if (event.ctrlKey || event.metaKey) {
    const next = new Set(selection.value);
    if (next.has(id) && next.size > 1) next.delete(id);
    else next.add(id);
    selection.value = next;
    anchorId.value = id;
    return;
  }
  selection.value = new Set([id]);
  anchorId.value = id;
  if (row.node.kind !== 'folder') emit('open', row.node, false);
}

function focusRow(id: number): void {
  list.value?.querySelector<HTMLElement>(`[data-node="${id}"]`)?.focus();
}

function onKey(row: Row, event: KeyboardEvent): void {
  const index = rows.value.findIndex((entry) => entry.node.id === row.node.id);
  const mod = event.ctrlKey || event.metaKey;
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const next = rows.value[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    focusRow(next.node.id);
    if (event.shiftKey) {
      anchorId.value ??= row.node.id;
      selection.value = new Set(rangeIds(anchorId.value, next.node.id));
    } else {
      selection.value = new Set([next.node.id]);
      anchorId.value = next.node.id;
    }
  } else if (mod && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    selection.value = new Set(rows.value.map((entry) => entry.node.id));
  } else if ((event.key === 'Delete' || event.key === 'Backspace') && props.editable && selectedNodes.value.length) {
    event.preventDefault();
    removeSelection();
  } else if (event.key === 'Escape') {
    selection.value = new Set(props.selectedId ? [props.selectedId] : []);
  } else if (row.node.kind === 'folder' && event.key === 'ArrowRight') toggle(row.node, true);
  else if (row.node.kind === 'folder' && event.key === 'ArrowLeft') toggle(row.node, false);
}

function removeSelection(): void {
  const nodes = outermost(selectedNodes.value);
  if (nodes.length === 1) emit('remove', nodes[0]!);
  else if (nodes.length) emit('removeMany', nodes);
}

// --- Menu ---
const menu = ref<InstanceType<typeof ContextMenu> | null>(null);
const target = ref<DocNodeDTO | null>(null);
const menuItems = computed<MenuItem[]>(() => {
  const node = target.value;
  if (node?.kind === 'template') return templateMenu(node);
  // Clic droit sur une sélection de plusieurs éléments : ce qui vaut pour tous.
  if (node && selection.value.size > 1 && selection.value.has(node.id)) {
    const chosen = selectedNodes.value;
    const files = chosen.filter((entry) => entry.kind !== 'folder');
    return [
      { label: t('{n} élément sélectionné|{n} éléments sélectionnés', { n: chosen.length }), disabled: true },
      { separator: true },
      ...(files.length ? [{ label: t('Ouvrir dans des onglets'), icon: 'pi pi-clone', command: () => files.forEach((file) => emit('open', file, true)) }] : []),
      ...(props.editable
        ? [
            { label: t('Déplacer vers…'), icon: 'pi pi-arrow-up-right', command: () => emit('moveTo', outermost(selectedNodes.value)) },
            { label: t('Supprimer la sélection'), icon: 'pi pi-trash', command: removeSelection },
          ]
        : []),
      { label: t('Désélectionner'), icon: 'pi pi-times', command: () => (selection.value = new Set()) },
    ];
  }
  const folder = node ? (node.kind === 'folder' ? node.path : docParent(node.path)) : '';
  const transfer: Record<'space' | Exclude<DocNodeDTO['kind'], 'template'>, { out: string; in: string }> = {
    space: { out: t('Exporter l’espace en ZIP'), in: t('Importer un .md, un fichier ou un ZIP') },
    folder: { out: t('Exporter le dossier en ZIP'), in: t('Importer un .md, un fichier ou un ZIP ici') },
    markdown: { out: t('Exporter en .md'), in: t('Importer un .md') },
    image: { out: t('Exporter l’image'), in: t('Remplacer l’image…') },
    file: { out: t('Télécharger'), in: t('Remplacer le fichier…') },
  };
  const labels = transfer[node?.kind ?? 'space'];
  const file = node && node.kind !== 'folder' ? node : null;
  const opening: MenuItem[] = file
    ? [
        { label: t('Ouvrir'), icon: 'pi pi-file', command: () => emit('open', file, false) },
        { label: t('Ouvrir dans un nouvel onglet'), icon: 'pi pi-clone', command: () => emit('open', file, true) },
        store.bookmarked.has(file.id)
          ? { label: t('Retirer des favoris'), icon: 'pi pi-star-fill', command: () => void store.toggleBookmark(file.id) }
          : { label: t('Ajouter aux favoris'), icon: 'pi pi-star', command: () => void store.toggleBookmark(file.id) },
        { separator: true },
      ]
    : [];
  const write: MenuItem[] = props.editable
    ? [
        { label: t('Nouvelle note'), icon: 'pi pi-file-plus', command: () => emit('create', 'markdown', folder) },
        { label: t('Nouveau dossier'), icon: 'pi pi-folder-plus', command: () => emit('create', 'folder', folder) },
        ...(node
          ? [
              { label: t('Renommer'), icon: 'pi pi-pencil', command: () => emit('rename', node) },
              { label: t('Déplacer vers…'), icon: 'pi pi-arrow-up-right', command: () => emit('moveTo', [node]) },
            ]
          : []),
        ...(node?.kind === 'folder' ? [{ label: t('Icône et couleur…'), icon: 'pi pi-palette', command: () => emit('style', node) }] : []),
        ...(node?.kind === 'markdown' ? [{ label: t('Enregistrer comme modèle'), icon: 'pi pi-clone', command: () => emit('saveAsTemplate', node) }] : []),
        { separator: true },
      ]
    : [];
  const graph: MenuItem[] =
    node?.kind === 'markdown'
      ? [graphMenuItem('doc', node.id, docTitle(node.path))]
      : store.space && (!node || node.kind === 'folder')
        ? [graphMenuItem('docSpace', store.space.id, store.space.name)]
        : [];
  const about: MenuItem[] = node
    ? [
        ...graph,
        { label: t('Infos'), icon: 'pi pi-info-circle', command: () => emit('info', node) },
        ...(node.kind === 'folder' ? [{ label: t('Masquer dans l’arbre'), icon: 'pi pi-eye-slash', command: () => addHidden(node.path) }] : []),
        ...(props.editable ? [{ label: node.memo ? t('Modifier la note') : t('Ajouter une note'), icon: 'pi pi-comment', command: () => emit('memo', node) }] : []),
        { separator: true },
      ]
    : [];
  return [
    ...opening,
    ...write,
    ...(node ? [] : [...graph, { separator: true }]),
    ...about,
    { label: labels.out, icon: 'pi pi-download', command: () => emit('export', node) },
    ...(node?.kind === 'markdown' ? [{ label: t('Exporter en PDF'), icon: 'pi pi-file-pdf', command: () => emit('exportPdf', node) }] : []),
    ...(props.editable ? [{ label: labels.in, icon: node?.kind === 'image' ? 'pi pi-sync' : 'pi pi-upload', command: () => emit('import', node) }] : []),
    ...(props.editable && node ? [{ separator: true }, { label: t('Supprimer'), icon: 'pi pi-trash', command: () => emit('remove', node) }] : []),
  ];
});

function templateMenu(node: DocNodeDTO): MenuItem[] {
  return [
    { label: t('Modifier le modèle'), icon: 'pi pi-pencil', command: () => emit('open', node, false) },
    ...(props.editable
      ? [
          { label: t('Nouvelle note depuis ce modèle'), icon: 'pi pi-file-plus', command: () => emit('useTemplate', node, currentFolder.value) },
          { label: t('Renommer'), icon: 'pi pi-tag', command: () => emit('rename', node) },
          { label: t('Déplacer vers…'), icon: 'pi pi-arrow-up-right', command: () => emit('moveTo', [node]) },
        ]
      : []),
    { separator: true },
    { label: t('Infos'), icon: 'pi pi-info-circle', command: () => emit('info', node) },
    ...(props.editable ? [{ label: node.memo ? t('Modifier la note') : t('Ajouter une note'), icon: 'pi pi-comment', command: () => emit('memo', node) }] : []),
    { label: t('Exporter en .md'), icon: 'pi pi-download', command: () => emit('export', node) },
    { label: t('Exporter en PDF'), icon: 'pi pi-file-pdf', command: () => emit('exportPdf', node) },
    ...(props.editable ? [{ separator: true }, { label: t('Supprimer'), icon: 'pi pi-trash', command: () => emit('remove', node) }] : []),
  ];
}

function openMenu(event: MouseEvent, node: DocNodeDTO | null): void {
  event.preventDefault();
  event.stopPropagation();
  target.value = node;
  // Un clic droit hors de la sélection la remplace, comme dans un explorateur de fichiers.
  if (node && node.kind !== 'template' && !selection.value.has(node.id)) {
    selection.value = new Set([node.id]);
    anchorId.value = node.id;
  }
  menu.value?.show(event);
}

// --- Glisser-déposer : l'élément glissé, ou toute la sélection s'il en fait partie ---
const dragged = ref<DocNodeDTO[]>([]);
const over = ref<string | null>(null);

function startDrag(node: DocNodeDTO): void {
  if (selection.value.has(node.id) && selection.value.size > 1) dragged.value = outermost(selectedNodes.value);
  else {
    selection.value = new Set([node.id]);
    anchorId.value = node.id;
    dragged.value = [node];
  }
}

function canDrop(folder: string): boolean {
  const nodes = dragged.value;
  if (!nodes.length) return false;
  return nodes.some((node) => docParent(node.path) !== folder) && nodes.every((node) => node.kind !== 'folder' || (folder !== node.path && !folder.startsWith(`${node.path}/`)));
}

function dropOn(folder: string): void {
  const nodes = dragged.value;
  over.value = null;
  dragged.value = [];
  for (const node of nodes) if (docParent(node.path) !== folder) emit('move', node, folder);
}
</script>

<template>
  <div class="doc-tree" :class="{ dropping: over === '' }" @contextmenu="openMenu($event, null)" @dragover.prevent="canDrop('') && (over = '')" @dragleave.self="over = null" @drop.prevent="canDrop('') && dropOn('')">
    <div class="tools">
      <Button v-if="editable" v-tooltip.bottom="$t('Nouvelle note')" icon="pi pi-file-plus" text rounded size="small" severity="secondary" :aria-label="$t('Nouvelle note')" @click="emit('create', 'markdown', currentFolder)" />
      <Button v-if="editable" v-tooltip.bottom="$t('Nouveau dossier')" icon="pi pi-folder-plus" text rounded size="small" severity="secondary" :aria-label="$t('Nouveau dossier')" @click="emit('create', 'folder', currentFolder)" />
      <Button
        v-if="folders.length"
        v-tooltip.bottom="allClosed ? $t('Tout déplier') : $t('Tout replier')"
        :icon="allClosed ? 'pi pi-angle-double-down' : 'pi pi-angle-double-up'"
        text
        rounded
        size="small"
        severity="secondary"
        :aria-label="allClosed ? $t('Tout déplier') : $t('Tout replier')"
        @click="toggleAll"
      />
      <Button v-tooltip.bottom="$t('Masquer les fichiers')" icon="pi pi-angle-double-left" text rounded size="small" severity="secondary" class="collapse" :aria-label="$t('Masquer les fichiers')" @click="emit('collapse')" />
    </div>
    <div class="filter">
      <IconField class="filter-field">
        <InputIcon class="pi pi-search" />
        <InputText v-model="search" size="small" :placeholder="$t('Filtrer…')" :aria-label="$t('Filtrer les fichiers')" fluid />
      </IconField>
      <Button
        v-tooltip.bottom="$t('Réglages du filtre')"
        icon="pi pi-ellipsis-v"
        text
        rounded
        size="small"
        :severity="filterChanged ? undefined : 'secondary'"
        class="filter-more"
        :aria-label="$t('Réglages du filtre')"
        aria-haspopup="dialog"
        data-test="doc-filter-options"
        @click="filterPanel?.toggle($event)"
      />
      <Popover ref="filterPanel">
        <div class="filter-options" :aria-label="$t('Réglages du filtre')" role="group">
          <label class="filter-option">
            <ToggleSwitch v-model="filterOptions.folders" data-test="doc-filter-folders" />
            <span>
              <strong>{{ $t('Filtrer aussi les dossiers') }}</strong>
              <small class="muted">{{ $t('Un dossier dont le nom correspond s’affiche avec tous ses fichiers. Sinon, seul le nom des fichiers compte.') }}</small>
            </span>
          </label>
          <label class="filter-option">
            <ToggleSwitch v-model="filterOptions.tree" data-test="doc-filter-tree" />
            <span>
              <strong>{{ $t('Garder l’arborescence') }}</strong>
              <small class="muted">{{ $t('Les résultats restent rangés dans leurs dossiers. Sinon, une liste à plat avec le dossier de chacun.') }}</small>
            </span>
          </label>
          <div class="hidden-section" data-test="doc-hidden-folders">
            <strong class="section-title"><i class="pi pi-eye-slash"></i> {{ $t('Dossiers masqués') }}<span v-if="hiddenFolders.size" class="muted count">{{ hiddenFolders.size }}</span></strong>
            <label class="filter-option">
              <ToggleSwitch v-model="hiddenOptions.images" data-test="doc-hide-images" />
              <span>
                <strong>{{ $t('Masquer le dossier des images') }}</strong>
                <small class="muted">{{ $t('Les dossiers « {name} », où vont les images collées dans les notes (réglage de l’espace).', { name: imageFolder }) }}</small>
              </span>
            </label>
            <label class="filter-option">
              <ToggleSwitch v-model="hiddenOptions.attachments" data-test="doc-hide-attachments" />
              <span>
                <strong>{{ $t('Masquer le dossier des pièces jointes') }}</strong>
                <small class="muted">{{ $t('Les dossiers « {name} », où vont les fichiers joints aux notes (réglage de l’espace).', { name: attachmentFolder }) }}</small>
              </span>
            </label>
            <ul v-if="hiddenOptions.folders.length" class="hidden-list">
              <li v-for="(rule, index) in hiddenOptions.folders" :key="rule" class="hidden-chip">
                <i class="pi pi-folder"></i>
                <span class="truncate" :title="rule">{{ rule }}</span>
                <button type="button" class="hidden-remove" :aria-label="$t('Ne plus masquer « {name} »', { name: rule })" @click="removeHidden(index)"><i class="pi pi-times"></i></button>
              </li>
            </ul>
            <form class="hidden-add" @submit.prevent="addHidden(newHidden)">
              <InputText v-model="newHidden" size="small" fluid :list="`doc-folders-${spaceId}`" :placeholder="$t('Autre dossier à masquer…')" :aria-label="$t('Autre dossier à masquer')" data-test="doc-hide-input" />
              <datalist :id="`doc-folders-${spaceId}`">
                <option v-for="name in folderSuggestions" :key="name" :value="name"></option>
              </datalist>
              <Button type="submit" icon="pi pi-plus" size="small" severity="secondary" :disabled="!newHidden.trim()" :aria-label="$t('Masquer ce dossier')" data-test="doc-hide-add" />
            </form>
            <small class="muted hint">{{ $t('Un nom masque tous les dossiers de ce nom ; un chemin (« Archives/2023 ») celui-là seulement. Retenu sur cet appareil pour cet espace ; les notes restent accessibles par leurs liens et la recherche générale.') }}</small>
          </div>
        </div>
      </Popover>
    </div>

    <ul ref="list" class="list" role="tree" aria-multiselectable="true" :aria-label="$t('Fichiers de l’espace')" @scroll.passive="onListScroll">
      <li v-if="stuck.length" class="sticky" role="presentation">
        <div class="sticky-rows">
          <div
            v-for="row in stuck"
            :key="row.node.id"
            class="sticky-row"
            :class="{ chosen: selection.has(row.node.id) }"
            :style="{ paddingLeft: indent(row.depth) }"
            :title="row.node.path"
            @click="revealRow(row)"
          >
            <button type="button" class="chevron" tabindex="-1" :aria-label="$t('Replier')" @click.stop="toggle(row.node)"><i class="pi pi-chevron-down"></i></button>
            <i :class="folderIcon(row.node, true)" :style="folderIconStyle(row.node)" class="kind folder"></i>
            <span class="name truncate">{{ docBaseName(row.node.path) }}</span>
          </div>
        </div>
      </li>
      <li
        v-for="row in rows"
        :key="row.node.id"
        class="row"
        role="treeitem"
        :aria-expanded="row.node.kind === 'folder' ? row.open : undefined"
        :aria-selected="selection.has(row.node.id)"
        :data-node="row.node.id"
        :class="{ selected: selection.has(row.node.id), dropping: over === row.node.path }"
        :style="{ paddingLeft: indent(row.depth) }"
        :draggable="editable"
        :title="row.node.memo ? undefined : row.node.path"
        :aria-describedby="memoTip?.node.id === row.node.id ? 'doc-memo-tip' : undefined"
        tabindex="0"
        @mouseenter="showMemo($event, row.node)"
        @mouseleave="hideMemo"
        @focus="showMemo($event, row.node)"
        @blur="hideMemo"
        @click="memoTip = null; select(row, $event)"
        @dblclick="row.node.kind === 'folder' && toggle(row.node)"
        @auxclick.prevent="$event.button === 1 && row.node.kind !== 'folder' && emit('open', row.node, true)"
        @keydown.enter="select(row, $event)"
        @keydown="onKey(row, $event)"
        @contextmenu="openMenu($event, row.node)"
        @dragstart="startDrag(row.node)"
        @dragend="(dragged = []), (over = null)"
        @dragover.prevent.stop="row.node.kind === 'folder' && canDrop(row.node.path) && (over = row.node.path)"
        @drop.prevent.stop="row.node.kind === 'folder' ? canDrop(row.node.path) && dropOn(row.node.path) : undefined"
      >
        <button v-if="row.node.kind === 'folder' && !row.flat" type="button" class="chevron" tabindex="-1" :aria-label="row.open ? $t('Replier') : $t('Déplier')" @click.stop="toggle(row.node)">
          <i class="pi" :class="row.open ? 'pi-chevron-down' : 'pi-chevron-right'"></i>
        </button>
        <i :class="[row.node.kind === 'folder' ? folderIcon(row.node, row.open) : row.node.kind === 'file' ? docFileIcon(row.node.path) : ICONS[row.node.kind], row.node.kind]" :style="row.node.kind === 'folder' ? folderIconStyle(row.node) : undefined" class="kind"></i>
        <span class="name truncate">{{ row.node.kind === 'markdown' ? docTitle(row.node.path) : docBaseName(row.node.path) }}</span>
        <span v-if="row.flat && docParent(row.node.path)" class="where truncate">{{ docParent(row.node.path) }}</span>
        <i v-if="row.node.memo" class="pi pi-comment mark" aria-hidden="true"></i>
        <i v-if="store.bookmarked.has(row.node.id)" class="pi pi-star-fill mark star" :aria-label="$t('Favori')"></i>
      </li>
    </ul>
    <p v-if="!rows.length" class="muted small empty">{{ query ? (filterOptions.folders ? $t('Aucun fichier ni dossier ne correspond.') : $t('Aucun fichier ne correspond.')) : editable ? $t('Espace vide : créez une première note.') : $t('Espace vide.') }}</p>

    <section v-if="templates.length || editable" class="templates" :aria-label="$t('Modèles')" @contextmenu.stop.prevent>
      <header class="templates-head">
        <button type="button" class="templates-toggle" :aria-expanded="templatesOpen" @click="templatesOpen = !templatesOpen">
          <i :class="templatesOpen ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"></i>
          <span>{{ $t('Modèles') }}</span>
          <span class="count muted">{{ templates.length }}</span>
        </button>
        <Button v-if="editable" v-tooltip.bottom="$t('Nouveau modèle')" icon="pi pi-plus" text rounded size="small" severity="secondary" :aria-label="$t('Nouveau modèle')" @click="emit('create', 'template', '')" />
      </header>
      <ul v-if="templatesOpen" class="list template-rows" role="list">
        <li
          v-for="node in shownTemplates"
          :key="node.id"
          class="row"
          :class="{ selected: node.id === selectedId }"
          :title="node.memo ? undefined : $t('Modifier le modèle')"
          :aria-describedby="memoTip?.node.id === node.id ? 'doc-memo-tip' : undefined"
          tabindex="0"
          @mouseenter="showMemo($event, node)"
          @mouseleave="hideMemo"
          @focus="showMemo($event, node)"
          @blur="hideMemo"
          @click="emit('open', node, $event.ctrlKey || $event.metaKey)"
          @auxclick.prevent="$event.button === 1 && emit('open', node, true)"
          @keydown.enter="emit('open', node, false)"
          @contextmenu.prevent.stop="openMenu($event, node)"
        >
          <i class="pi pi-clone kind template"></i>
          <span class="name truncate">{{ docTitle(node.path) }}</span>
          <i v-if="node.memo" class="pi pi-comment mark" aria-hidden="true"></i>
          <button v-if="editable" v-tooltip.top="$t('Nouvelle note depuis ce modèle')" type="button" class="use" :aria-label="$t('Nouvelle note depuis ce modèle')" @click.stop="emit('useTemplate', node, currentFolder)"><i class="pi pi-file-plus"></i></button>
        </li>
      </ul>
      <p v-if="templatesOpen && !templates.length" class="muted small empty">{{ $t('Clic droit sur une note, « Enregistrer comme modèle », ou « + » pour en écrire un.') }}</p>
    </section>
    <ContextMenu ref="menu" :model="menuItems" />

    <!-- Note d'un fichier ou d'un dossier, au survol de sa ligne -->
    <Teleport to="body">
      <Transition name="memo-pop">
        <div v-if="memoTip" id="doc-memo-tip" class="memo-pop" role="tooltip" :style="{ top: `${memoTip.top}px`, left: `${memoTip.left}px`, width: `${MEMO_WIDTH}px` }" @mouseenter="keepMemo" @mouseleave="hideMemo">
          <header class="memo-head">
            <i :class="memoTip.node.kind === 'folder' ? folderIcon(memoTip.node, false) : memoTip.node.kind === 'file' ? docFileIcon(memoTip.node.path) : ICONS[memoTip.node.kind]" :style="memoTip.node.kind === 'folder' ? folderIconStyle(memoTip.node) : undefined" class="memo-kind" :data-kind="memoTip.node.kind"></i>
            <strong class="truncate">{{ memoTip.node.kind === 'markdown' || memoTip.node.kind === 'template' ? docTitle(memoTip.node.path) : docBaseName(memoTip.node.path) }}</strong>
          </header>
          <p v-if="memoTip.node.kind !== 'template' && docParent(memoTip.node.path)" class="memo-path muted truncate">{{ docParent(memoTip.node.path) }}</p>
          <p class="memo-text">{{ memoTip.node.memo }}</p>
          <button v-if="editable" type="button" class="memo-edit" @click="editMemo(memoTip.node)"><i class="pi pi-pencil"></i> {{ $t('Modifier la note') }}</button>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped>
.memo-pop {
  position: fixed;
  z-index: 1300;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  max-height: min(18rem, 60vh);
  padding: 0.7rem 0.85rem 0.6rem;
  border: 1px solid var(--fb-border);
  border-left: 3px solid var(--fb-module-docs, #10b981);
  border-radius: 10px;
  background: var(--fb-panel);
  box-shadow: 0 12px 32px rgb(0 0 0 / 0.16), 0 2px 6px rgb(0 0 0 / 0.08);
  color: var(--fb-text);
  font-size: 0.85rem;
}
.memo-head {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
}
.memo-kind {
  flex: none;
  color: var(--fb-muted);
}
.memo-kind[data-kind='folder'] {
  color: #f59e0b;
}
.memo-path {
  margin: -0.2rem 0 0;
  font-size: 0.75rem;
}
.memo-text {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding-top: 0.4rem;
  overflow-y: auto;
  border-top: 1px solid var(--fb-border);
  line-height: 1.45;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.memo-edit {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.4rem;
  margin-left: -0.4rem;
  border: 0;
  border-radius: 6px;
  background: none;
  color: var(--fb-accent);
  font: inherit;
  font-size: 0.8rem;
  cursor: pointer;
}
.memo-edit:hover {
  background: var(--fb-accent-soft);
}
.memo-edit .pi {
  font-size: 0.75rem;
}
.memo-pop-enter-active,
.memo-pop-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.12s ease;
}
.memo-pop-enter-from,
.memo-pop-leave-to {
  opacity: 0;
  transform: translateX(-4px);
}
.doc-tree {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  height: 100%;
  min-height: 0;
  padding: 0.4rem 0.4rem 0.6rem;
}
.doc-tree.dropping {
  background: var(--fb-accent-soft);
}
.tools {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.1rem;
}
.tools .collapse {
  margin-left: auto;
}
.filter {
  display: flex;
  flex: none;
  align-items: center;
  gap: 0.15rem;
}
.filter-field {
  flex: 1;
  min-width: 0;
}
.filter-more {
  flex: none;
}
.filter-options {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  max-width: 19rem;
}
.filter-option {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  cursor: pointer;
}
.filter-option > span {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  font-size: 0.85rem;
}
.filter-option small {
  font-size: 0.76rem;
  line-height: 1.35;
}
.hidden-section {
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  padding-top: 0.8rem;
  border-top: 1px solid var(--fb-border);
}
.section-title {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-size: 0.85rem;
}
.section-title .count {
  margin-left: auto;
  font-size: 0.78rem;
  font-weight: 600;
}
.hidden-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hidden-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  max-width: 100%;
  padding: 0.15rem 0.25rem 0.15rem 0.55rem;
  border: 1px solid var(--fb-border);
  border-radius: 999px;
  background: color-mix(in srgb, var(--fb-text) 5%, transparent);
  font-size: 0.8rem;
}
.hidden-chip > .pi-folder {
  color: var(--fb-muted);
  font-size: 0.75rem;
}
.hidden-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.3rem;
  height: 1.3rem;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: none;
  color: var(--fb-muted);
  cursor: pointer;
}
.hidden-remove:hover {
  background: color-mix(in srgb, var(--fb-text) 10%, transparent);
  color: var(--fb-text);
}
.hidden-remove .pi {
  font-size: 0.65rem;
}
.hidden-add {
  display: flex;
  gap: 0.35rem;
}
.hint {
  font-size: 0.74rem;
  line-height: 1.35;
}
.where {
  flex: 0 1 auto;
  max-width: 45%;
  color: var(--fb-muted);
  font-size: 0.72rem;
}
.list {
  position: relative;
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
/* Dossiers collés en haut de la liste pendant le défilement : une bande sans hauteur, au-dessus des lignes. */
.sticky {
  position: sticky;
  z-index: 2;
  top: 0;
  height: 0;
}
.sticky-rows {
  background: var(--fb-panel);
  box-shadow: 0 6px 8px -6px rgb(0 0 0 / 30%);
}
.sticky-row {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.22rem 0.4rem;
  border-radius: 6px;
  font-size: 0.86rem;
  cursor: pointer;
  user-select: none;
}
.sticky-row:hover {
  background: var(--fb-panel-alt);
}
.sticky-row.chosen {
  background: color-mix(in srgb, var(--fb-accent) 7%, transparent);
}
.row {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.22rem 0.4rem;
  border-radius: 6px;
  font-size: 0.86rem;
  cursor: pointer;
  user-select: none;
}
.row:hover {
  background: var(--fb-panel-alt);
}
.row.selected {
  background: var(--fb-accent-soft);
  color: var(--fb-accent);
  font-weight: 600;
}
.row:focus-visible {
  outline: 2px solid var(--fb-accent);
  outline-offset: -2px;
}
.row.dropping {
  outline: 2px dashed var(--fb-accent);
  outline-offset: -2px;
}
.chevron {
  display: grid;
  place-items: center;
  width: 1rem;
  height: 1rem;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--fb-muted);
  font-size: 0.6rem;
  cursor: pointer;
}
.chevron:hover {
  background: color-mix(in srgb, var(--fb-text) 10%, transparent);
  color: var(--fb-text);
}
.kind {
  color: var(--fb-muted);
  font-size: 0.8rem;
}
.kind.folder {
  color: #f59e0b;
}
.name {
  flex: 1;
  min-width: 0;
}
.mark {
  flex: none;
  color: var(--fb-muted);
  font-size: 0.65rem;
}
.mark.star {
  color: #eab308;
}
.empty {
  padding: 0 0.5rem;
}
.templates {
  display: flex;
  flex: none;
  flex-direction: column;
  max-height: 40%;
  min-height: 0;
  padding-top: 0.35rem;
  border-top: 1px solid var(--fb-border);
}
.templates-head {
  display: flex;
  align-items: center;
}
.templates-toggle {
  display: inline-flex;
  flex: 1;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.4rem;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 700;
  cursor: pointer;
}
.templates-toggle .pi {
  color: var(--fb-muted);
  font-size: 0.6rem;
}
.template-rows {
  flex: 1;
}
.kind.template {
  color: #a855f7;
}
.use {
  display: none;
  place-items: center;
  width: 1.3rem;
  height: 1.3rem;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  color: var(--fb-muted);
  font-size: 0.75rem;
  cursor: pointer;
}
.row:hover .use,
.row:focus-within .use {
  display: grid;
}
.use:hover {
  background: color-mix(in srgb, var(--fb-text) 10%, transparent);
  color: var(--fb-accent);
}
</style>
