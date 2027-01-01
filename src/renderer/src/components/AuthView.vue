<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import logo from '../assets/logo.png'
import { api, isAuthFailure, type SiteConfig, type TwofaResult, type User } from '../api'
import { t } from '../i18n'

type Mode = 'login' | 'register'

const emit = defineEmits<{ authenticated: [user: User] }>()

const mode = ref<Mode>('login')
const submitting = ref(false)
const submittingName = computed(() =>
  isLogin.value ? loginForm.username.trim() : (registerForm.nickname.trim() || registerForm.username.trim())
)
const notice = ref<{ text: string; error: boolean } | null>(null)
const site = ref<SiteConfig | null>(null)

const loginForm = reactive({ username: '', password: '' })
const registerForm = reactive({
  username: '',
  nickname: '',
  email: '',
  emailCode: '',
  inviteCode: '',
  password: '',
  confirm: ''
})
const errors = reactive<Record<string, string>>({})

const cooldown = ref(0)
const sendingCode = ref(false)
let cooldownTimer: ReturnType<typeof setInterval> | null = null

const apiBridge = window.modernChat
const isLogin = computed(() => mode.value === 'login')
const needEmail = computed(() => Boolean(site.value?.requireEmail))
const needEmailVerify = computed(() => Boolean(site.value?.requireEmailVerify))
const needInvite = computed(() => Boolean(site.value?.requireInviteCode))

onMounted(async () => {
  try {
    site.value = await api.getSite()
  } catch {
    site.value = null
  }
})

function switchMode(next: Mode): void {
  mode.value = next
  notice.value = null
  clearErrors()
}

function clearErrors(): void {
  for (const key of Object.keys(errors)) delete errors[key]
}

function startCooldown(seconds: number): void {
  cooldown.value = seconds
  if (cooldownTimer) clearInterval(cooldownTimer)
  cooldownTimer = setInterval(() => {
    cooldown.value--
    if (cooldown.value <= 0 && cooldownTimer) {
      clearInterval(cooldownTimer)
      cooldownTimer = null
    }
  }, 1000)
}

async function sendEmailCode(): Promise<void> {
  const email = registerForm.email.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = t('auth.validation.emailRequired')
    return
  }
  delete errors.email
  sendingCode.value = true
  notice.value = null
  try {
    const res = await api.sendEmailCode(email)
    startCooldown(res.cooldownSeconds ?? 60)
    notice.value = { text: t('auth.codeSent'), error: false }
  } catch (err) {
    notice.value = { text: err instanceof Error ? err.message : t('auth.codeSendFailed'), error: true }
  } finally {
    sendingCode.value = false
  }
}

function validate(): boolean {
  clearErrors()
  const form = isLogin.value ? loginForm : registerForm
  if (!form.username.trim()) errors.username = t('auth.validation.usernameRequired')
  if (!form.password) {
    errors.password = t('auth.validation.passwordRequired')
  } else if (form.password.length < 6) {
    errors.password = t('auth.validation.passwordMin')
  }
  if (!isLogin.value) {
    if (!registerForm.nickname.trim()) errors.nickname = t('auth.validation.nicknameRequired')
    if (needEmail.value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(registerForm.email.trim())) {
      errors.email = t('auth.validation.emailRequired')
    }
    if (needEmailVerify.value && !/^\d{6}$/.test(registerForm.emailCode.trim())) {
      errors.emailCode = t('auth.validation.codeRequired')
    }
    if (needInvite.value && !registerForm.inviteCode.trim()) {
      errors.inviteCode = t('auth.inviteCode')
    }
    if (registerForm.confirm !== registerForm.password) errors.confirm = t('auth.validation.confirmMismatch')
  }
  return Object.keys(errors).length === 0
}

