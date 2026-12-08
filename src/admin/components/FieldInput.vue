<script setup lang="ts">
import { computed } from 'vue'
import type { Field, ImageValue } from '../../shared/config.ts'
import ImageInput from './ImageInput.vue'
import ListInput from './ListInput.vue'
import RichText from './RichText.vue'

const props = defineProps<{ field: Field; path: string; errors: Record<string, string> }>()
const model = defineModel<unknown>()
const error = computed(() => props.errors[props.path])
const inputId = computed(() => `f-${props.path.replace(/\./g, '-')}`)

const text = computed({
  get: () => (typeof model.value === 'string' ? model.value : ''),
  set: (v: string) => (model.value = v),
})
const num = computed({
  get: () => (typeof model.value === 'number' ? model.value : ''),
  set: (v: number | string) => (model.value = v === '' || v === null ? null : Number(v)),
})
const date = computed({
  get: () => (typeof model.value === 'string' ? model.value : ''),
  set: (v: string) => (model.value = v || null),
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
        {{ field.label }}<span v-if="field.required" class="req" title="Obligatorio para publicar"> *</span>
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
    <select v-else-if="field.type === 'select'" :id="inputId" v-model="model">
      <option :value="null">— Elegir —</option>
      <option v-for="[value, label] in options" :key="value" :value="value">{{ label }}</option>
    </select>
    <label v-else-if="field.type === 'boolean'" class="switch">
      <input :id="inputId" v-model="model" type="checkbox" />
      <span class="switch-track" aria-hidden="true" />
      <span class="label">{{ field.label }}</span>
    </label>
    <RichText v-else-if="field.type === 'richtext'" :id="inputId" v-model="text" />
    <ImageInput v-else-if="field.type === 'image'" v-model="(model as ImageValue | null)" />

    <span v-if="field.help" class="help">{{ field.help }}</span>
    <span v-if="error" class="error">{{ error }}</span>
  </div>
</template>
