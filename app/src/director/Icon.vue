<template>
  <svg class="ds-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name]"/></svg>
</template>
<script setup>
defineProps({ name:String })
const paths = {
  path:'M7 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM22 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM7 18h9a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h9',
  back:'M20 12H4m7-7-7 7 7 7', undo:'M3 10h12a5 5 0 0 1 0 10H9M9 4l-6 6 6 6', redo:'M21 10H9a5 5 0 0 0 0 10h6M15 4l6 6-6 6',
  actor:'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
  shape:'M12 2 3 7v10l9 5 9-5V7L12 2ZM3 7l9 5 9-5M12 12v10', image:'M3 4h18v16H3ZM3 17l6-6 5 5 3-3 4 4M14 8h1',
  camera:'M3 6h12v12H3zM15 10l6-4v12l-6-4', capture:'M3 7h4l2-3h6l2 3h4v13H3ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  select:'M4 3l16 10-7 1.5L10 21Z', translate:'M12 2v20M2 12h20M9 5l3-3 3 3M5 9l-3 3 3 3M19 9l3 3-3 3M9 19l3 3 3-3',
  rotate:'M3 11a9 9 0 1 1 3 8M3 4v7h7', scale:'M14 3h7v7M10 21H3v-7M3 21 21 3', ground:'M4 20h16M12 3v13m-5-5 5 5 5-5',
  focus:'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  visible:'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0', hidden:'M3 3l18 18M2 12q4 7 11 6m9-6q-4-7-11-6',
  lock:'M5 10h14v11H5zM8 10V6a4 4 0 1 1 8 0v4M12 14v3', unlock:'M5 10h14v11H5zM8 10V6a4 4 0 1 1 8 0M12 14v3',
  copy:'M8 8h13v13H8ZM16 5V3H3v13h2', trash:'M4 6h16M9 6V3h6v3m-9 0 1 15h10l1-15m-8 4v7m4-7v7', close:'M5 5l14 14M19 5 5 19',
  play:'M6 3v18l14-9z', pause:'M8 4v16M16 4v16', prev:'M5 5v14m14-14v14L8 12Z', next:'M19 5v14M5 5v14l11-7Z',
  diamond:'M12 3 3 12l9 9 9-9Z', add:'M12 4v16M4 12h16', repeat:'M3 11V6h17m-4-4 4 4-4 4m5 3v5H4m4-4-4 4 4 4',
  export:'M12 16V3M7 8l5-5 5 5M4 14v7h16v-7', help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1-2 2.8m0 3v.2',
}
</script>
