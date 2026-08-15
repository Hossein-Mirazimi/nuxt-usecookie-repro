<script setup lang="ts">
  const WIDGET_COUNT = 10;

  const reads = ref<number | null>(null);
  const writes = ref<number | null>(null);
  const readMs = ref<number | null>(null);
  const cookieCount = ref(0);

  const expectedReads = COOKIE_NAMES.length;
  const actualCallCount = COOKIE_NAMES.length * WIDGET_COUNT;

  onMounted(() => {
    /*
     * Read after hydration has settled so every component's setup has run.
     */
    nextTick(() => {
      const stats = (window as any).__cookieAccess;

      reads.value = stats?.reads ?? null;
      writes.value = stats?.writes ?? null;
      readMs.value = stats?.readMs ?? null;
      cookieCount.value = document.cookie
        ? document.cookie.split(';').length
        : 0;
    });
  });
</script>

<template>
  <main>
    <h1>useCookie re-parses document.cookie on every call</h1>

    <p>
      {{ WIDGET_COUNT }} components each call a shared composable that creates
      {{ COOKIE_NAMES.length }} cookie refs.
    </p>

    <table>
      <tbody>
        <tr>
          <td>Cookies present in the browser</td>
          <td>{{ cookieCount }}</td>
        </tr>
        <tr>
          <td>Distinct cookie names used</td>
          <td>{{ expectedReads }}</td>
        </tr>
        <tr>
          <td><code>useCookie()</code> calls</td>
          <td>{{ actualCallCount }}</td>
        </tr>
        <tr>
          <td><strong><code>document.cookie</code> reads</strong></td>
          <td>
            <strong data-testid="reads">{{ reads ?? '…' }}</strong>
          </td>
        </tr>
        <tr>
          <td><code>document.cookie</code> writes</td>
          <td>
            <strong data-testid="writes">{{ writes ?? '…' }}</strong>
          </td>
        </tr>
        <tr>
          <td>Time inside the native getter</td>
          <td>
            <strong data-testid="read-ms">
              {{ readMs === null ? '…' : `${readMs.toFixed(1)} ms` }}
            </strong>
          </td>
        </tr>
      </tbody>
    </table>

    <p>
      Expected: at most {{ expectedReads }} reads (one per distinct cookie
      name), or ideally 1. Actual: {{ actualCallCount }}.
    </p>

    <ul>
      <ConsumerWidget
        v-for="index in WIDGET_COUNT"
        :key="index"
        :index="index"
      />
    </ul>
  </main>
</template>

<style>
  body {
    font-family: system-ui, sans-serif;
    margin: 2rem;
    line-height: 1.5;
  }
  td {
    padding: 0.15rem 1.5rem 0.15rem 0;
  }
</style>
