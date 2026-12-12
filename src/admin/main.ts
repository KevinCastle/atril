import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import extensions from 'atril-site-panel'
import App from './App.vue'
import { setUnauthorizedHandler } from './api.ts'
import { clearSession, loadSession, session, toast } from './store.ts'
import './styles.css'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/entrar', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    { path: '/', name: 'home', component: () => import('./views/HomeView.vue') },
    { path: '/cuenta', name: 'account', component: () => import('./views/AccountView.vue') },
    { path: '/c/:collection', name: 'collection', component: () => import('./views/CollectionView.vue') },
    { path: '/c/:collection/:id', name: 'entry', component: () => import('./views/EntryView.vue') },
    // Páginas propias del sitio (extensions/panel.ts).
    ...(extensions.routes ?? []),
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  if (!session.ready) await loadSession()
  if (!to.meta.public && !session.user) return { name: 'login', query: to.fullPath !== '/' ? { r: to.fullPath } : {} }
  if (to.name === 'login' && session.user) return { name: 'home' }
})

setUnauthorizedHandler(() => {
  if (!session.user) return
  clearSession()
  toast('Tu sesión terminó. Vuelve a entrar: lo que no alcanzaste a guardar sigue aquí.', 'error')
  router.push({ name: 'login', query: { r: router.currentRoute.value.fullPath } })
})

createApp(App).use(router).mount('#app')
