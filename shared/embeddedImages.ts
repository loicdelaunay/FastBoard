/**
 * Images intégrées aux notes sous forme d'adresse `data:` (export Markdown de Google Docs, copier-coller…) : les
 * repérer, les abréger pour l'assistant, et les remplacer par de vraies images de l'espace.
 *
 * Google Docs écrit `![][image1]` à la place de l'image, et sa définition à la fin du document :
 * `[image1]: <data:image/png;base64,iVBORw0…>`. On trouve aussi l'image en ligne, `![légende](data:image/png;base64,…)`,
 * et en HTML, `<img src="data:image/png;base64,…">`.
 */

const URI = String.raw`data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+`;

/** Une adresse `data:` d'image, n'importe où dans le texte. */
const EMBEDDED = new RegExp(URI, 'gi');

/** Assez de base64 pour être une vraie image (pas un exemple dans une phrase). */
const EMBEDDED_TEST = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{16}/i;

export const hasEmbeddedImages = (text: string): boolean => EMBEDDED_TEST.test(text);

/** Nombre d'images intégrées différentes (une image reprise deux fois compte une fois). */
export function countEmbeddedImages(text: string): number {
  return new Set(text.match(EMBEDDED) ?? []).size;
}

/** Taille approximative, en octets, de l'image codée en base64. */
export const base64Bytes = (base64: string): number => Math.floor((base64.replace(/=+$/, '').length * 3) / 4);

/** Ce que l'assistant lit à la place du base64 d'une image intégrée. */
export const ELIDED_IMAGE = /⟦[^⟧\n]*image abrégée⟧/;

/**
 * Abrège les images intégrées pour l'assistant : leur base64 (souvent des centaines de milliers de caractères) devient
 * « ⟦45 Ko, image abrégée⟧ ». Le texte garde ses lignes : les numéros de ligne restent justes.
 */
export function elideEmbeddedImages(text: string): string {
  return text.replace(EMBEDDED, (uri) => {
    const comma = uri.indexOf(',');
    const kilobytes = Math.max(1, Math.round(base64Bytes(uri.slice(comma + 1)) / 1024));
    return `${uri.slice(0, comma + 1)}⟦${kilobytes} Ko, image abrégée⟧`;
  });
}

export interface EmbeddedImage {
  /** Type annoncé, en minuscules (`image/png`…) : à vérifier sur les octets. */
  mime: string;
  base64: string;
  /** Texte alternatif de l'image (souvent vide dans un export Google Docs). */
  alt: string;
  /** Nom de la référence (`image1`), pour une image donnée par référence. */
  label: string | null;
  /** Rang de l'image dans la note : 1, 2… */
  index: number;
}

export interface EmbeddedExtraction {
  text: string;
  /** Images rangées. */
  extracted: number;
  /** Images laissées dans le texte (format refusé, trop lourde…). */
  kept: number;
}

/** Nom d'une référence, comparé comme le fait Markdown : sans casse ni espaces en trop. */
const labelKey = (label: string): string => label.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Définition de référence vers une image intégrée, sur une ligne : `[image1]: <data:image/png;base64,…>`, avec les lignes
 * vides qui la suivent (retirées avec elle).
 */
const DEFINITION = new RegExp(String.raw`^ {0,3}\[([^\]\n]+)\]:[ \t]*<?(${URI})>?(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*(?:\n|$)((?:[ \t]*\n)*)`, 'gim');

const ALT = String.raw`((?:[^\[\]\n\\]|\\.)*)`;
/**
 * Ce qui montre une image intégrée : image (ou lien) en ligne, image par référence (`![][image1]`, `![image1][]`,
 * `![image1]`) et balise `<img>`.
 */
const USAGE = new RegExp(
  [
    String.raw`(!?)\[${ALT}\]\(\s*<?(${URI})>?(\s+"[^"\n]*")?\s*\)`,
    String.raw`(!?)\[${ALT}\]\[([^\]\n]*)\]`,
    String.raw`!\[([^\]\n]+)\](?![[(:])`,
    String.raw`(<img\b[^>]*?\bsrc\s*=\s*)(["'])(${URI})\10`,
  ].join('|'),
  'gi',
);

/**
 * Remplace les images intégrées d'une note par des liens vers des fichiers : `store` range une image et rend son adresse
 * dans la note, ou `null` pour la laisser telle quelle. Une image reprise plusieurs fois n'est rangée qu'une fois ; les
 * définitions de référence devenues inutiles disparaissent.
 */
export function extractEmbeddedImages(text: string, store: (image: EmbeddedImage) => string | null): EmbeddedExtraction {
  const definitions = new Map<string, string>();
  for (const match of text.matchAll(DEFINITION)) {
    const key = labelKey(match[1]!);
    if (!definitions.has(key)) definitions.set(key, match[2]!);
  }
  const urls = new Map<string, string | null>();
  const used = new Set<string>();
  let index = 0;
  const urlOf = (uri: string, alt: string, label: string | null): string | null => {
    if (urls.has(uri)) return urls.get(uri)!;
    const comma = uri.indexOf(',');
    index += 1;
    const url = store({ mime: uri.slice(5, uri.indexOf(';')).toLowerCase(), base64: uri.slice(comma + 1), alt: alt.replace(/\\(.)/g, '$1').trim(), label, index });
    urls.set(uri, url);
    return url;
  };
  const byReference = (whole: string, bang: string, alt: string, label: string): string => {
    const key = labelKey(label || alt);
    const uri = definitions.get(key);
    if (!uri) return whole;
    used.add(key);
    const url = urlOf(uri, alt, label || alt);
    return url === null ? whole : `${bang}[${alt}](${url})`;
  };
  let next = text.replace(USAGE, (whole: string, ...groups: Array<string | undefined>) => {
    const [inlineBang, inlineAlt, inlineUri, inlineTitle, refBang, refAlt, refLabel, shortcut, imgStart, , imgUri] = groups;
    if (inlineUri !== undefined) {
      const url = urlOf(inlineUri, inlineAlt ?? '', null);
      return url === null ? whole : `${inlineBang}[${inlineAlt}](${url}${inlineTitle ?? ''})`;
    }
    if (refBang !== undefined) return byReference(whole, refBang, refAlt ?? '', refLabel ?? '');
    if (shortcut !== undefined) return byReference(whole, '!', shortcut, shortcut);
    if (imgUri !== undefined) {
      const quote = groups[9]!;
      const url = urlOf(imgUri, '', null);
      return url === null ? whole : `${imgStart}${quote}${url}${quote}`;
    }
    return whole;
  });
  // Définitions : retirées si l'image est rangée et montrée ailleurs ; une image définie mais jamais montrée prend sa place.
  next = next.replace(DEFINITION, (whole: string, label: string, uri: string, blank: string) => {
    const key = labelKey(label);
    if (definitions.get(key) !== uri) return whole;
    if (used.has(key)) return urls.get(uri) == null ? whole : '';
    const url = urlOf(uri, '', label);
    return url === null ? whole : `![](${url})\n${blank}`;
  });
  if (next !== text) next = next.replace(/\s+$/, '') + (/\n$/.test(text) ? '\n' : '');
  let extracted = 0;
  for (const url of urls.values()) if (url !== null) extracted += 1;
  return { text: next, extracted, kept: countEmbeddedImages(next) };
}
