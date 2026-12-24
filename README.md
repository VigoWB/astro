# Portfolio fotograficzne — balansbieli.pl

Prywatna strona portfolio fotograficznego Wiktora: Astro 7 (w pełni statyczny), Tailwind CSS v4, hosting na Cloudflare Pages. Wymaga Node.js 24 (dokładna wersja w `.node-version`). Zdjęcia trzymane w Cloudflare R2, formularz kontaktowy przez Formspree z ochroną Cloudflare Turnstile.

Zasady pracy nad projektem i stos technologiczny opisuje [`AGENTS.md`](./AGENTS.md), a konwencje kodu — [`.claude/rules/konwencje-kodu.md`](./.claude/rules/konwencje-kodu.md). Pozostałe zasady (struktura plików, testy, przepisy na typowe zmiany i inne) leżą w osobnych plikach w [`.claude/rules/`](./.claude/rules/) — Claude Code wczytuje każdy z nich sam, gdy praca dotyczy pasujących plików. W repo celowo nie ma `CLAUDE.md` ani `CLAUDE.local.md`: Claude Code czyta `AGENTS.md` sam tylko wtedy, gdy ich nie ma — nie zakładaj ich (także przez `/init`) w tym folderze ani w folderach nad nim. Sprawdzenie: `/memory` w Claude Code pokazuje `AGENTS.md`.

## Komendy

| Komenda | Działanie |
|---|---|
| `npm ci` | instalacja zależności dokładnie według `package-lock.json` |
| `npm run dev` | serwer deweloperski (`localhost:4321`) — tylko Wiktor, potrzebuje `.env` |
| `npm run check` | sprawdzanie typów TypeScript |
| `npm run build` | build produkcyjny do `dist/` — tylko Wiktor i CI (prawdziwe wartości z `.env` albo z sekretów GitHuba) |
| `npm run preview` | podgląd builda (`localhost:4322`) — tylko Wiktor |
| `npm test` | wszystkie etapy po kolei, jak w CI: typy → testy jednostkowe → integracyjne → e2e |
| `npx vitest run` | same testy jednostkowe i integracyjne (Vitest, kilka sekund) |
| `npm run test:e2e` | build na danych testowych (`dist-testy/`) + testy Playwright |
| `npm run build:testy` | build na danych testowych do `dist-testy/` (atrapa R2, bez `.env`) |
| `npm run preview:testy` | podgląd tego buildu (`localhost:4323`) |
| `npm run sync-images` | dodanie nowych zdjęć z `images/` do R2 i `galeria.json` — tylko Wiktor (klucze R2 z `.env`) |

## Testy lokalnie

Przed pierwszym uruchomieniem testów (i po każdej aktualizacji Playwrighta w `package.json`) zainstaluj przeglądarkę:

```
npx playwright install chromium
```

Bez tego padają testy e2e (Playwright, ostatni etap `npm test`) z komunikatem `Executable doesn't exist … Please run: npx playwright install` — sprawdzanie typów i testy Vitesta przechodzą.

Testy nie używają prawdziwych zdjęć. Testy jednostkowe i integracyjne (Vitest) podstawiają dane i atrapy w samym teście. Etap e2e (`npm run test:e2e`, ostatni w `npm test`) najpierw buduje stronę na danych testowych (`npm run build:testy`, wynik w `dist-testy/`): galeria z `tests/dane/galeria.json`, szare zdjęcia z atrapy R2 uruchamianej na chwilę na tym komputerze, wartości testowe Formspree i Turnstile. Dlatego testy działają bez sieci i bez pliku `.env`, a nowe zdjęcia w galerii ich nie zmieniają. Prawdziwy build (`npm run build`, `dist/`) zostaje nietknięty. Szczegóły: `.claude/rules/testy.md`, „Dane testowe”.

Testy formularza kontaktowego podmieniają widżet Turnstile atrapą i przechwytują wysyłkę do Formspree. Prawdziwy widżet Cloudflare sprawdzają dwa testy („Turnstile (prawdziwy widżet Cloudflare)”) — bez dostępu do Cloudflare są pomijane, w CI muszą przejść.
