import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite-plus'
import ssrPlugin from 'vite-ssr-components/plugin'

export default defineConfig({
  plugins: [cloudflare(), ssrPlugin()],
  test: {
    include: ['test/**/*.test.ts'],
    alias: {
      'cloudflare:workers': new URL('test/cloudflare-workers.ts', import.meta.url).pathname,
    },
  },
  fmt: {
    semi: false,
    singleQuote: true,
    printWidth: 100,
    ignorePatterns: ['worker-configuration.d.ts'],
  },
  lint: {
    options: { typeAware: true, typeCheck: true },
  },
})
