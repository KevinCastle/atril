<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, ApiError } from '../api.ts'
import { loadSession } from '../store.ts'

const route = useRoute()
const router = useRouter()
const email = ref('')
const password = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  error.value = ''
  busy.value = true
  try {
    await api.post('/login', { email: email.value, password: password.value })
    await loadSession()
    const r = typeof route.query.r === 'string' && route.query.r.startsWith('/') ? route.query.r : '/'
    router.replace(r)
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'No pudimos iniciar sesión.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="login card" @submit.prevent="submit">
    <span class="brand-mark big" aria-hidden="true">A</span>
    <h1>Entrar al panel</h1>
    <p class="muted">Aquí editas el contenido de tu sitio.</p>

    <label class="field">
      <span class="label">Correo</span>
      <input v-model="email" type="email" autocomplete="username" required autofocus />
    </label>
    <label class="field">
      <span class="label">Contraseña</span>
      <input v-model="password" type="password" autocomplete="current-password" required />
    </label>

    <p v-if="error" class="error-box">{{ error }}</p>
    <button class="btn primary block" :disabled="busy">{{ busy ? 'Entrando…' : 'Entrar' }}</button>
  </form>
</template>
