/** HTML permitido en los campos de texto enriquecido. Lo usan el Worker y `atril seed`. */
import { FilterXSS } from 'xss'

const sanitizer = new FilterXSS({
  whiteList: {
    p: [], br: [], hr: [], strong: [], b: [], em: [], i: [], u: [], s: [],
    h2: [], h3: [], h4: [], ul: [], ol: [], li: [], blockquote: [], code: [], pre: [],
    a: ['href', 'target', 'rel'],
  },
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style'],
})

export const sanitizeHtml = (html: string) => sanitizer.process(html)
