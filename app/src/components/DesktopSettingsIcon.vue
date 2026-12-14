<script setup>
defineProps({ name: String })
const paths = {
  channel: 'M3 6h10m4 0h4M3 12h4m4 0h10M3 18h12m4 0h2M13 4v4M7 10v4M15 16v4',
  route: 'M4 9h6v6H4zM16 3h4v4h-4zM16 17h4v4h-4zM10 12h3m0 0V5h3m-3 7v7h3',
  plugin: 'M9 3v3H5v4a2.5 2.5 0 1 0 0 5v4h4v-1a3 3 0 1 1 6 0v1h4v-4h1a3 3 0 0 0 0-6h-1V6h-4V3z',
  palette: 'M12 21a9 9 0 1 1 9-9c0 2-2 3-4 3h-2a2 2 0 0 0-2 2c1 1 1 4-1 4Zm-5-9h.02M9 7h.02M15 7h.02M18 11h.02',
  cloud: 'M7.2 19a5.2 5.2 0 0 1-.8-10.34A6.65 6.65 0 0 1 19.2 10 4.62 4.62 0 0 1 17.4 19H7.2Z',
  external: 'M6 18 18 6M7 6h11v11',
  server: 'M5 3h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm0 10h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2Zm2-6h.02M7 17h.02',
  sliders: 'M3 7h3m4 0h11M3 17h11m4 0h3M8 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm8 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  prompts: 'M6 3h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H7l-3 3V5a2 2 0 0 1 2-2Zm2 5h8m-8 4h6',
  disk: 'M4 13 7 5h10l3 8v5H4Zm0 0h16M8 16h.02m4 0h.02',
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
  image: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 13 6-6 5 5 3-3 4 4M16 8h.1',
  play: 'M7 4v16l13-8Z',
  previous: 'm15 5-7 7 7 7', next: 'm9 5 7 7-7 7',
  fit: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5',
  minus: 'M5 12h14',
  plus: 'M12 5v14M5 12h14',
  close: 'm6 6 12 12M18 6 6 18',
  bin: 'M4 6h16m-14 0 1 15h10l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 4 4',
  refresh: 'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  eye: 'M2 12s3-6 10-6 10 6 10 6-3 6-10 6S2 12 2 12Zm10-2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  hidden: 'm4 4 16 16M2 12s2-3 5-5m4-1c7-1 11 6 11 6s-2 3-5 5m-4 1C6 19 2 12 2 12',
  import: 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  export: 'M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5',
  model: 'M12 3 21 8v8l-9 5-9-5V8Zm0 9 9-4m-9 4L3 8m9 4v9',
  download: 'M12 3v11m-4-4 4 4 4-4M4 17v3h16v-3',
  pause: 'M8 5v14M16 5v14',
  check: 'm4 12 5 5L20 6',
  edit: 'M4 20h4L20 8l-4-4L4 16zm10-14 4 4',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
  copy: 'M8 8h12v12H8zM16 4H4v12',
  chevron: 'm6 9 6 6 6-6',
  agnes: 'M2 19c7 1 10-6 12-12m-1 7c1 4 4 3 7 0m0-12 .01.01',
  grok: 'M21 3 5 20m6 0a8 8 0 0 0 8-8M5 16A8 8 0 0 1 13 4',
}
</script>

<template>
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">
    <path :d="paths[name]" />
  </svg>
</template>
