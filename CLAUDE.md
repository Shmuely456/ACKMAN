# ACKMAN

Rules that always apply:

- The repository is public: no personal data in it. Holdings, accounts, flows, names of the owner's securities, exposure
  tables and the access keys live only in Supabase (`docs` rows `a_*`, `settings`, `quotes`, `meta`; table `access_keys`).
  Never commit a key.
- Read-only by design: never add anything that could trade, transfer or log in to a broker.
- Prices are exact or absent: never estimate. A source that fails is skipped and the app shows the last saved price with
  its date. Exchange rates are the Bank of Israel representative rates.
- The app is English only.
- After any change to app files, bump `VERSION` in `sw.js` so installed copies update.
- Data and functions are changed through the Supabase Management API (`api.supabase.com`), project `ackman`.
