<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import type { Collection } from '../../shared/config.ts'
import { emptyData, validate } from '../../shared/validate.ts'
import { changes } from '../diff.ts'
import { api, ApiError, type AdminEntry, type Revision } from '../api.ts'
import { session, siteLocales, timeAgo, toast } from '../store.ts'
import FieldInput from './FieldInput.vue'
import StatusBadge from './StatusBadge.vue'

const props = defineProps<{ collection: Collection; title: string }>()
const entry = defineModel<AdminEntry>('entry', { required: true })
const emit = defineEmits<{ delete: [] }>()

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v))
const form = ref<Record<string, unknown>>(clone(entry.value.data))
const slug = ref(entry.value.slug)
const baseline = ref(JSON.stringify(entry.value.data))
const busy = ref<'' | 'save' | 'publish' | 'unpublish' | 'restore'>('')
const showErrors = ref(false)

const dirty = computed(() => JSON.stringify(form.value) !== baseline.value || slug.value !== entry.value.slug)
const problems = computed(() => validate(props.collection.fields, form.value, '', siteLocales.value))
/** Problemas por idioma, para marcar en el selector el idioma que tiene algo pendiente. */
const problemsIn = (l: string) =>
  problems.value.filter((p) => (p.path.includes('@') ? p.path.endsWith(`@${l}`) : l === siteLocales.value?.default)).length
const errors = computed(() =>
  showErrors.value ? Object.fromEntries(problems.value.map((p) => [p.path, p.message])) : {},
)
const status = computed(() => (dirty.value && entry.value.status === 'published' ? 'changed' : entry.value.status))

function accept(next: AdminEntry) {
  entry.value = next
  form.value = clone(next.data)
  slug.value = next.slug
  baseline.value = JSON.stringify(next.data)
}

function fail(e: unknown, fallback: string) {
  if (e instanceof ApiError && e.body.problems) showErrors.value = true
  if (e instanceof ApiError && e.status === 401) return // el aviso lo da la redirección al login
  toast(e instanceof ApiError ? e.message : fallback, 'error')
}

async function save(quiet = false) {
  if (!dirty.value) return true
  busy.value = 'save'
  try {
    const res = await api.put<{ entry: AdminEntry }>(`/entries/${entry.value.id}`, {
      data: form.value,
      version: entry.value.version,
      slug: slug.value,
    })
    accept(res.entry)
    if (!quiet) toast(entry.value.status === 'draft' ? 'Borrador guardado' : 'Guardado. Recuerda publicar para que se vea en el sitio.')
    return true
  } catch (e) {
    fail(e, 'No se pudo guardar.')
    return false
  } finally {
    busy.value = ''
  }
}

