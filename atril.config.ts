import { defineConfig, f } from './src/shared/config.ts'

/**
 * Esquema de ejemplo: el sitio de una profesional independiente
 * (portada, sobre mí, servicios, proyectos y contacto).
 * Cambia esto por lo que necesite cada sitio que hagas.
 */
export default defineConfig({
  site: {
    name: 'Mi sitio',
    url: 'https://ejemplo.cl',
  },
  collections: {
    portada: {
      type: 'single',
      label: 'Portada',
      description: 'Lo primero que ve quien entra al sitio.',
      fields: {
        titulo: f.text({ label: 'Título principal', required: true, max: 70 }),
        bajada: f.textarea({
          label: 'Texto bajo el título',
          help: 'Una o dos frases que expliquen qué haces.',
          max: 200,
          rows: 3,
        }),
        imagen: f.image({ label: 'Imagen de fondo' }),
        boton: f.text({ label: 'Texto del botón', placeholder: 'Escríbeme', max: 30 }),
      },
    },

    sobre_mi: {
      type: 'single',
      label: 'Sobre mí',
      fields: {
        foto: f.image({ label: 'Foto', required: true }),
        texto: f.richtext({ label: 'Presentación', required: true }),
        estudios: f.list({
          label: 'Estudios y certificaciones',
          itemLabel: 'titulo',
          fields: {
            titulo: f.text({ label: 'Título', required: true }),
            institucion: f.text({ label: 'Institución' }),
            anio: f.number({ label: 'Año', min: 1950, max: 2100 }),
          },
        }),
      },
    },

    servicios: {
      type: 'list',
      label: 'Servicios',
      singular: 'servicio',
      titleField: 'nombre',
      description: 'Lo que ofreces. Arrástralos para cambiar el orden en el sitio.',
      fields: {
        nombre: f.text({ label: 'Nombre del servicio', required: true, max: 60 }),
        resumen: f.textarea({ label: 'Resumen', help: 'Se muestra en la tarjeta.', max: 160 }),
        detalle: f.richtext({ label: 'Descripción completa' }),
        imagen: f.image({ label: 'Imagen' }),
        precio: f.number({ label: 'Precio desde (CLP)', min: 0, step: 1000 }),
        destacado: f.boolean({ label: 'Destacar en la portada' }),
      },
    },

    proyectos: {
      type: 'list',
      label: 'Proyectos',
      singular: 'proyecto',
      titleField: 'titulo',
      fields: {
        titulo: f.text({ label: 'Título', required: true }),
        fecha: f.date({ label: 'Fecha' }),
        categoria: f.select({
          label: 'Categoría',
          options: { asesoria: 'Asesoría', diseno: 'Diseño', investigacion: 'Investigación' },
        }),
        portada: f.image({ label: 'Imagen principal', required: true }),
        texto: f.richtext({ label: 'Descripción' }),
        galeria: f.list({
          label: 'Galería',
          max: 12,
          fields: { imagen: f.image({ label: 'Imagen', required: true }) },
        }),
      },
    },

    contacto: {
      type: 'single',
      label: 'Contacto',
      fields: {
        email: f.text({ label: 'Correo', required: true }),
        telefono: f.text({ label: 'Teléfono / WhatsApp', placeholder: '+56 9 1234 5678' }),
        instagram: f.url({ label: 'Instagram', placeholder: 'https://instagram.com/…' }),
        linkedin: f.url({ label: 'LinkedIn' }),
      },
    },
  },
})
