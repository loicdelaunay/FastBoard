/** Documentation : espaces collaboratifs de fichiers Markdown, rangés en dossiers sur le serveur (façon coffre Obsidian). */

import type { BoardSearchHitDTO } from './boards.ts';
import type { TestLinkDTO } from './testing.ts';

export const DOC_ROLES = ['reader', 'editor', 'owner'] as const;
export type DocRole = (typeof DOC_ROLES)[number];

export const DOC_ROLE_LABELS: Record<DocRole, string> = { reader: 'Lecteur', editor: 'Éditeur', owner: 'Propriétaire' };

/** Vrai si `role` donne au moins les droits de `minimum`. */
export function docRoleAtLeast(role: DocRole, minimum: DocRole): boolean {
  return DOC_ROLES.indexOf(role) >= DOC_ROLES.indexOf(minimum);
}

/**
 * `template` : modèle de note de l'espace, rangé à part (ses noms ne gênent pas ceux des notes) ; `file` : pièce jointe
 * (PDF, tableur, archive…), que les notes citent par un lien.
 */
export type DocNodeKind = 'folder' | 'markdown' | 'image' | 'file' | 'template';

/** Fichiers de l'espace hors dossiers et modèles : notes, images, pièces jointes. */
export type DocFileKind = 'markdown' | 'image' | 'file';

export interface DocSpaceDTO {
  id: number;
  name: string;
  description: string;
  /** Recherche sémantique (RAG) : ses notes sont indexées pour l'assistant IA. */
  rag: boolean;
  /** Rôle de la personne dans cet espace. */
  role: DocRole;
  /** La personne n'a ce rôle que par ses droits d'administration : elle n'est pas propriétaire de l'espace. */
  adminAccess: boolean;
  fileCount: number;
  memberCount: number;
  /** Syntaxe propre à Obsidian (callouts, surlignage, commentaires, étiquettes, notes de bas de page…). */
  obsidian: boolean;
  /** Sous-dossier, à côté de la note, où vont les images collées ou glissées ; `null` : celui du site (`defaultImageFolder`). */
  imageFolder: string | null;
  /** Dossier des images réglé dans l'administration, utilisé quand l'espace n'a pas le sien. */
  defaultImageFolder: string;
  /** Sous-dossier, à côté de la note, où vont les pièces jointes glissées (PDF…) ; `null` : celui du site. */
  attachmentFolder: string | null;
  /** Dossier des pièces jointes réglé dans l'administration (`Attachments` par défaut). */
  defaultAttachmentFolder: string;
  /** Site web de l'espace, s'il est activé. */
  site: { slug: string; visibility: DocSiteVisibility } | null;
  createdAt: string;
  updatedAt: string;
}

/** Bilan de « Actualiser depuis le disque » : ce qui est entré dans l'espace, a été relu, ou est parti à la corbeille. */
export interface DocRescanResultDTO {
  added: number;
  updated: number;
  removed: number;
  /** Fichiers ignorés : format non pris en charge, nom refusé, ou espace plein. */
  skipped: number;
}

/** `members` : membres de l'espace ; `people` : personnes choisies ; `public` : tout le monde, sans compte. */
export const DOC_SITE_VISIBILITIES = ['members', 'people', 'public'] as const;
export type DocSiteVisibility = (typeof DOC_SITE_VISIBILITIES)[number];

export interface DocSiteDTO {
  slug: string;
  visibility: DocSiteVisibility;
  /** Personnes qui peuvent lire le site (`people`) ; les propriétaires de l'espace le peuvent toujours. */
  people: number[];
  createdAt: string;
  updatedAt: string;
}

/** Le site web d'un espace, tel que le lit son public. */
export interface WikiDTO {
  slug: string;
  name: string;
  description: string;
  obsidian: boolean;
  nodes: Array<Pick<DocNodeDTO, 'id' | 'path' | 'kind' | 'icon' | 'color'>>;
  updatedAt: string;
  /** Espace à ouvrir pour « Modifier cette page » : seulement pour qui peut y écrire. */
  editSpaceId: number | null;
}

/** Résultat de la recherche dans un site web. */
export interface WikiSearchHitDTO {
  id: number;
  path: string;
  title: string;
  /** Ligne du texte où figure la recherche (vide si seul le titre correspond). */
  excerpt: string;
}

export interface WikiPageDTO {
  id: number;
  path: string;
  content: string;
  updatedAt: string;
}

/** Note, image ou pièce jointe mise en favori par la personne. */
export interface DocBookmarkDTO {
  nodeId: number;
  spaceId: number;
  spaceName: string;
  path: string;
  kind: DocFileKind;
  createdAt: string;
}

