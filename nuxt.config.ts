export default defineNuxtConfig({
  compatibilityDate: '2026-08-16',
  ssr: true,
  devtools: { enabled: false },

  /*
   * The counter has to be installed before any application code runs, so it is
   * injected as the first thing in <head> rather than as a Nuxt plugin.
   */
  app: {
    head: {
      script: [
        {
          innerHTML: `(() => {
            const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
            if (!descriptor || !descriptor.get) return;
            const stats = { reads: 0, writes: 0, readMs: 0 };
            window.__cookieAccess = stats;
            Object.defineProperty(document, 'cookie', {
              configurable: true,
              get() {
                stats.reads++;
                const start = performance.now();
                const value = descriptor.get.call(document);
                stats.readMs += performance.now() - start;
                return value;
              },
              set(value) {
                stats.writes++;
                return descriptor.set.call(document, value);
              },
            });
          })();`,
          tagPosition: 'head',
        },
      ],
    },
  },
});
