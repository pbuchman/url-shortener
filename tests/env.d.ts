declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    PUBLIC_ORIGIN: string;
    ACCESS_AUD: string;
    MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
  interface GlobalProps {
    mainModule: typeof import("../src/index");
  }
}