/** Ce que dit « Infos » d'un fichier ou d'un dossier. */
export interface DocNodeInfoDTO {
  node: DocNodeDTO;
  createdAt: string;
  /** Dernière personne à l'avoir modifié. */
  updatedByName: string | null;
  /** Octets, contenu compris pour un dossier. */
  size: number;
  /** Pour un dossier : fichiers et sous-dossiers qu'il contient, à toute profondeur. */
  files: number;
  folders: number;
  /** Pour une note. */
  words: number | null;
  chars: number | null;
  lines: number | null;
  versions: number;
}

/** Dossier, fichier Markdown ou image d'un espace ; son identifiant survit aux renommages et déplacements. */
export interface DocNodeDTO {
  id: number;
  spaceId: number;
  /** Chemin relatif au dossier de l'espace, avec des `/`. */
  path: string;
  kind: DocNodeKind;
  size: number;
  updatedAt: string;
  updatedBy: number | null;
  /** Date de mise à la corbeille (`null` : fichier actif). */
  deletedAt: string | null;
  /** Note libre : à quoi sert ce fichier ou ce dossier. */
  memo: string;
  /** Dossier : son icône (classe PrimeIcons, parmi `DOC_FOLDER_ICONS`), `null` pour le dossier habituel. */
  icon: string | null;
  /** Dossier : la couleur de son icône (`#RRGGBB`), `null` pour celle par défaut. */
  color: string | null;
}

/** Icônes proposées pour un dossier de la documentation (PrimeIcons). */
export const DOC_FOLDER_ICONS = [
  'pi pi-folder', 'pi pi-book', 'pi pi-bookmark', 'pi pi-briefcase', 'pi pi-box', 'pi pi-inbox', 'pi pi-warehouse', 'pi pi-home',
  'pi pi-building', 'pi pi-users', 'pi pi-user', 'pi pi-id-card', 'pi pi-graduation-cap', 'pi pi-lightbulb', 'pi pi-sparkles', 'pi pi-star',
  'pi pi-heart', 'pi pi-flag', 'pi pi-trophy', 'pi pi-crown', 'pi pi-gift', 'pi pi-megaphone', 'pi pi-comments', 'pi pi-envelope',
  'pi pi-calendar', 'pi pi-clock', 'pi pi-history', 'pi pi-check-circle', 'pi pi-exclamation-triangle', 'pi pi-question-circle', 'pi pi-info-circle', 'pi pi-verified',
  'pi pi-code', 'pi pi-microchip', 'pi pi-server', 'pi pi-database', 'pi pi-cloud', 'pi pi-desktop', 'pi pi-mobile', 'pi pi-sitemap',
  'pi pi-cog', 'pi pi-wrench', 'pi pi-hammer', 'pi pi-shield', 'pi pi-lock', 'pi pi-key', 'pi pi-globe', 'pi pi-language',
  'pi pi-map', 'pi pi-compass', 'pi pi-truck', 'pi pi-send', 'pi pi-palette', 'pi pi-image', 'pi pi-images', 'pi pi-video',
  'pi pi-file', 'pi pi-file-edit', 'pi pi-file-pdf', 'pi pi-chart-bar', 'pi pi-chart-line', 'pi pi-chart-pie', 'pi pi-objects-column', 'pi pi-th-large',
  'pi pi-list', 'pi pi-tags', 'pi pi-ticket', 'pi pi-receipt', 'pi pi-wallet', 'pi pi-money-bill', 'pi pi-shopping-cart', 'pi pi-search',
] as const;

/** Couleurs proposées pour un dossier ; toute couleur `#RRGGBB` est acceptée. */
export const DOC_FOLDER_COLORS = ['#3b82f6', '#0ea5e9', '#14b8a6', '#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#ec4899', '#8b5cf6', '#6366f1', '#64748b'] as const;

export interface DocMemberDTO {
  userId: number;
  role: DocRole;
}

/** Image figée avec une version étiquetée : son chemin dans l'espace au moment de l'étiquette, et l'adresse de sa copie. */
export interface DocVersionFileDTO {
  id: number;
  path: string;
  url: string;
}

export type DocVersionOrigin = 'create' | 'edit' | 'api' | 'import' | 'restore' | 'delete' | 'ai';

export interface DocVersionDTO {
  id: number;
  nodeId: number;
  /** Personnes qui ont écrit depuis la version précédente. */
  authors: string[];
  origin: DocVersionOrigin;
  size: number;
  createdAt: string;
  /** Étiquette : version nommée, jamais effacée de l'historique. */
  tag: string | null;
  taggedAt: string | null;
}

export interface DocSearchHitDTO {
  id: number;
  spaceId: number;
  spaceName: string;
  path: string;
  title: string;
}

