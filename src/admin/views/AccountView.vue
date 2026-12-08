<script setup lang="ts">
import { ref } from 'vue'
import { MIN_PASSWORD_LENGTH } from '../../shared/password.ts'
import { api, ApiError } from '../api.ts'
import { session, toast } from '../store.ts'

const current = ref('')
const next = ref('')
const repeat = ref('')
const error = ref('')
const busy = ref(false)

async function submit() {
  error.value = ''
  if (next.value.length < MIN_PASSWORD_LENGTH)
    return (error.value = `La nueva contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`)
  if (next.value !== repeat.value) return (error.value = 'Las contraseñas nuevas no coinciden.')
  busy.value = true
  try {
    await api.post('/password', { current: current.value, next: next.value })
    current.value = next.value = repeat.value = ''
    toast('Contraseña cambiada. Se cerró la sesión en tus otros dispositivos.')
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : 'No se pudo cambiar.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="page narrow">
    <header class="page-head">
      <div>
        <h1>Mi cuenta</h1>
        <p class="muted">{{ session.user?.name }} · {{ session.user?.email }}</p>
      </div>
    </header>

    <form class="card form" @submit.prevent="submit">
      <h2 class="card-title">Cambiar contraseña</h2>
      <label class="field">
        <span class="label">Contraseña actual</span>
        <input v-model="current" type="password" autocomplete="current-password" required />
      </label>
      <label class="field">
        <span class="label">Nueva contraseña</span>
        <input v-model="next" type="password" autocomplete="new-password" required />
        <span class="help">Al menos {{ MIN_PASSWORD_LENGTH }} caracteres. Una frase de varias palabras es fácil de recordar y segura.</span>
      </label>
      <label class="field">
        <span class="label">Repite la nueva contraseña</span>
        <input v-model="repeat" type="password" autocomplete="new-password" required />
      </label>
      <p v-if="error" class="error-box">{{ error }}</p>
      <div><button class="btn primary" :disabled="busy">{{ busy ? 'Guardando…' : 'Cambiar contraseña' }}</button></div>
    </form>
  </div>
</template>