async function publish() {
  if (problems.value.length) {
    showErrors.value = true
    toast('Revisa los campos marcados en rojo antes de publicar.', 'error')
    await nextTick()
    document.querySelector('.field.has-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    return
  }
  if (!(await save(true))) return
  busy.value = 'publish'
  try {
    const res = await api.post<{ entry: AdminEntry }>(`/entries/${entry.value.id}/publish`, {
      version: entry.value.version,
    })
    accept(res.entry)
    showErrors.value = false
    toast('¡Publicado! Los cambios ya están en camino al sitio.')
  } catch (e) {
    fail(e, 'No se pudo publicar.')
  } finally {
    busy.value = ''
  }
}

async function unpublish() {
  if (!confirm('¿Ocultar esto del sitio? Lo mantienes guardado como borrador y puedes volver a publicarlo cuando quieras.')) return
  busy.value = 'unpublish'
  try {
    accept((await api.post<{ entry: AdminEntry }>(`/entries/${entry.value.id}/unpublish`)).entry)
    toast('Ya no se muestra en el sitio')
  } catch (e) {
    fail(e, 'No se pudo ocultar.')
  } finally {
    busy.value = ''
  }
}

function revert() {
  if (!confirm('¿Descartar los cambios que no has guardado?')) return
  form.value = clone(entry.value.data)
  slug.value = entry.value.slug
  showErrors.value = false
}

/** Para que el padre pueda salir sin el aviso (por ejemplo, tras eliminar). */
function discard() {
  baseline.value = JSON.stringify(form.value)
  slug.value = entry.value.slug
}
defineExpose({ discard })

// --- Historial ---------------------------------------------------------------

const historyOpen = ref(false)
const revisions = ref<Revision[]>([])
// Cada versión contra la anterior (la lista viene de la más nueva a la más vieja).
const revisionChanges = computed(() =>
  revisions.value.map((r, i) =>
    changes(
      props.collection.fields,
      revisions.value[i + 1]?.data ?? emptyData(props.collection.fields, siteLocales.value),
      r.data,
      siteLocales.value,
    ),
  ),
)
const actionLabel: Record<Revision['action'], string> = {
  save: 'Guardado',
  publish: 'Publicado',
  unpublish: 'Ocultado del sitio',
  restore: 'Restaurado',
}

async function openHistory() {
  historyOpen.value = true
  revisions.value = (await api.get<{ revisions: Revision[] }>(`/entries/${entry.value.id}/revisions`)).revisions
}

async function restore(rev: Revision) {
  const msg = dirty.value
    ? 'Tienes cambios sin guardar que se perderán. ¿Volver a esta versión?'
    : '¿Volver a esta versión? Quedará como borrador; luego decides si publicarla.'
  if (!confirm(msg)) return
  busy.value = 'restore'
  try {
    const res = await api.post<{ entry: AdminEntry }>(`/entries/${entry.value.id}/restore`, {
      revisionId: rev.id,
      version: entry.value.version,
    })
    accept(res.entry)
    historyOpen.value = false
    toast('Versión restaurada como borrador')
  } catch (e) {
    fail(e, 'No se pudo restaurar.')
  } finally {
    busy.value = ''
  }
}

// --- Protección contra perder cambios -----------------------------------------

// Copia en el navegador de lo no guardado: sobrevive a una sesión vencida, una pestaña cerrada o un corte.
const backupKey = `atril:sin-guardar:${entry.value.id}`
interface Backup {
  data: Record<string, unknown>
  slug: string
  version: number
}

function readBackup(): Backup | null {
  try {
    return JSON.parse(localStorage.getItem(backupKey) ?? 'null')
  } catch {
    return null
  }
}

let backupTimer: ReturnType<typeof setTimeout> | undefined
watch([form, slug, dirty], () => {
  clearTimeout(backupTimer)
  if (!dirty.value) return localStorage.removeItem(backupKey)
  backupTimer = setTimeout(() => {
    const b: Backup = { data: form.value, slug: slug.value, version: entry.value.version }
    localStorage.setItem(backupKey, JSON.stringify(b))
  }, 400)
}, { deep: true })

// Solo se recupera si nadie guardó encima mientras tanto; si no, pisaría trabajo ajeno.
const backup = readBackup()
if (backup?.version === entry.value.version && JSON.stringify(backup.data) !== baseline.value) {
  form.value = backup.data
  slug.value = backup.slug
  onMounted(() => toast('Recuperamos cambios que no alcanzaste a guardar. Revísalos y guarda.'))
} else if (backup) {
  localStorage.removeItem(backupKey)
}

// "Nuevo" crea la entrada al tiro; si se sale sin haberla guardado nunca, no debe quedar un "Sin título".
const neverSaved = () => props.collection.type === 'list' && entry.value.version === 1 && !entry.value.publishedAt

onBeforeRouteLeave(async () => {
  // Si la sesión venció, se sale sin preguntar: los cambios quedan en la copia del navegador.
  if (!session.user) return
  if (dirty.value && !confirm('Tienes cambios sin guardar. ¿Salir de todos modos?')) return false
  if (neverSaved()) {
    clearTimeout(backupTimer)
    localStorage.removeItem(backupKey)
    await api.del(`/entries/${entry.value.id}`).catch(() => {})
  }
})
const beforeUnload = (e: BeforeUnloadEvent) => {
  if (dirty.value) e.preventDefault()
}
const shortcut = (e: KeyboardEvent) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    save()
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  window.addEventListener('keydown', shortcut)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('keydown', shortcut)
})
</script>

