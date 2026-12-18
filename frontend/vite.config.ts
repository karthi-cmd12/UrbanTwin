import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{
            name: 'city-renderer',
            test: /node_modules[\\/](?:three|@react-three|three-stdlib|camera-controls)(?:[\\/]|$)/,
            maxSize: 400 * 1024,
          }],
        },
      },
    },
  },
})
