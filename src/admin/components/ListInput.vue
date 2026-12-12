<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ImageValue, ListField } from '../../shared/config.ts'
import { inLocale } from '../../shared/i18n.ts'
import { emptyData } from '../../shared/validate.ts'
import { ApiError } from '../api.ts'
import { session, siteLocales, toast } from '../store.ts'
import { uploadImage } from '../upload.ts'
import FieldInput from './FieldInput.vue'

const props = defineProps<{ field: ListField; path: string; errors: Record<string, string> }>()
const items = defineModel<Record<string, unknown>[]>({ default: () => [] })
const open = ref<Set<number>>(new Set())
const error = computed(() => props.errors[props.path])
const full = computed(() => !!props.field.max && items.value.length >= props.field.max)

// Una lista cuyo único campo es una imagen es una galería: se suben varias fotos de una vez.
const imageKey = computed(() => {
  const keys = Object.keys(props.field.fields)
  return keys.length === 1 && props.field.fields[keys[0]].type === 'image' ? keys[0] : null
})
const imageOf = (item: Record<string, unknown>) =>
  imageKey.value ? (item[imageKey.value] as ImageValue | null) : null

const filesInput = ref<HTMLInputElement | null>(null)
const progress = ref('')

async function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  let files = [...(input.files ?? [])].filter((f) => f.type.startsWith('image/'))
  input.value = ''
  const key = imageKey.value
  if (!key || !files.length) return
  const room = props.field.max ? props.field.max - items.value.length : files.length
  if (files.length > room) {
    toast(`Caben ${room} ${room === 1 ? 'foto más' : 'fotos más'}; se subirán solo las primeras.`, 'error')
    files = files.slice(0, room)
  }
  let failed = 0
  // Lista propia: defineModel no refleja la asignación hasta que el padre vuelve a renderizar.
  let next = items.value
  for (const [n, file] of files.entries()) {
    progress.value = `Subiendo ${n + 1} de ${files.length}…`
    try {
      const image = await uploadImage(file)
      next = [...next, { ...emptyData(props.field.fields, siteLocales.value), [key]: image }]
      items.value = next
    } catch (err) {
      failed++
      if (err instanceof ApiError && err.status === 401) break
    }
  }
  progress.value = ''
  if (failed) toast(`No se pudo subir ${failed === 1 ? '1 foto' : `${failed} fotos`}. Inténtalo otra vez.`, 'error')
  else toast('Fotos agregadas. Describe cada una antes de publicar.')
}

function titleOf(item: Record<string, unknown>, i: number) {
  const img = imageOf(item)
  if (img) return img.alt || `Foto ${i + 1}`
  const key = props.field.itemLabel
  const raw = key ? item[key] : null
  const v = siteLocales.value ? inLocale(raw, session.editLocale, siteLocales.value) : raw
  return (typeof v === 'string' && v) || (typeof v === 'number' ? String(v) : '') || `Elemento ${i + 1}`
}

function hasError(i: number) {
  const prefix = `${props.path}.${i}.`
  return Object.keys(props.errors).some((k) => k.startsWith(prefix))
}

function add() {
  // defineModel actualiza su valor cuando el padre vuelve a renderizar: el índice se calcula antes.
  const index = items.value.length
  items.value = [...items.value, emptyData(props.field.fields, siteLocales.value)]
  open.value = new Set([...open.value, index])
}
function remove(i: number) {
  if (!confirm(`¿Quitar "${titleOf(items.value[i], i)}"?`)) return
  items.value = items.value.filter((_, j) => j !== i)
  open.value = new Set()
}
function move(i: number, to: number) {
  const next = [...items.value]
  const [it] = next.splice(i, 1)
  next.splice(to, 0, it)
  items.value = next
  open.value = new Set()
}
function toggle(i: number) {
  const s = new Set(open.value)
  s.has(i) ? s.delete(i) : s.add(i)
  open.value = s
}
</script>

<template>
  <fieldset class="field list-field" :class="{ 'has-error': error }">
    <legend class="label">
      {{ field.label }}<span v-if="field.required" class="req"> *</span>
      <span class="muted small"> · {{ items.length }}{{ field.max ? ` de ${field.max}` : '' }}</span>
    </legend>
    <span v-if="field.help" class="help">{{ field.help }}</span>

    <div v-for="(item, i) in items" :key="i" class="list-item" :class="{ open: open.has(i) || hasError(i), 'item-error': hasError(i) }">
      <div class="list-item-head">
        <button type="button" class="list-item-toggle" :aria-expanded="open.has(i)" @click="toggle(i)">
          <span class="chev" aria-hidden="true">›</span>
          <img v-if="imageOf(item)" :src="imageOf(item)!.url" alt="" class="list-thumb" />
          <span class="list-item-title">{{ titleOf(item, i) }}</span>
        </button>
        <button type="button" class="icon-btn" :disabled="i === 0" aria-label="Subir" @click="move(i, i - 1)">↑</button>
        <button type="button" class="icon-btn" :disabled="i === items.length - 1" aria-label="Bajar" @click="move(i, i + 1)">↓</button>
        <button type="button" class="icon-btn danger" aria-label="Quitar" @click="remove(i)">✕</button>
      </div>
      <div v-if="open.has(i) || hasError(i)" class="list-item-body">
        <FieldInput
          v-for="(sub, key) in field.fields"
          :key="key"
          v-model="item[key]"
          :field="sub"
          :path="`${path}.${i}.${key}`"
          :errors="errors"
        />
      </div>
    </div>

    <div v-if="imageKey" class="list-actions">
      <input ref="filesInput" type="file" accept="image/*" multiple hidden @change="onFiles" />
      <button type="button" class="btn small" :disabled="full || !!progress" @click="filesInput?.click()">
        {{ progress || '+ Agregar fotos' }}
      </button>
      <span class="muted small">Puedes elegir varias a la vez.</span>
    </div>
    <button v-else type="button" class="btn small" :disabled="full" @click="add">+ Agregar</button>
    <span v-if="error" class="error">{{ error }}</span>
  </fieldset>
</template>