<template>
  <div class="editor">
    <header class="page-head">
      <div>
        <h1>{{ title }}</h1>
        <p v-if="collection.description && collection.type === 'single'" class="muted">{{ collection.description }}</p>
      </div>
      <div v-if="siteLocales" class="lang-switch" role="group" aria-label="Idioma que estás editando">
        <button
          v-for="l in siteLocales.list"
          :key="l"
          type="button"
          :class="{ active: session.editLocale === l }"
          :aria-pressed="session.editLocale === l"
          @click="session.editLocale = l"
        >
          {{ l.toUpperCase() }}
          <span v-if="showErrors && problemsIn(l)" class="lang-dot" :title="`Falta algo en ${l.toUpperCase()}`" />
        </button>
      </div>
    </header>

    <div class="editor-grid">
      <form class="card form" @submit.prevent="save()">
        <FieldInput
          v-for="(field, key) in collection.fields"
          :key="key"
          v-model="form[key]"
          :field="field"
          :path="String(key)"
          :errors="errors"
        />

        <details v-if="collection.type === 'list'" class="advanced">
          <summary>Opciones avanzadas</summary>
          <label class="field">
            <span class="label">Dirección en el sitio (slug)</span>
            <input v-model="slug" />
            <span class="help">Es la parte final del enlace. Cámbiala solo si sabes que nadie tiene guardado el enlace antiguo.</span>
          </label>
        </details>
      </form>

      <aside class="side">
        <div class="card side-card">
          <div class="side-status">
            <StatusBadge :status="status" />
            <span v-if="dirty" class="dot-unsaved">Sin guardar</span>
          </div>
          <p class="muted small">
            <template v-if="entry.publishedAt">Publicado {{ timeAgo(entry.publishedAt) }}.</template>
            <template v-else>Todavía no se publica.</template>
            Editado {{ timeAgo(entry.updatedAt) }}.
          </p>

          <div class="actions">
            <button class="btn primary block" :disabled="!!busy || (status === 'published' && !dirty)" @click="publish">
              {{ busy === 'publish' ? 'Publicando…' : status === 'published' && !dirty ? 'Todo publicado ✓' : 'Publicar' }}
            </button>
            <button class="btn block" :disabled="!!busy || !dirty" @click="save()">
              {{ busy === 'save' ? 'Guardando…' : 'Guardar borrador' }}
            </button>
            <button v-if="dirty" class="btn ghost block" :disabled="!!busy" @click="revert">Descartar cambios</button>
          </div>

          <div v-if="showErrors && problems.length" class="problems">
            <p class="problems-title">Para publicar falta:</p>
            <ul>
              <li v-for="p in problems" :key="p.path">{{ p.message }}</li>
            </ul>
          </div>
        </div>

        <div class="side-links">
          <button class="as-link" @click="openHistory">Ver historial de cambios</button>
          <button v-if="entry.publishedAt" class="as-link" :disabled="!!busy" @click="unpublish">Ocultar del sitio</button>
          <button v-if="collection.type === 'list'" class="as-link danger" @click="emit('delete')">Eliminar</button>
          <a v-if="session.site?.url" :href="session.site.url" target="_blank" rel="noopener">Ver el sitio ↗</a>
        </div>
      </aside>
    </div>

    <!-- Barra fija en móvil -->
    <div class="mobile-bar">
      <button class="btn" :disabled="!!busy || !dirty" @click="save()">Guardar</button>
      <button class="btn primary" :disabled="!!busy || (status === 'published' && !dirty)" @click="publish">
        {{ status === 'published' && !dirty ? 'Publicado ✓' : 'Publicar' }}
      </button>
    </div>

    <div v-if="historyOpen" class="drawer-backdrop" @click.self="historyOpen = false">
      <aside class="drawer" role="dialog" aria-label="Historial">
        <header class="drawer-head">
          <h2>Historial</h2>
          <button class="icon-btn" aria-label="Cerrar" @click="historyOpen = false">✕</button>
        </header>
        <p class="muted small">Puedes volver a cualquier versión. Se restaura como borrador.</p>
        <ul class="history">
          <li v-for="(r, i) in revisions" :key="r.id">
            <div class="history-main">
              <div>
                <strong>{{ actionLabel[r.action] }}</strong>
                <span class="muted small"> · {{ r.userName ?? 'Alguien' }}<template v-if="r.via"> vía {{ r.via }}</template> · {{ timeAgo(r.createdAt) }}</span>
              </div>
              <ul v-if="revisionChanges[i].length" class="changes small">
                <li v-for="ch in revisionChanges[i].slice(0, 4)" :key="ch.label">
                  <span class="change-label">{{ ch.label }}:</span>
                  <span class="change-before">{{ ch.before }}</span> → {{ ch.after }}
                </li>
                <li v-if="revisionChanges[i].length > 4" class="muted">y {{ revisionChanges[i].length - 4 }} más</li>
              </ul>
              <p v-else-if="r.action === 'save'" class="changes small">Sin cambios en el contenido (por ejemplo, solo la dirección).</p>
            </div>
            <button v-if="i > 0 || dirty" class="btn small" :disabled="!!busy" @click="restore(r)">Volver a esta</button>
            <span v-else class="muted small">Actual</span>
          </li>
          <li v-if="!revisions.length" class="muted">Aún no hay cambios guardados.</li>
        </ul>
      </aside>
    </div>
  </div>
</template>
