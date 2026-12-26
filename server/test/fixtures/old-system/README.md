The database files EA Meet used on its old hosted system, kept only so the test of the data
move (test/move.test.mjs) can build a small stand-in for that system and move it. Nothing in
the running server or app uses them. Delete this folder together with
`export-from-supabase.mjs` and `src/import.mjs` once the move is done.
