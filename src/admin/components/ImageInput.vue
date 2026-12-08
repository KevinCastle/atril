<script setup lang="ts">
import { ref } from 'vue'
import type { ImageValue } from '../../shared/config.ts'
import { api, ApiError } from '../api.ts'
import { toast } from '../store.ts'

const model = defineModel<ImageValue | null>({ default: null })
const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)
const galleryOpen = ref(false)
const gallery = ref<Array<{ key: string; url: string; filename: string; width: number | null; height: number | null }>>([])

const MAX_SIDE = 2400

/**
 * Achica la foto en el navegador antes de subirla: las fotos del celular pesan
 * 5-12 MB y en el sitio basta con 2400 px. Los GIF se suben tal cual.
 */
async function prepare(file: File): Promise<{ blob: Blob; name: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file)
  const { width, height } = bitmap
  if (file.type === 'image/gif') return { blob: file, name: file.name, width, height }

  const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
  const w = Math.round(width * scale)
  const h = Math.round(height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.85))
  // Si el navegador no sabe hacer WebP, o si la original ya era más liviana, se sube la original.
  if (!blob || blob.type !== 'image/webp' || (scale === 1 && blob.size >= file.size))
    return { blob: file, name: file.name, width, height }
  return { blob, name: file.name.replace(/\.[^.]+$/, '') + '.webp', width: w, height: h }
}

async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  ;(e.target as HTMLInputElement).value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) return toast('Ese archivo no es una imagen.', 'error')
  uploading.value = true
  try {
    const { blob, name, width, height } = await prepare(file)
    const body = new FormData()
    body.append('file', new File([blob], name, { type: blob.type }))
    body.append('width', String(width))
    body.append('height', String(height))
    const res = await api.post<ImageValue>('/media', body)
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
