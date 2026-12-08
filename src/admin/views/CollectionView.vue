<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { TRASH_DAYS } from '../../shared/config.ts'
import { api, ApiError, type AdminEntry, type ListItem, type TrashItem } from '../api.ts'
import EntryEditor from '../components/EntryEditor.vue'
import StatusBadge from '../components/StatusBadge.vue'
import { session, timeAgo, toast } from '../store.ts'

const route = useRoute()
const router = useRouter()
const name = computed(() => String(route.params.collection))
const collection = computed(() => session.collections[name.value])

const entry = ref<AdminEntry | null>(null)
const items = ref<ListItem[]>([])
const trash = ref<TrashItem[]>([])
const loading = ref(true)
const creating = ref(false)

async function load() {
  const res = await api.get<{ entry?: AdminEntry; items?: ListItem[]; trash?: TrashItem[] }>(
    `/collections/${name.value}`,
  )
  entry.value = res.entry ?? null
  items.value = res.items ?? []
  trash.value = res.trash ?? []
  loading.value = false
}

onMounted(() => (collection.value ? load() : router.replace('/')))

async function recover(item: TrashItem) {
  try {
    const res = await api.post<{ published: boolean }>(`/entries/${item.id}/recover`)
    await load()
    toast(res.published ? `"${item.title}" volvió y ya se ve otra vez en el sitio.` : `"${item.title}" volvió como borrador.`)
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No se pudo recuperar.', 'error')
  }
}

const daysLeft = (iso: string) => Math.max(1, Math.ceil((Date.parse(iso) - Date.now()) / 864e5))

async function create() {
  creating.value = true
  try {
    const { entry } = await api.post<{ entry: AdminEntry }>(`/collections/${name.value}/entries`)
    router.push(`/c/${name.value}/${entry.id}`)
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No se pudo crear.', 'error')
    creating.value = false
  }
}

// --- Orden: arrastrar o usar las flechas ------------------------------------

const dragging = ref<number | null>(null)

async function saveOrder() {
  try {
    await api.post(`/collections/${name.value}/order`, { ids: items.value.map((i) => i.id) })
    toast('Orden guardado')
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No se pudo guardar el orden.', 'error')
  }
}

function move(from: number, to: number) {
  if (to < 0 || to >= items.value.length || from === to) return
  const [it] = items.value.splice(from, 1)
  items.value.splice(to, 0, it)
}

function onDrop(to: number) {
  if (dragging.value === null) return
  move(dragging.value, to)
  dragging.value = null
  saveOrder()
}
</script>

<template>
  <div v-if="collection" class="page">
    <div v-if="loading" class="loading">Cargando…</div>

    <!-- Página única: el formulario directamente -->
    <EntryEditor
      v-else-if="collection.type === 'single' && entry"
      v-model:entry="entry"
      :collection="collection"
      :title="collection.label"
    />

    <!-- Lista de entradas -->
    <template v-else-if="collection.type === 'list'">
      <header class="page-head">
        <div>
          <h1>{{ collection.label }}</h1>
          <p v-if="collection.description" class="muted">{{ collection.description }}</p>
        </div>
        <button class="btn primary" :disabled="creating" @click="create">
          + Nuevo {{ collection.singular }}
        </button>
      </header>

      <div v-if="!items.length" class="empty card">
        <p>Todavía no hay {{ collection.label.toLowerCase() }}.</p>
        <button class="btn primary" :disabled="creating" @click="create">Crear el primero</button>
      </div>

      <ul v-else class="rows card">
        <li
          v-for="(item, i) in items"
          :key="item.id"
          class="row"
          :class="{ dragging: dragging === i }"
          draggable="true"
          @dragstart="dragging = i"
          @dragend="dragging = null"
          @dragover.prevent
          @drop.prevent="onDrop(i)"
        >
          <span class="handle" aria-hidden="true" title="Arrastra para ordenar">⋮⋮</span>
          <RouterLink :to="`/c/${name}/${item.id}`" class="row-main">
            <span class="row-title">{{ item.title }}</span>
            <span class="muted small">Editado {{ timeAgo(item.updatedAt) }}</span>
          </RouterLink>
          <StatusBadge :status="item.status" />
          <span class="row-order">
            <button class="icon-btn" :disabled="i === 0" aria-label="Subir" @click="move(i, i - 1); saveOrder()">↑</button>
            <button class="icon-btn" :disabled="i === items.length - 1" aria-label="Bajar" @click="move(i, i + 1); saveOrder()">↓</button>
          </span>
        </li>
      </ul>
      <p v-if="items.length > 1" class="muted small hint">El orden de esta lista es el orden en que aparecen en el sitio.</p>

      <details v-if="trash.length" class="trash">
        <summary>Papelera ({{ trash.length }})</summary>
        <p class="muted small">Lo eliminado se guarda aquí {{ TRASH_DAYS }} días antes de borrarse para siempre.</p>
        <ul class="rows card">
          <li v-for="t in trash" :key="t.id" class="row">
            <span class="row-main">
              <span class="row-title">{{ t.title }}</span>
              <span class="muted small">Eliminado {{ timeAgo(t.deletedAt) }} · se borra en {{ daysLeft(t.purgeAt) }} {{ daysLeft(t.purgeAt) === 1 ? 'día' : 'días' }}</span>
            </span>
            <button class="btn small" @click="recover(t)">Recuperar</button>
          </li>
        </ul>
      </details>
    </template>
  </div>
</template>
