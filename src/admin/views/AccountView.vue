<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { MIN_PASSWORD_LENGTH } from '../../shared/password.ts'
import { api, ApiError, type Assistant } from '../api.ts'
import { session, timeAgo, toast } from '../store.ts'

// --- Asistentes conectados ---------------------------------------------------

const assistants = ref<Assistant[] | null>(null)
const mcpUrl = `${location.origin}/mcp`

async function loadAssistants() {
  try {
    assistants.value = (await api.get<{ assistants: Assistant[] }>('/assistants')).assistants
  } catch {
    assistants.value = []
  }
}
onMounted(loadAssistants)

async function copyUrl() {
  try {
    await navigator.clipboard.writeText(mcpUrl)
    toast('Dirección copiada.')
  } catch {
    toast('No se pudo copiar. Selecciónala y cópiala a mano.', 'error')
  }
}

async function disconnect(a: Assistant) {
  if (!confirm(`¿Desconectar ${a.name}? Dejará de poder editar el contenido hasta que lo vuelvas a conectar.`)) return
  try {
    await api.del(`/assistants/${encodeURIComponent(a.id)}`)
    assistants.value = (assistants.value ?? []).filter((x) => x.id !== a.id)
    toast(`${a.name} quedó desconectado.`)
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No se pudo desconectar.', 'error')
  }
}

// --- Contraseña --------------------------------------------------------------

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
    toast('Contraseña cambiada. Se cerró la sesión en tus otros dispositivos y se desconectaron los asistentes.')
    assistants.value = []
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

    <section class="card form">
      <h2 class="card-title">Asistentes conectados</h2>
      <p class="muted small">
        Puedes pedirle a Claude o ChatGPT que cambie el contenido por ti. Los cambios quedan como
        borrador y aparecen en el historial de cada página.
      </p>
      <ul v-if="assistants?.length" class="assistants">
        <li v-for="a in assistants" :key="a.id">
          <div>
            <strong>{{ a.name }}</strong>
            <span v-if="a.domain" class="muted small"> · {{ a.domain }}</span>
            <div class="muted small">
              {{ a.canPublish ? 'Puede editar y publicar' : 'Puede editar borradores' }} · conectado {{ timeAgo(a.connectedAt) }}
            </div>
          </div>
          <button type="button" class="btn small" @click="disconnect(a)">Desconectar</button>
        </li>
      </ul>
      <p v-else-if="assistants" class="muted small">Todavía no hay ninguno conectado.</p>
      <details class="connect-help">
        <summary>Cómo conectar uno</summary>
        <ol class="small">
          <li>Desde el computador: en Claude, entra a Personalizar → Conectores y agrega un conector personalizado. En ChatGPT, entra a Plugins y agrega uno propio.</li>
          <li>Pega esta dirección:
            <div class="copy-row">
              <code>{{ mcpUrl }}</code>
              <button type="button" class="btn small" @click="copyUrl">Copiar</button>
            </div>
          </li>
          <li>Se abrirá esta página para que entres con tu correo y des el permiso. Listo: después funciona también desde el teléfono.</li>
        </ol>
      </details>
    </section>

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
