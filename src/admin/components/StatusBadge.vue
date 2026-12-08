<script setup lang="ts">
import type { Status } from '../api.ts'

defineProps<{ status: Status }>()
const labels: Record<Status, string> = {
  draft: 'Borrador · no visible',
  published: 'Publicado',
  changed: 'Cambios sin publicar',
}
</script>

<template>
  <span class="badge" :class="status">{{ labels[status] }}</span>
</template>
