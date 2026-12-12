<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import extensions from 'atril-site-panel'
import { api } from './api.ts'
import { clearSession, session, toasts } from './store.ts'

const route = useRoute()
const router = useRouter()
const menuOpen = ref(false)
watch(() => route.fullPath, () => (menuOpen.value = false))

const groups = computed(() => {
  const entries = Object.entries(session.collections)
  return [
    { title: 'Páginas', items: entries.filter(([, c]) => c.type === 'single') },
    { title: 'Secciones', items: entries.filter(([, c]) => c.type === 'list') },
  ].filter((g) => g.items.length)
})

async function logout() {
  await api.post('/logout').catch(() => {})
  clearSession()
  router.push({ name: 'login' })
}
</script>

<template>
  <div v-if="route.meta.public" class="bare">
    <RouterView />
  </div>

  <div v-else-if="session.user" class="shell" :class="{ 'menu-open': menuOpen }">
    <header class="topbar">
      <button class="icon-btn menu-toggle" aria-label="Menú" @click="menuOpen = !menuOpen">
        <svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
      </button>
      <RouterLink to="/" class="brand">{{ session.site?.name }}</RouterLink>
    </header>

    <nav class="sidebar" aria-label="Contenido">
      <RouterLink to="/" class="brand brand-side">
        <span class="brand-mark" aria-hidden="true">A</span>
        <span>{{ session.site?.name }}</span>
      </RouterLink>

      <div v-for="g in groups" :key="g.title" class="nav-group">
        <p class="nav-title">{{ g.title }}</p>
        <RouterLink
          v-for="[name, c] in g.items"
          :key="name"
          :to="`/c/${name}`"
          class="nav-link"
          :class="{ active: route.params.collection === name }"
        >
          {{ c.label }}
        </RouterLink>
      </div>

      <div v-for="g in extensions.nav ?? []" :key="g.title" class="nav-group">
        <p class="nav-title">{{ g.title }}</p>
        <RouterLink
          v-for="l in g.links"
          :key="l.to"
          :to="l.to"
          class="nav-link"
          :class="{ active: route.path === l.to || route.path.startsWith(`${l.to}/`) }"
        >
          {{ l.label }}
        </RouterLink>
      </div>

      <div class="nav-foot">
        <a v-if="session.site?.url" :href="session.site.url" target="_blank" rel="noopener" class="nav-link">
          Ver el sitio ↗
        </a>
        <RouterLink to="/cuenta" class="nav-link">Mi cuenta</RouterLink>
        <button class="nav-link as-link" @click="logout">Salir</button>
      </div>
    </nav>

    <main class="main">
      <RouterView :key="route.path" />
    </main>
  </div>

  <div class="toasts" role="status" aria-live="polite">
    <div v-for="t in toasts" :key="t.id" class="toast" :class="t.kind">{{ t.text }}</div>
  </div>
</template>
