// PLACEHOLDER. `npm run gen:db` (supabase gen types typescript --local) overwrites this file.
// `any` is allowed only here, so the file compiles before the first generation (TD 6.6).
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Database = {
  public: {
    Tables: Record<string, any>;
    Views: Record<string, any>;
    Functions: Record<string, any>;
  };
};
