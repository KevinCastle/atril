<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { api } from '../api.ts'
import { session, timeAgo } from '../store.ts'

type Summary = Record<string, { total: number; pending: number; updatedAt: string | null }>
const summary = ref<Summary>({})
onMounted(async () => (summary.value = await api.get<Summary>('/overview')))

const firstName = computed(() => session.user?.name.split(' ')[0])
const pendingTotal = computed(() => Object.values(summary.value).reduce((n, s) => n + s.pending, 0))
</script>

<template>
  <div class="page">
    <header class="page-head">
      <div>
        <h1>Hola, {{ firstName }}</h1>
        <p class="muted">Elige qué quieres editar.</p>
      </div>
    </header>

    <p v-if="pendingTotal" class="notice">
      Tienes {{ pendingTotal }} {{ pendingTotal === 1 ? 'cambio' : 'cambios' }} sin publicar. Lo que no publiques no se ve en el sitio.
    </p>

    <div class="tiles">
      <RouterLink v-for="(c, name) in session.collections" :key="name" :to="`/c/${name}`" class="tile card">
        <div class="tile-top">
          <h2>{{ c.label }}</h2>
          <span v-if="summary[name]?.pending" class="badge changed">{{ summary[name].pending }} sin publicar</span>
        </div>
        <p class="muted small">{{ c.description || (c.type === 'single' ? 'Página' : 'Sección') }}</p>
        <p class="tile-meta small">
          <template v-if="c.type === 'list'">{{ summary[name]?.total ?? 0 }} {{ (summary[name]?.total ?? 0) === 1 ? c.singular : c.label.toLowerCase() }} · </template>
          Editado {{ timeAgo(summary[name]?.updatedAt ?? null) }}
        </p>
      </RouterLink>
    </div>
  </div>
</template>
