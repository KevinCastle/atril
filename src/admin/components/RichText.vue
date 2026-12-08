<script setup lang="ts">
import StarterKit from '@tiptap/starter-kit'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { watch } from 'vue'

const props = defineProps<{ id?: string }>()
const model = defineModel<string>({ default: '' })

const editor = useEditor({
  content: model.value,
  extensions: [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      code: false,
      codeBlock: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    }),
  ],
  editorProps: { attributes: { class: 'rt-content', ...(props.id ? { id: props.id } : {}) } },
  onUpdate: ({ editor }) => {
    model.value = editor.isEmpty ? '' : editor.getHTML()
  },
})

// Si el valor cambia desde fuera (guardar, restaurar), se refleja sin perder el cursor.
watch(model, (html) => {
  const ed = editor.value
  if (!ed) return
  const current = ed.isEmpty ? '' : ed.getHTML()
  if (html !== current) ed.commands.setContent(html || '', { emitUpdate: false })
})

function setLink() {
  const ed = editor.value
  if (!ed) return
  const prev = ed.getAttributes('link').href as string | undefined
  const url = prompt('Pega el enlace (déjalo vacío para quitarlo):', prev ?? 'https://')
  if (url === null) return
  if (url.trim() === '' || url === 'https://') ed.chain().focus().extendMarkRange('link').unsetLink().run()
  else ed.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run()
}

const tools = [
  { label: 'Negrita', icon: 'B', cls: 'b', run: () => editor.value?.chain().focus().toggleBold().run(), active: () => editor.value?.isActive('bold') },
  { label: 'Cursiva', icon: 'I', cls: 'i', run: () => editor.value?.chain().focus().toggleItalic().run(), active: () => editor.value?.isActive('italic') },
  { label: 'Título', icon: 'T1', run: () => editor.value?.chain().focus().toggleHeading({ level: 2 }).run(), active: () => editor.value?.isActive('heading', { level: 2 }) },
  { label: 'Subtítulo', icon: 'T2', run: () => editor.value?.chain().focus().toggleHeading({ level: 3 }).run(), active: () => editor.value?.isActive('heading', { level: 3 }) },
  { label: 'Lista', icon: '•', run: () => editor.value?.chain().focus().toggleBulletList().run(), active: () => editor.value?.isActive('bulletList') },
  { label: 'Lista numerada', icon: '1.', run: () => editor.value?.chain().focus().toggleOrderedList().run(), active: () => editor.value?.isActive('orderedList') },
  { label: 'Cita', icon: '“', run: () => editor.value?.chain().focus().toggleBlockquote().run(), active: () => editor.value?.isActive('blockquote') },
  { label: 'Enlace', icon: '🔗', run: setLink, active: () => editor.value?.isActive('link') },
]
</script>

<template>
  <div class="rt">
    <!-- mousedown.prevent: el editor no pierde el foco ni la selección al usar la barra -->
    <div class="rt-toolbar" role="toolbar" aria-label="Formato" @mousedown.prevent>
      <button
        v-for="t in tools"
        :key="t.label"
        type="button"
        class="rt-btn"
        :class="[t.cls, { on: t.active() }]"
        :title="t.label"
        :aria-label="t.label"
        :aria-pressed="!!t.active()"
        @click="t.run"
      >
        {{ t.icon }}
      </button>
      <span class="rt-sep" />
      <button type="button" class="rt-btn" title="Deshacer" aria-label="Deshacer" @click="editor?.chain().focus().undo().run()">↶</button>
      <button type="button" class="rt-btn" title="Rehacer" aria-label="Rehacer" @click="editor?.chain().focus().redo().run()">↷</button>
    </div>
    <EditorContent :editor="editor" />
  </div>
</template>
