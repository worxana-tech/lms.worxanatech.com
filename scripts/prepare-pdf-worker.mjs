import { copyFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const resolve = createRequire(import.meta.url).resolve
await copyFile(
  resolve('pdfjs-dist/build/pdf.worker.min.mjs'),
  new URL('../public/quiz-pdf.worker.mjs', import.meta.url)
)
