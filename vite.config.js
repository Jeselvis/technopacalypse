export default {
  base: './',
  server: {
    proxy: {
      '/api': 'http://localhost:8787',
      '/ws':  { target: 'http://localhost:8787', ws: true }
    }
  }
}
