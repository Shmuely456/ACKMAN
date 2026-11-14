# ACKMAN

A read-only view of all investment accounts in one place: holdings, returns and real currency exposure, with live prices.

Install on an iPhone: open your personal ACKMAN link in Safari, then Share › Add to Home Screen.

- The app is a single file (`index.html`) served by GitHub Pages. It holds no personal data.
- Holdings live in a private Supabase database (`supabase/schema.sql`). The browser can only call `api()`, which needs a
  private access key.
- Prices come from the `prices` function (`supabase/functions/prices/index.ts`), which reads public price pages.
- ACKMAN never connects to a broker: it cannot place orders or move money.
