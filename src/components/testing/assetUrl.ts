import { inject, provide, type InjectionKey } from 'vue';
import { testAssetUrl } from '@shared/testing';

/**
 * Adresse d'une image de procédure à partir de sa clé. Par défaut, le fichier de l'espace ; une étiquette d'espace
 * fournit la sienne (la copie figée), sans que les composants d'affichage aient à le savoir.
 */
const TEST_ASSET_URL: InjectionKey<(key: string) => string> = Symbol('testAssetUrl');

export const provideTestAssetUrl = (resolve: (key: string) => string): void => provide(TEST_ASSET_URL, resolve);
export const useTestAssetUrl = (): ((key: string) => string) => inject(TEST_ASSET_URL, testAssetUrl);
