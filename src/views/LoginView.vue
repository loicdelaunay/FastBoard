<script setup lang="ts">
import { useAppStore } from '@/stores/app';
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import Button from 'primevue/button';
import Checkbox from 'primevue/checkbox';
import InputText from 'primevue/inputtext';
import Message from 'primevue/message';
import Password from 'primevue/password';
import LanguageSwitch from '@/components/common/LanguageSwitch.vue';
import { errorMessage } from '@/api/http';
import { useAuthStore } from '@/stores/auth';

import { t } from '@/i18n';
const auth = useAuthStore();
const app = useAppStore();
const route = useRoute();
const router = useRouter();

/** Adresse mémorisée sur ce navigateur (jamais le mot de passe). */
const EMAIL_KEY = 'fb.login.email';
function storedEmail(): string {
  try {
    return localStorage.getItem(EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

const email = ref(storedEmail());
const remember = ref(true);
const password = ref('');

// Adresse déjà connue : on n'a plus qu'à taper le mot de passe.
onMounted(() => {
  if (!email.value) return;
  document.querySelector<HTMLInputElement>('.login-card input[type="password"]')?.focus();
});

function rememberEmail(): void {
  try {
    if (remember.value) localStorage.setItem(EMAIL_KEY, email.value.trim());
    else localStorage.removeItem(EMAIL_KEY);
  } catch {
    // Stockage indisponible : l'adresse sera à retaper.
  }
}
const loading = ref(false);
const error = ref('');
/** Avec l'annuaire, on se connecte aussi avec un identifiant qui n'est pas une adresse e-mail. */
const ldap = computed(() => app.info.ldap);
const loginLabel = computed(() => (ldap.value ? ldap.value.loginLabel || t('Identifiant') : t('Adresse e-mail')));

const redirectTarget = (): string => (typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : '/accueil');

async function submit(): Promise<void> {
  error.value = '';
  loading.value = true;
  try {
    await auth.login(email.value.trim(), password.value);
    rememberEmail();
    await router.replace(redirectTarget());
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

// --- Inscription, quand l'administrateur l'a ouverte (Administration → Authentification) ; `?inscription` y mène ---
const wantsSignup = ref(route.query.inscription !== undefined);
const signingUp = computed(() => wantsSignup.value && app.info.signup);
const signupName = ref('');
const signupEmail = ref('');
const signupPassword = ref('');
const signupConfirm = ref('');
const mismatch = computed(() => signupConfirm.value !== '' && signupConfirm.value !== signupPassword.value);

function showSignup(next: boolean): void {
  wantsSignup.value = next;
  error.value = '';
  if (next && !signupEmail.value && email.value.includes('@')) signupEmail.value = email.value.trim();
}

async function submitSignup(): Promise<void> {
  error.value = '';
  if (signupPassword.value !== signupConfirm.value) {
    error.value = t('Les deux mots de passe ne correspondent pas.');
    return;
  }
  loading.value = true;
  try {
    await auth.signup({ name: signupName.value.trim(), email: signupEmail.value.trim(), password: signupPassword.value });
    email.value = signupEmail.value.trim();
    rememberEmail();
    await router.replace(redirectTarget());
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <form v-if="signingUp" class="login-card card" data-test="signup-form" @submit.prevent="submitSignup">
      <div class="logo">
        <img :src="app.logoUrl" alt="" width="44" height="44" class="logo" />
        <div>
          <h1>{{ app.name }}</h1>
          <p class="muted small">{{ $t('Créer votre compte') }}</p>
        </div>
      </div>

      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

      <div class="field">
        <label for="signup-name">{{ $t('Nom') }}</label>
        <InputText id="signup-name" v-model="signupName" autocomplete="name" autofocus required :placeholder="$t('Prénom Nom')" />
      </div>
      <div class="field">
        <label for="signup-email">{{ $t('Adresse e-mail') }}</label>
        <InputText id="signup-email" v-model="signupEmail" type="email" autocomplete="email" required :placeholder="$t('vous@exemple.fr')" />
      </div>
      <div class="field">
        <label for="signup-password">{{ $t('Mot de passe') }}</label>
        <Password input-id="signup-password" v-model="signupPassword" :feedback="false" toggle-mask autocomplete="new-password" required fluid />
        <small class="muted">{{ $t('8 caractères au moins.') }}</small>
      </div>
      <div class="field">
        <label for="signup-confirm">{{ $t('Confirmer le mot de passe') }}</label>
        <Password input-id="signup-confirm" v-model="signupConfirm" :feedback="false" toggle-mask autocomplete="new-password" required fluid :invalid="mismatch" />
        <small v-if="mismatch" class="error-text">{{ $t('Les deux mots de passe ne correspondent pas.') }}</small>
      </div>

      <Button type="submit" :label="$t('Créer mon compte')" icon="pi pi-user-plus" :loading="loading" :disabled="mismatch || signupPassword.length < 8" fluid data-test="signup-submit" />
      <p class="muted small hint">
        {{ $t('Vous avez déjà un compte ?') }}
        <button type="button" class="link" @click="showSignup(false)">{{ $t('Se connecter') }}</button>
      </p>
      <div class="lang-row"><LanguageSwitch compact /></div>
    </form>

    <form v-else class="login-card card" @submit.prevent="submit">
      <div class="logo">
        <img :src="app.logoUrl" alt="" width="44" height="44" class="logo" />
        <div>
          <h1>{{ app.name }}</h1>
          <p class="muted small">{{ $t('Suivi de projet collaboratif en temps réel') }}</p>
        </div>
      </div>

      <Message v-if="route.query.expired" severity="warn" :closable="false">{{ $t('Votre session a expiré, veuillez vous reconnecter.') }}</Message>
      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

      <div class="field">
        <label for="email">{{ loginLabel }}</label>
        <InputText id="email" v-model="email" :type="ldap ? 'text' : 'email'" autocomplete="username" :autofocus="!email" required :placeholder="ldap ? undefined : $t('vous@exemple.fr')" />
      </div>
      <div class="field">
        <label for="password">{{ $t('Mot de passe') }}</label>
        <Password id="password" v-model="password" :feedback="false" toggle-mask autocomplete="current-password" required fluid />
      </div>
      <div class="remember">
        <Checkbox v-model="remember" input-id="remember" binary />
        <label for="remember">{{ ldap ? $t('Mémoriser mon identifiant sur ce navigateur') : $t('Mémoriser mon adresse sur ce navigateur') }}</label>
      </div>

      <Button type="submit" :label="$t('Se connecter')" icon="pi pi-sign-in" :loading="loading" fluid />
      <p v-if="app.info.signup" class="muted small hint">
        {{ $t('Pas encore de compte ?') }}
        <button type="button" class="link" data-test="signup-open" @click="showSignup(true)">{{ $t('Créer un compte') }}</button>
      </p>
      <p v-else class="muted small hint">{{ ldap ? $t('Connectez-vous avec votre compte d’entreprise.') : $t('Les comptes sont créés par un administrateur.') }}</p>
      <div class="lang-row"><LanguageSwitch compact /></div>
    </form>
  </div>
</template>

<style scoped>
.login-page {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 1.5rem 1rem;
  background:
    radial-gradient(60rem 30rem at 15% -10%, var(--fb-accent-soft), transparent 60%),
    radial-gradient(50rem 28rem at 100% 110%, var(--fb-accent-soft), transparent 60%),
    var(--fb-bg);
}
.remember {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: -0.35rem;
  font-size: 0.88rem;
}
.remember label {
  cursor: pointer;
}
.login-card {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  width: min(26rem, 100%);
  padding: 1.75rem;
  box-shadow: var(--fb-shadow-lg);
}
.logo {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  margin-bottom: 0.5rem;
}
.logo h1 {
  font-size: 1.5rem;
  letter-spacing: -0.02em;
}
.hint {
  text-align: center;
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--fb-accent);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.link:hover {
  text-decoration: underline;
}
.error-text {
  color: var(--fb-danger);
}
.lang-row {
  display: flex;
  justify-content: center;
}
.logo {
  object-fit: contain;
}
</style>