/** Note citée par une autre, ou qui la cite. */
export interface DocLinkNoteDTO {
  id: number;
  spaceId: number;
  spaceName: string;
  path: string;
  title: string;
  /** Rétrolien : lignes de la note (à partir de 1) où elle cite l'objet, pour l'ouvrir à cet endroit. */
  lines?: number[];
}

export interface DocLinkTicketDTO {
  id: number;
  projectId: number;
  key: string;
  title: string;
}

/** Ce qu'une note cite, et ce qui la cite. */
export interface DocLinksDTO {
  /** `boards` : tableaux blancs mentionnés. */
  outgoing: { notes: DocLinkNoteDTO[]; tickets: DocLinkTicketDTO[]; boards: BoardSearchHitDTO[]; broken: string[]; tests?: TestLinkDTO[] };
  /** `boards` : tableaux blancs qui montrent la note dans un Fast Element ; `tests` : procédures qui la citent. */
  backlinks: { notes: DocLinkNoteDTO[]; tickets: DocLinkTicketDTO[]; boards: BoardSearchHitDTO[]; tests?: TestLinkDTO[] };
}

/**
 * Sort d'un fichier du ZIP importé :
 * `new` absent du serveur ; `same` identique ; `updated` modifié dans l'import seulement ; `kept` modifié sur le serveur
 * seulement ; `merged` modifié des deux côtés, fusionné sans conflit ; `conflict` à trancher ; `removed` retiré de l'import.
 */
export type DocImportStatus = 'new' | 'same' | 'updated' | 'kept' | 'merged' | 'conflict' | 'removed';

export interface DocImportEntryDTO {
  path: string;
  kind: DocFileKind;
  status: DocImportStatus;
  /** Texte fusionné, avec des marques de conflit si besoin (`merged`, `conflict`). */
  merged: string | null;
}

export interface DocImportPreviewDTO {
  importId: string;
  entries: DocImportEntryDTO[];
  /** Fichiers ignorés : format non pris en charge ou chemin invalide. */
  ignored: string[];
}

/** Les deux versions d'un fichier importé et celle d'où elles sont parties, pour les comparer. */
export interface DocImportCompareDTO {
  /** Absent du serveur : nouveau fichier. */
  server: string | null;
  /** Absent de l'import : fichier retiré. */
  incoming: string | null;
  /** Texte exporté, s'il est encore connu. */
  base: string | null;
}

/** `auto` : résultat proposé ; `keep` : garder le serveur ; `incoming` : prendre l'import ; `both` : garder les deux ; `delete` : supprimer du serveur. */
export type DocImportAction = 'auto' | 'keep' | 'incoming' | 'both' | 'delete';

export const DOC_LIMITS = {
  nameMax: 120,
  memoMax: 1000,
  descriptionMax: 500,
  segmentMax: 120,
  depthMax: 12,
  /** Texte d'un fichier Markdown, en caractères. */
  fileChars: 1_000_000,
  imageBytes: 10 * 1024 * 1024,
  /** Pièce jointe (PDF, tableur, archive…). */
  attachmentBytes: 50 * 1024 * 1024,
  nodesPerSpace: 5_000,
  zipBytes: 100 * 1024 * 1024,
  unzippedBytes: 300 * 1024 * 1024,
  zipFiles: 5_000,
  /** Durée de conservation de l'historique et de la corbeille. */
  retentionDays: 15,
  /** Textes exportés gardés sur le serveur pour fusionner au retour : par personne et par espace, et leur durée. */
  exportsKept: 20,
  exportDays: 90,
  /** Nom du dossier des images collées, sous-dossiers compris. */
  imageFolderMax: 200,
};

/** Dossier où vont les images collées ou glissées dans une note, à côté d'elle, tant que rien d'autre n'est réglé. */
export const DOC_DEFAULT_IMAGE_FOLDER = 'Pictures';
/** Dossier où vont les pièces jointes glissées dans une note (PDF, tableurs…), à côté d'elle. */
export const DOC_DEFAULT_ATTACHMENT_FOLDER = 'Attachments';

const MARKDOWN = /\.(md|markdown)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
/**
 * Pièces jointes acceptées : documents, tableurs, présentations, textes, données, archives, sons, vidéos, dessins. Elles
 * se téléchargent (seul le PDF s'affiche dans la page) : leur contenu n'est jamais interprété par le navigateur.
 */
const ATTACHMENT =
  /\.(pdf|docx?|odt|rtf|pages|xlsx?|xlsm|ods|csv|tsv|numbers|pptx?|odp|key|txt|log|json|xml|ya?ml|sql|ics|vcf|eml|msg|epub|zip|7z|rar|tar|gz|tgz|bz2|xz|mp3|wav|ogg|flac|m4a|aac|mp4|m4v|webm|mov|avi|mkv|svg|bmp|tiff?|heic|avif|ico|psd|ai|eps|drawio|excalidraw|canvas|dwg|dxf|stl)$/i;
