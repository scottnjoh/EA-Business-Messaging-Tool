-- The language each person uses EA Meet in, so emails and phone alerts reach them in it.
-- The app says it whenever it connects (docs/LANGUAGES.md); empty until then.
alter table app.users add column lang text check (lang in ('en', 'fr'));