async function submit(): Promise<void> {
  if (submitting.value || !validate()) return
  submitting.value = true
  notice.value = null
  let user: User | null = null
  try {
    if (isLogin.value) {
      const res = await api.login(loginForm.username.trim(), loginForm.password)
      if ('twofa' in res) {
        notice.value = {
          text: t('desktop.twofaUnsupported', { method: (res as TwofaResult).method === 'app' ? t('auth.twofaMethodApp') : t('auth.twofaMethodEmail') }),
          error: true
        }
        return
      }
      user = res.user
      await apiBridge.setSession({ token: res.token, user: res.user as unknown as Record<string, unknown> })
    } else {
      const res = await api.register({
        username: registerForm.username.trim(),
        password: registerForm.password,
        nickname: registerForm.nickname.trim(),
        ...(needEmail.value ? { email: registerForm.email.trim() } : {}),
        ...(needEmailVerify.value ? { emailCode: registerForm.emailCode.trim() } : {}),
        ...(needInvite.value ? { inviteCode: registerForm.inviteCode.trim() } : {})
      })
      user = res.user
      await apiBridge.setSession({ token: res.token, user: res.user as unknown as Record<string, unknown> })
    }
    if (user) emit('authenticated', user)
  } catch (err) {
    if (isAuthFailure(err)) {
      await apiBridge.setSession(null)
    }
    notice.value = { text: err instanceof Error ? err.message : t('auth.opFailed'), error: true }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="auth-page">
    <div class="auth-card">
      <div class="auth-card__brand">
        <img class="auth-card__mark" :src="logo" alt="Modern Chat" width="32" height="32" />
        <span class="auth-card__product">{{ site?.name || apiBridge.appNameEn }}</span>
      </div>

      <h1 class="auth-card__title">{{ isLogin ? t('auth.loginTitle') : t('auth.registerTitle') }}</h1>

      <p v-if="submitting" class="auth-card__notice is-loading">
        <i class="auth-card__spinner" aria-hidden="true" />
        {{ t('desktop.signingInTo', { name: submittingName }) }}
      </p>
      <p v-else-if="notice" class="auth-card__notice" :class="{ 'is-error': notice.error }">
        {{ notice.text }}
      </p>

      <form class="auth-card__form" novalidate @submit.prevent="submit">
        <div class="field" :class="{ 'is-invalid': errors.username }">
          <div class="field__box">
            <svg class="field__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="8" r="3.5" stroke="currentColor" stroke-width="1.6" />
              <path d="M5 19c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            <input
              v-model="loginForm.username"
              v-if="isLogin"
              type="text"
              autocomplete="username"
              maxlength="20"
              :placeholder="t('auth.username')"
            />
            <input
              v-model="registerForm.username"
              v-else
              type="text"
              autocomplete="username"
              maxlength="20"
              :placeholder="t('auth.username')"
            />
          </div>
          <span v-if="errors.username" class="field__error">{{ errors.username }}</span>
        </div>

        <template v-if="!isLogin">
          <div class="field" :class="{ 'is-invalid': errors.nickname }">
            <div class="field__box">
              <svg class="field__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M4 18c0-3.2 3.6-5.5 8-5.5s8 2.3 8 5.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                <rect x="8" y="4" width="8" height="8" rx="2" stroke="currentColor" stroke-width="1.6" />
              </svg>
              <input v-model="registerForm.nickname" type="text" maxlength="24" :placeholder="t('auth.nickname')" />
            </div>
            <span v-if="errors.nickname" class="field__error">{{ errors.nickname }}</span>
          </div>

          <div v-if="needEmail" class="field" :class="{ 'is-invalid': errors.email }">
            <div class="field__box">
              <svg class="field__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2" stroke="currentColor" stroke-width="1.6" />
                <path d="m4 7 8 6 8-6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <input v-model="registerForm.email" type="email" :placeholder="t('auth.email')" />
            </div>
            <span v-if="errors.email" class="field__error">{{ errors.email }}</span>
          </div>

          <div v-if="needEmailVerify" class="field" :class="{ 'is-invalid': errors.emailCode }">
            <div class="code-row">
              <div class="field__box">
                <input v-model="registerForm.emailCode" type="text" maxlength="6" :placeholder="t('auth.emailCode')" />
              </div>
              <button
                type="button"
                class="code-btn"
                :disabled="sendingCode || cooldown > 0"
                @click="sendEmailCode"
              >
                {{ cooldown > 0 ? t('auth.resendIn', { n: cooldown }) : sendingCode ? t('desktop.sendingCode') : t('auth.sendCode') }}
              </button>
            </div>
            <span v-if="errors.emailCode" class="field__error">{{ errors.emailCode }}</span>
          </div>

          <div v-if="needInvite" class="field" :class="{ 'is-invalid': errors.inviteCode }">
            <div class="field__box">
              <input v-model="registerForm.inviteCode" type="text" :placeholder="t('auth.inviteCode')" />
            </div>
            <span v-if="errors.inviteCode" class="field__error">{{ errors.inviteCode }}</span>
          </div>
        </template>

        <div class="field" :class="{ 'is-invalid': errors.password }">
          <div class="field__box">
            <svg class="field__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="10" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.6" />
              <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
            </svg>
            <input
              v-model="loginForm.password"
              v-if="isLogin"
              type="password"
              autocomplete="current-password"
              :placeholder="t('auth.password')"
            />
            <input
              v-model="registerForm.password"
              v-else
              type="password"
              autocomplete="new-password"
              :placeholder="t('auth.password')"
            />
          </div>
          <span v-if="errors.password" class="field__error">{{ errors.password }}</span>
          <p v-if="!isLogin" class="auth-card__help">{{ t('auth.passwordHelp') }}</p>
        </div>

        <template v-if="!isLogin">
          <div class="field" :class="{ 'is-invalid': errors.confirm }">
            <div class="field__box">
              <svg class="field__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="5" y="10" width="14" height="10" rx="2" stroke="currentColor" stroke-width="1.6" />
                <path d="M8 10V7a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
              </svg>
              <input v-model="registerForm.confirm" type="password" autocomplete="new-password" :placeholder="t('auth.confirmPassword')" />
            </div>
            <span v-if="errors.confirm" class="field__error">{{ errors.confirm }}</span>
          </div>
        </template>

        <button class="auth-card__submit" type="submit" :disabled="submitting">
          {{ submitting ? t('common.loading') : isLogin ? t('auth.actionLogin') : t('auth.actionRegister') }}
        </button>
      </form>

      <div class="auth-card__links">
        <template v-if="isLogin">
          <span>{{ t('auth.forgot') }}</span>
          <button v-if="site?.allowRegister !== false" type="button" class="link-btn" @click="switchMode('register')">{{ t('auth.signupLink') }}</button>
        </template>
        <template v-else>
          <span>{{ t('auth.haveAccount') }}</span>
          <button type="button" class="link-btn" @click="switchMode('login')">{{ t('auth.loginLink') }}</button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.auth-page {
  position: relative;
  z-index: 1;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  overflow-y: auto;
}

.auth-card {
  width: 100%;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 36px 32px 28px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 20px 60px #00000066;
  animation: form-in 0.24s ease-out;
}

.auth-card__brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.auth-card__mark {
  width: 32px;
  height: 32px;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 0 0 1px var(--border);
}

.auth-card__product {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--muted);
}

.auth-card__title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  text-align: center;
  line-height: 1.3;
}

