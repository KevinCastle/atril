/**
 * Lo que una extensión del panel necesita (export "atril-cms/admin"). Una extensión es un archivo
 * `extensions/panel.ts` en la carpeta del CMS del sitio:
 *
 *   import { definePanel } from 'atril-cms/admin'
 *
 *   export default definePanel({
 *     nav: [{ title: 'Trabajo', links: [{ label: 'Reservas', to: '/reservas' }] }],
 *     routes: [{ path: '/reservas', component: () => import('./ReservasView.vue') }],
 *   })
 *
 * Las vistas usan los mismos estilos del panel (clases .page, .card, .btn, .field…).
 */
import type { RouteRecordRaw } from 'vue-router'

export { api, ApiError } from './api.ts'
export { session, timeAgo, toast } from './store.ts'
export { uploadImage } from './upload.ts'
export type { ImageValue } from '../shared/config.ts'

export interface PanelExtension {
  /** Grupos de enlaces que se agregan al menú, bajo las páginas y secciones del contenido. */
  nav?: { title: string; links: { label: string; to: string }[] }[]
  /** Páginas propias. Exigen sesión, como el resto del panel. */
  routes?: RouteRecordRaw[]
}

export const definePanel = (extension: PanelExtension): PanelExtension => extension
