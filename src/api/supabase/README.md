# Supabase API Adapter

This folder contains the app-owned Supabase client and API adapters used by the web application.

## Files

- `client.js` creates the browser Supabase client from `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- `adapter.js` exposes a small app-owned API wrapper around auth, table CRUD, and storage.

## Integration Rule

Pages use the app-owned adapter rather than importing the Supabase SDK directly. This keeps project targeting, authorization boundaries, and API contracts in one reviewed layer.
