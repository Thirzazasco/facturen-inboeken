import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // pdfjs-dist (PDF-lezer in Valideren) staat er om dezelfde reden in.
  // pdf-lib wordt pas bij het splitsen geladen (dynamische import). Vooraf laten bundelen voorkomt dat de
  // dev-server het pakket halverwege opnieuw optimaliseert en de pagina "Failed to fetch dynamically imported module" geeft.
  optimizeDeps: { include: ['pdf-lib', 'pdfjs-dist'] },
})
