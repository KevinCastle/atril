<script setup lang="ts">
import { computed } from 'vue'
import type { Field, ImageValue } from '../../shared/config.ts'
import { isLocalized } from '../../shared/i18n.ts'
import { session, siteLocales } from '../store.ts'
import ImageInput from './ImageInput.vue'
import ListInput from './ListInput.vue'
import RichText from './RichText.vue'

const props = defineProps<{ field: Field; path: string; errors: Record<string, string> }>()
const model = defineModel<unknown>()

// Con varios idiomas, un campo traducido guarda { en: …, es: … } y aquí se edita el idioma elegido.
type Data = Record<string, unknown>
const locales = siteLocales
const localized = computed(() => !!locales.value && isLocalized(props.field, locales.value))
const lang = computed(() => session.editLocale)
const isMain = computed(() => !locales.value || lang.value === locales.value.default)
const value = computed({
  get: () => (localized.value ? (model.value as Data | null)?.[lang.value] : model.value),
  set: (v: unknown) => {
    model.value = localized.value ? { ...((model.value as Data | null) ?? {}), [lang.value]: v } : v
  },
})
const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.replace(/<[^>]*>/g, '').trim())
/** Falta la traducción: el sitio mostrará el idioma principal. */
const untranslated = computed(
  () =>
    localized.value &&
    !isMain.value &&
    blank(value.value) &&
    !blank((model.value as Data | null)?.[locales.value!.default]),
)
/** Campo que no se traduce, visto mientras se edita otro idioma. */
const shared = computed(() => !!locales.value && !localized.value && !isMain.value)

const errorPath = computed(() => (localized.value && !isMain.value ? `${props.path}@${lang.value}` : props.path))
const error = computed(() => props.errors[errorPath.value])
const inputId = computed(() => `f-${props.path.replace(/\./g, '-')}`)

const text = computed({
  get: () => (typeof value.value === 'string' ? value.value : ''),
  set: (v: string) => (value.value = v),
})
const num = computed({
  get: () => (typeof value.value === 'number' ? value.value : ''),
  set: (v: number | string) => (value.value = v === '' || v === null ? null : Number(v)),
})
const date = computed({
  get: () => (typeof value.value === 'string' ? value.value : ''),
  set: (v: string) => (value.value = v || null),
})
const options = computed(() => {
  if (props.field.type !== 'select') return []
  const o = props.field.options
  return Array.isArray(o) ? o.map((v) => [v, v] as const) : Object.entries(o as Record<string, string>)
})
const counter = computed(() => {
  const f = props.field
  if ((f.type === 'text' || f.type === 'textarea') && f.max) return `${text.value.length}/${f.max}`
  return ''
})
</script>

<template>
  <!-- Las listas e imágenes tienen su propio contenedor -->
  <ListInput
    v-if="field.type === 'list'"
    v-model="(model as Record<string, unknown>[])"
    :field="field"
    :path="path"
    :errors="errors"
  />

  <div v-else class="field" :class="{ 'has-error': error }">
    <div class="label-row">
      <label v-if="field.type !== 'boolean'" :for="inputId" class="label">
        {{ field.label }}<span v-if="field.required && isMain" class="req" title="Obligatorio para publicar"> *</span>
        <span v-if="localized" class="lang-chip" :title="`Texto en ${lang.toUpperCase()}`">{{ lang.toUpperCase() }}</span>
      </label>
      <span v-if="counter" class="counter" :class="{ over: field.type !== 'boolean' && 'max' in field && field.max && text.length > field.max }">{{ counter }}</span>
    </div>

    <input
      v-if="field.type === 'text'"
      :id="inputId"
      v-model="text"
      type="text"
      :placeholder="field.placeholder"
    />
    <textarea
      v-else-if="field.type === 'textarea'"
      :id="inputId"
      v-model="text"
      :rows="field.rows ?? 4"
      :placeholder="field.placeholder"
    />
    <input
      v-else-if="field.type === 'url'"
      :id="inputId"
      v-model="text"
      type="url"
      inputmode="url"
      :placeholder="field.placeholder ?? 'https://'"
    />
    <input
      v-else-if="field.type === 'number'"
      :id="inputId"
      v-model="num"
      type="number"
      inputmode="decimal"
      :min="field.min"
      :max="field.max"
      :step="field.step ?? 'any'"
    />
    <input v-else-if="field.type === 'date'" :id="inputId" v-model="date" type="date" />
    <select v-else-if="field.type === 'select'" :id="inputId" v-model="value">
      <option :value="null">— Elegir —</option>
      <option v-for="[opt, label] in options" :key="opt" :value="opt">{{ label }}</option>
    </select>
    <label v-else-if="field.type === 'boolean'" class="switch">
      <input :id="inputId" v-model="value" type="checkbox" />
      <span class="switch-track" aria-hidden="true" />
      <span class="label">{{ field.label }}</span>
    </label>
    <!-- :key: el editor enriquecido se vuelve a crear al cambiar de idioma -->
    <RichText v-else-if="field.type === 'richtext'" :id="inputId" :key="lang" v-model="text" />
    <ImageInput v-else-if="field.type === 'image'" v-model="(value as ImageValue | null)" />

    <span v-if="untranslated" class="help untranslated">
      Sin traducir: el sitio mostrará el texto en {{ locales!.default.toUpperCase() }}.
    </span>
    <span v-else-if="shared" class="help">Es igual en todos los idiomas.</span>
    <span v-if="field.help" class="help">{{ field.help }}</span>
    <span v-if="error" class="error">{{ error }}</span>
  </div>
</template>
