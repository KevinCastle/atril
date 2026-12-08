import type { ImageValue } from '../shared/config.ts'
import { api } from './api.ts'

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

/** Sube una imagen y devuelve su valor con el texto alternativo vacío. */
export async function uploadImage(file: File): Promise<ImageValue> {
  const { blob, name, width, height } = await prepare(file)
  const body = new FormData()
  body.append('file', new File([blob], name, { type: blob.type }))
  body.append('width', String(width))
  body.append('height', String(height))
  return { ...(await api.post<ImageValue>('/media', body)), alt: '' }
}
