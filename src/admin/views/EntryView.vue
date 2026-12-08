<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { api, ApiError, type AdminEntry } from '../api.ts'
import EntryEditor from '../components/EntryEditor.vue'
import { session, toast } from '../store.ts'

const route = useRoute()
const router = useRouter()
const name = computed(() => String(route.params.collection))
const collection = computed(() => session.collections[name.value])
const entry = ref<AdminEntry | null>(null)
const missing = ref(false)
const editor = ref<InstanceType<typeof EntryEditor> | null>(null)

onMounted(async () => {
  try {
    entry.value = (await api.get<{ entry: AdminEntry }>(`/entries/${route.params.id}`)).entry
  } catch {
    missing.value = true
  }
})

const title = computed(() => {
  const c = collection.value
  if (!c || c.type !== 'list' || !entry.value) return ''
  return String(entry.value.data[c.titleField] || '') || `Nuevo ${c.singular}`
})

async function remove() {
  const c = collection.value
  if (!entry.value || c?.type !== 'list') return
  const ok = confirm(
    `¿Eliminar "${title.value}"?\n\nSe borra del panel y del sitio. Esto no se puede deshacer.`,
  )
  if (!ok) return
  try {
    await api.del(`/entries/${entry.value.id}`)
    editor.value?.discard()
    toast('Eliminado')
    router.push(`/c/${name.value}`)
  } catch (e) {
    toast(e instanceof ApiError ? e.message : 'No se pudo eliminar.', 'error')
  }
}
</script>

<template>
  <div v-if="collection" class="page">
    <RouterLink :to="`/c/${name}`" class="back">← {{ collection.label }}</RouterLink>
    <div v-if="missing" class="empty card">
      <p>Esta entrada ya no existe.</p>
    </div>
    <EntryEditor
      v-else-if="entry"
      ref="editor"
      v-model:entry="entry"
      :collection="collection"
      :title="title"
      @delete="remove"
    />
    <div v-else class="loading">Cargando…</div>
  </div>
</template>
