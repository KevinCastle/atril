<script setup lang="ts">
import { ref } from 'vue'
import type { ImageValue } from '../../shared/config.ts'
import { api, ApiError } from '../api.ts'
import { toast } from '../store.ts'
import { uploadImage } from '../upload.ts'

const model = defineModel<ImageValue | null>({ default: null })
const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const galleryOpen = ref(false)
const gallery = ref<Array<{ key: string; url: string; filename: string; width: number | null; height: number | null }>>([])

async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) return toast('Ese archivo no es una imagen.', 'error')
  uploading.value = true
  try {
    const res = await uploadImage(file)
    model.value = { ...res, alt: model.value?.alt ?? '' }
  } catch (err) {
    toast(err instanceof ApiError ? err.message : 'No se pudo subir la imagen.', 'error')
  } finally {
    uploading.value = false
  }
}

async function openGallery() {
  galleryOpen.value = true
  gallery.value = (await api.get<{ media: typeof gallery.value }>('/media')).media
}

function pick(m: (typeof gallery.value)[number]) {
  model.value = { key: m.key, url: m.url, width: m.width, height: m.height, alt: model.value?.alt ?? '' }
  galleryOpen.value = false
}

function setAlt(alt: string) {
  if (model.value) model.value = { ...model.value, alt }
}
</script>

<template>
  <div class="image-input">
    <input ref="fileInput" type="file" accept="image/*" hidden @change="onFile" />

    <div v-if="model" class="image-filled">
      <img :src="model.url" :alt="model.alt" class="image-preview" />
      <div class="image-meta">
        <label class="field compact">
          <span class="label small">Describe la imagen</span>
          <input :value="model.alt" placeholder="Ej: Huerto con tomates al atardecer" @input="setAlt(($event.target as HTMLInputElement).value)" />
        </label>
        <div class="image-actions">
          <button type="button" class="btn small" :disabled="uploading" @click="fileInput?.click()">
            {{ uploading ? 'Subiendo…' : 'Cambiar' }}
          </button>
          <button type="button" class="btn small ghost" @click="openGallery">Galería</button>
          <button type="button" class="btn small ghost danger" @click="model = null">Quitar</button>
        </div>
      </div>
    </div>

    <div v-else class="image-empty">
      <button type="button" class="drop" :disabled="uploading" @click="fileInput?.click()">
        <span class="drop-icon" aria-hidden="true">＋</span>
        {{ uploading ? 'Subiendo…' : 'Subir una imagen' }}
      </button>
      <button type="button" class="as-link small" @click="openGallery">o elegir una ya subida</button>
    </div>

    <div v-if="galleryOpen" class="drawer-backdrop" @click.self="galleryOpen = false">
      <div class="modal" role="dialog" aria-label="Galería">
        <header class="drawer-head">
          <h2>Imágenes subidas</h2>
          <button type="button" class="icon-btn" aria-label="Cerrar" @click="galleryOpen = false">✕</button>
        </header>
        <p v-if="!gallery.length" class="muted">Todavía no hay imágenes.</p>
        <div class="gallery">
          <button v-for="m in gallery" :key="m.key" type="button" class="gallery-item" :title="m.filename" @click="pick(m)">
            <img :src="m.url" alt="" loading="lazy" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
