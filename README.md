# Dex Binder

Track a Pokédex binder: one Art Rare or higher card, Japanese or Chinese, for each of the 1,025 Pokémon. A static site for GitHub Pages, with collections saved in Supabase. Accounts are a username and password with a recovery code instead of an email. They live in their own `dexbinder` schema and don't use Supabase Auth, so they are separate from the logins of the trackers that share the project. The Supabase project (drsc-tracker) is shared with the SuperCoach and draft trackers.

- `index.html`, `style.css`, `app.js`: the site
- `data/pokemon.json`: number, English name, generation and Japanese name
- `data/cards.json`: the cards shown for each Pokémon. A card's id is its language, set and number, so keep those stable or people lose that card's tick. `print` marks a card whose picture is the Japanese (`ja`) or English (`en`) print of the same artwork, because its own print has no picture. Japanese M1S uses English prints on purpose: TCGdex's Japanese pictures for that set are filed under the wrong numbers
- `config.js`: Supabase project URL and publishable key (both are safe to be public)
- `setup.sql`: the tables and the functions the site calls. Passwords, recovery codes and sessions are stored only as hashes. Run once in the Supabase SQL editor
- `art/`: Pokémon artwork, from PokeAPI

Without `config.js` values, collections are saved in the browser only.

To run it locally: `python3 -m http.server`, then open http://localhost:8000.

Pokémon and card images belong to Nintendo, Creatures, GAME FREAK and The Pokémon Company. This is an unofficial fan project.
