# Dex Binder

Track a Pokédex binder: one Art Rare or higher card, Japanese or Chinese, for each of the 1,025 Pokémon. A static site for GitHub Pages, with collections saved in Supabase. People sign in with a login name and password. The owner creates each login in the Supabase project (drsc-tracker, shared with the SuperCoach and draft trackers) under Authentication > Users, as `name@dexbinder.michaelbwebber.com`; the site adds that ending. New people choose their own password the first time they sign in.

- `index.html`, `style.css`, `app.js`: the site
- `data/pokemon.json`: number, English name, generation and Japanese name
- `data/cards.json`: the cards shown for each Pokémon. A card's id is its language, set and number, so keep those stable or people lose that card's tick. `print` marks a card whose picture is the Japanese (`ja`), English (`en`) or German (`de`) print of the same artwork, because its own print has no picture. Japanese M1S uses English prints on purpose: TCGdex's Japanese pictures for that set are filed under the wrong numbers
- `config.js`: Supabase project URL and publishable key (both are safe to be public), and the user id of the owner, whose login also gets the "No Art Rare" link
- `setup.sql`: the collections table, the functions the site calls, and `dexbinder.reset_password` for the owner. Run once in the Supabase SQL editor
- `manifest.webmanifest`, `icons/`: the name and icon used when the site is saved to a home screen
- `art/`: Pokémon artwork, from PokeAPI

Without `config.js` values, collections are saved in the browser only.

To run it locally: `python3 -m http.server`, then open http://localhost:8000.

Pokémon and card images belong to Nintendo, Creatures, GAME FREAK and The Pokémon Company. This is an unofficial fan project.
