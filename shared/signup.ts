/**
 * Création des comptes par les personnes elles-mêmes (Administration → Authentification).
 *
 * - `none` : personne ne crée son compte ; un administrateur les crée (les personnes de l'annuaire qui n'ont pas de
 *   compte ne peuvent pas se connecter).
 * - `ldap` : une personne reconnue par l'annuaire LDAP reçoit un compte à sa première connexion.
 * - `open` : inscription ouverte sur la page de connexion (et création à la première connexion LDAP).
 */
export const SIGNUP_MODES = ['none', 'ldap', 'open'] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

export interface SignupFields {
  mode: SignupMode;
  /** Rôle global des comptes créés par inscription (`null` : Membre). */
  roleId: number | null;
  /** Domaines d'adresse e-mail acceptés à l'inscription (`exemple.fr`) ; vide : toutes les adresses. */
  domains: string[];
}

export interface SignupSettingsDTO extends SignupFields {
  updatedAt: string | null;
}

export const SIGNUP_DEFAULTS: SignupFields = { mode: 'none', roleId: null, domains: [] };

export const SIGNUP_LIMITS = { domainsMax: 20, domainMax: 253 };

/** Nom de domaine simple (`exemple.fr`, `equipe.exemple.co.uk`), sans `@` ni joker. */
export const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Le domaine de l'adresse est l'un de ceux acceptés (ou l'un de leurs sous-domaines) ; une liste vide accepte tout. */
export function emailDomainAllowed(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const domain = email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase();
  return domains.some((allowed) => domain === allowed || domain.endsWith(`.${allowed}`));
}
