# Dex Binder

Track a Pokédex binder: one Art Rare or higher card, Japanese or Chinese, for each of the 1,025 Pokémon. A static site for GitHub Pages, with collections saved in Supabase. There are no accounts: the browser makes a random key on the first tick, and a private link containing it opens the collection on another device. The Supabase project (drsc-tracker) is shared with the SuperCoach and draft trackers.

- `index.html`, `style.css`, `app.js`: the site
- `data/pokemon.json`: number, English name and generation
- `data/cards.json`: the cards shown for each Pokémon. A card's id is its language, set and number, so keep those stable or people lose that card's tick
- `config.js`: Supabase project URL and publishable key (both are safe to be public)
- `setup.sql`: the tables and the functions the site calls. The database keeps only a hash of each key. Run once in the Supabase SQL editor
- `art/`: Pokémon artwork, from PokeAPI

Without `config.js` values, collections are saved in the browser only.

To run it locally: `python3 -m http.server`, then open http://localhost:8000.

Pokémon and card images belong to Nintendo, Creatures, GAME FREAK and The Pokémon Company. This is an unofficial fan project.
