export default {
  fetch() {
    return new Response(null, { status: 403 });
  },
} satisfies ExportedHandler;