.auth-card__notice {
  margin: 0;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--muted);
  background: var(--hover);
  border: 1px solid var(--border);
}

.auth-card__notice.is-error {
  color: #f66;
  border-color: #f66464;
  background: #f664641a;
}
.auth-card__notice.is-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--td-brand-color);
  border-color: var(--td-brand-color);
  background: var(--brand-soft);
}
.auth-card__spinner {
  width: 14px;
  height: 14px;
  flex: none;
  border: 2px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }

.auth-card__form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin: 0;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field__box {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  transition: border-color 0.15s, box-shadow 0.15s;
}

.field__box:focus-within {
  border-color: var(--brand);
  box-shadow: 0 0 0 2px var(--brand-soft);
}

.field.is-invalid .field__box {
  border-color: #e05555;
}

.field__icon {
  width: 18px;
  height: 18px;
  flex: none;
  color: var(--muted);
}

.field__box input {
  flex: 1;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--fg);
  font: inherit;
  font-size: 14px;
}

.field__box input::placeholder {
  color: var(--muted);
}

.field__error {
  font-size: 12px;
  color: #f66;
}

.code-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.code-row .field__box {
  flex: 1;
  min-width: 0;
}

.code-btn {
  height: 44px;
  flex: none;
  padding: 0 12px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--hover);
  color: var(--fg);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.code-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.auth-card__help {
  margin: 0;
  font-size: 12px;
  color: var(--muted);
  line-height: 1.4;
}

.auth-card__submit {
  height: 44px;
  margin-top: 4px;
  border: 0;
  border-radius: 6px;
  background: var(--brand);
  color: #fff;
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.15s, opacity 0.15s;
}

.auth-card__submit:hover:not(:disabled) {
  background: var(--brand-hover);
}

.auth-card__submit:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.auth-card__links {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding-top: 18px;
  border-top: 1px solid var(--border);
  font-size: 13px;
  color: var(--muted);
}

.link-btn {
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: var(--link);
  cursor: pointer;
}

.link-btn:hover {
  text-decoration: underline;
}

@keyframes form-in {
  from { opacity: 0.4; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