const FORBIDDEN_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** Nature d'un fichier d'après son nom ; `null` : format non pris en charge. */
export function docFileKind(path: string): DocFileKind | null {
  if (MARKDOWN.test(path)) return 'markdown';
  if (IMAGE.test(path)) return 'image';
  return ATTACHMENT.test(path) ? 'file' : null;
}

/** Icône (PrimeIcons) d'une pièce jointe d'après son extension. */
export function docFileIcon(path: string): string {
  if (/\.pdf$/i.test(path)) return 'pi pi-file-pdf';
  if (/\.(xlsx?|xlsm|ods|csv|tsv|numbers)$/i.test(path)) return 'pi pi-file-excel';
  if (/\.(docx?|odt|rtf|pages)$/i.test(path)) return 'pi pi-file-word';
  if (/\.(zip|7z|rar|tar|gz|tgz|bz2|xz)$/i.test(path)) return 'pi pi-box';
  if (/\.(mp3|wav|ogg|flac|m4a|aac)$/i.test(path)) return 'pi pi-volume-up';
  if (/\.(mp4|m4v|webm|mov|avi|mkv)$/i.test(path)) return 'pi pi-video';
  return 'pi pi-paperclip';
}

/** Icône d'un fichier de l'espace (hors dossier) : note, image, modèle ou pièce jointe. */
export function docNodeIcon(node: { kind: DocNodeKind; path: string }): string {
  if (node.kind === 'image') return 'pi pi-image';
  if (node.kind === 'template') return 'pi pi-clone';
  if (node.kind === 'file') return docFileIcon(node.path);
  return 'pi pi-file';
}

/** Une pièce jointe PDF, que la page sait montrer. */
export function isDocPdf(path: string): boolean {
  return /\.pdf$/i.test(path);
}

/** Dernier élément d'un chemin. */
export function docBaseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Dossier parent d'un chemin (vide à la racine). */
export function docParent(path: string): string {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index);
}

/** Titre affiché : le nom du fichier sans son extension Markdown. */
export function docTitle(path: string): string {
  return docBaseName(path).replace(MARKDOWN, '');
}

/**
 * Chemin relatif sûr, ou `null` : pas de remontée, de dossier caché ni de caractère refusé par Windows. Le chemin finit
 * sur le disque du serveur : c'est la seule porte d'entrée des noms saisis ou lus dans une archive.
 */
export function normalizeDocPath(raw: string): string | null {
  const segments = raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').map((segment) => segment.trim());
  if (segments.length === 0 || segments.length > DOC_LIMITS.depthMax) return null;
  for (const segment of segments) {
    // eslint-disable-next-line no-control-regex
    if (!segment || segment.startsWith('.') || segment.endsWith('.') || segment.length > DOC_LIMITS.segmentMax || /[\u0000-\u001f\u007f<>:"|?*]/.test(segment) || FORBIDDEN_NAME.test(segment)) return null;
  }
  return segments.join('/');
}

/** Nom de dossier des images, nettoyé (`Captures/2026`), ou `null` s'il n'est pas utilisable. */
export function normalizeImageFolder(raw: string): string | null {
  return raw.trim().length > DOC_LIMITS.imageFolderMax ? null : normalizeDocPath(raw);
}

/**
 * Dossiers masqués de l'arbre : une règle sans « / » masque tous les dossiers de ce nom, où qu'ils soient (comme le
 * dossier des images, rangé à côté de chaque note) ; une règle avec des « / » masque les dossiers dont le chemin se
 * termine ainsi (`Archives/2023`). Sans tenir compte des majuscules. Rend les chemins des dossiers à masquer.
 */
export function hiddenDocFolders(folderPaths: readonly string[], rules: readonly string[]): Set<string> {
  const wanted = rules.map((rule) => normalizeDocPath(rule)?.toLowerCase()).filter((rule): rule is string => Boolean(rule));
  const hidden = new Set<string>();
  if (!wanted.length) return hidden;
  for (const path of folderPaths) {
    const lower = path.toLowerCase();
    if (wanted.some((rule) => lower === rule || lower.endsWith(`/${rule}`))) hidden.add(path);
  }
  return hidden;
}

/** Le chemin est-il dans un dossier masqué (ou est-il ce dossier) ? */
export function inHiddenDocFolder(path: string, hidden: ReadonlySet<string>): boolean {
  if (!hidden.size) return false;
  for (let current = path; current; current = docParent(current)) if (hidden.has(current)) return true;
  return false;
}

/** Complète un nom de note par l'extension Markdown. */
export function withMarkdownExtension(path: string): string {
  return MARKDOWN.test(path) ? path : `${path}.md`;
}

/** Octets ↔ base64, pour faire passer les mises à jour de collaboration dans les messages JSON du WebSocket. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}
