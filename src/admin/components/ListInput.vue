<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ListField } from '../../shared/config.ts'
import { emptyData } from '../../shared/validate.ts'
import FieldInput from './FieldInput.vue'

const props = defineProps<{ field: ListField; path: string; errors: Record<string, string> }>()
const items = defineModel<Record<string, unknown>[]>({ default: () => [] })
const open = ref<Set<number>>(new Set())
const error = computed(() => props.errors[props.path])
const full = computed(() => !!props.field.max && items.value.length >= props.field.max)

function titleOf(item: Record<string, unknown>, i: number) {
  const key = props.field.itemLabel
  const v = key ? item[key] : null
  return (typeof v === 'string' && v) || (typeof v === 'number' ? String(v) : '') || `Elemento ${i + 1}`
}

function hasError(i: number) {
  const prefix = `${props.path}.${i}.`
  return Object.keys(props.errors).some((k) => k.startsWith(prefix))
}

function add() {
  // defineModel actualiza su valor cuando el padre vuelve a renderizar: el índice se calcula antes.
  const index = items.value.length
  items.value = [...items.value, emptyData(props.field.fields)]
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
          {{ titleOf(item, i) }}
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

    <button type="button" class="btn small" :disabled="full" @click="add">+ Agregar</button>
    <span v-if="error" class="error">{{ error }}</span>
  </fieldset>
</template>
