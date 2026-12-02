/** Règles communes aux pièces jointes (serveur et interface). */

/** Types d'images affichables directement dans la page : jamais de SVG ni de HTML. */
export const INLINE_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

export function isInlineImage(mime: string): boolean {
  return (INLINE_IMAGE_MIMES as readonly string[]).includes(mime);
}

/** Détecte le type réel d'une image d'après ses premiers octets (le type annoncé par le client n'est pas fiable). */
export function sniffImageMime(head: Uint8Array): (typeof INLINE_IMAGE_MIMES)[number] | null {
  const ascii = (from: number, to: number): string => String.fromCharCode(...head.subarray(from, to));
  if (head.length >= 8 && head[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
  if (head.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Extensions des vidéos que le navigateur sait lire (lecteur dans les notes, descriptions et commentaires). */
export const VIDEO_EXTENSION = /\.(mp4|m4v|webm|ogv|mov)$/i;

/** Une vidéo d'après son nom de fichier. */
export const isVideoName = (name: string): boolean => VIDEO_EXTENSION.test(name.trim());

/**
 * Type réel d'une vidéo d'après ses premiers octets (MP4 / QuickTime `ftyp`, WebM, Ogg), ou `null` : seule une vraie
 * vidéo est servie comme telle, le reste reste un fichier à télécharger.
 */
export function sniffVideoMime(head: Uint8Array): 'video/mp4' | 'video/quicktime' | 'video/webm' | 'video/ogg' | null {
  const ascii = (from: number, to: number): string => String.fromCharCode(...head.subarray(from, to));
  if (head.length >= 12 && ascii(4, 8) === 'ftyp') return ascii(8, 10) === 'qt' ? 'video/quicktime' : 'video/mp4';
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'video/webm';
  if (head.length >= 4 && ascii(0, 4) === 'OggS') return 'video/ogg';
  return null;
}

/**
 * Plage d'octets demandée (`Range: bytes=début-fin`, une seule plage) pour un fichier de `size` octets : `null` sans
 * demande (fichier entier), `invalid` si elle est hors du fichier (réponse 416).
 */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | 'invalid' {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start: number;
  let end: number;
  if (!match[1]) {
    // `bytes=-500` : les 500 derniers octets.
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  }
  return start > end || start >= size ? 'invalid' : { start, end };
}

/** Nettoie un nom de fichier fourni par le client (chemin, caractères de contrôle, longueur). */
export function sanitizeFileName(raw: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  const base = raw.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim() ?? '';
  const cleaned = base.replace(/^\.+/, '');
  if (!cleaned) {
    return 'fichier';
  }
  if (cleaned.length <= max) {
    return cleaned;
  }
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 && cleaned.length - dot <= 12 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, max - extension.length) + extension;
}
