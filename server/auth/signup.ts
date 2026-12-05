import { isSubsetOfPermissions } from '../../shared/permissions.ts';
import { emailDomainAllowed, SIGNUP_DEFAULTS, SIGNUP_MODES, type SignupFields, type SignupMode, type SignupSettingsDTO } from '../../shared/signup.ts';
import type { AppContext } from '../context.ts';
import { nowIso, type Db } from '../db/database.ts';
import { badRequest, conflict, forbidden, HttpError } from '../http/errors.ts';
import type { AuthUser } from '../services/access.ts';
import { readSetting, writeSetting } from '../services/appSettings.ts';
import { parsePermissions } from '../services/rows.ts';
import { hashPassword } from './password.ts';

/**
 * Création des comptes (Administration → Authentification) : personne (un administrateur les crée), les personnes de
 * l'annuaire à leur première connexion, ou inscription ouverte sur la page de connexion. « Non » par défaut ; la
 * migration 41 a gardé la création à la première connexion LDAP aux sites qui utilisaient déjà l'annuaire.
 */
export function signupSettings(db: Db): SignupSettingsDTO {
  const value = readSetting<Partial<SignupSettingsDTO>>(db, 'signup') ?? {};
  return {
    mode: SIGNUP_MODES.includes(value.mode as SignupMode) ? (value.mode as SignupMode) : SIGNUP_DEFAULTS.mode,
    roleId: typeof value.roleId === 'number' ? value.roleId : null,
    domains: Array.isArray(value.domains) ? value.domains.filter((domain): domain is string => typeof domain === 'string') : [],
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : null,
  };
}

/** Les personnes reconnues par l'annuaire reçoivent un compte à leur première connexion. */
export function ldapCreatesAccounts(db: Db): boolean {
  return signupSettings(db).mode !== 'none';
}

/** Rôle d'un compte créé par inscription : celui choisi s'il existe encore et ne donne pas tous les droits, sinon Membre. */
function signupRole(db: Db, roleId: number | null): number | null {
  const chosen = roleId === null ? undefined : db.get<{ id: number; permissions: string }>("SELECT id, permissions FROM roles WHERE id = ? AND scope = 'global'", roleId);
  if (chosen && !parsePermissions(chosen.permissions).includes('*')) return chosen.id;
  return db.get<{ id: number }>("SELECT id FROM roles WHERE scope = 'global' AND key = 'member'")?.id ?? null;
}

export function saveSignupSettings(ctx: AppContext, actor: AuthUser, input: SignupFields): SignupSettingsDTO {
  if (input.roleId !== null) {
    const role = ctx.db.get<{ permissions: string }>("SELECT permissions FROM roles WHERE id = ? AND scope = 'global'", input.roleId);
    if (!role) throw badRequest('Rôle global invalide.');
    const permissions = parsePermissions(role.permissions);
    if (permissions.includes('*')) throw badRequest('Un rôle qui donne tous les droits ne s’attribue pas à l’inscription.');
    if (!isSubsetOfPermissions(permissions, actor.permissions)) throw forbidden('Vous ne pouvez pas attribuer un rôle plus privilégié que le vôtre.');
  }
  writeSetting(ctx.db, 'signup', { mode: input.mode, roleId: input.roleId, domains: input.domains, updatedAt: nowIso() } satisfies SignupSettingsDTO);
  return signupSettings(ctx.db);
}

/** Inscription depuis la page de connexion : un compte local, avec le rôle choisi pour les inscriptions. */
export async function createSelfAccount(ctx: AppContext, input: { name: string; email: string; password: string }): Promise<number> {
  const { db } = ctx;
  const settings = signupSettings(db);
  if (settings.mode !== 'open') throw new HttpError(403, 'Les inscriptions sont fermées : demandez un compte à un administrateur.', 'signup_closed');
  if (!emailDomainAllowed(input.email, settings.domains)) {
    throw new HttpError(403, `Inscription réservée aux adresses ${settings.domains.map((domain) => `@${domain}`).join(', ')}.`, 'signup_domain');
  }
  if (db.get('SELECT id FROM users WHERE email = ? COLLATE NOCASE', input.email)) throw conflict('Un compte utilise déjà cette adresse e-mail.');
  const roleId = signupRole(db, settings.roleId);
  if (roleId === null) throw new HttpError(409, 'Aucun rôle n’est prévu pour les nouveaux comptes : prévenez un administrateur.', 'signup_role');
  const passwordHash = await hashPassword(input.password);
  const now = nowIso();
  try {
    return db.run(
      'INSERT INTO users (email, name, password_hash, role_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      input.email,
      input.name,
      passwordHash,
      roleId,
      now,
      now,
    ).lastInsertRowid;
  } catch (error) {
    // Deux inscriptions simultanées avec la même adresse : la seconde bute sur l'unicité de l'adresse.
    if (error instanceof Error && /UNIQUE/i.test(error.message)) throw conflict('Un compte utilise déjà cette adresse e-mail.');
    throw error;
  }
}
