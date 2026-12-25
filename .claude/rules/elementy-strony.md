---
paths:
  - "src/**"
  - "public/**"
---

# Jak działają kluczowe elementy: decyzje i pułapki

Jak coś działa, czytaj z kodu i jego komentarzy. Tu są decyzje i rzeczy, które łatwo zepsuć.

**Header.astro** (testy: `tests/naglowek.spec.ts`)
- Jeden nagłówek, dwa układy: do `lg` pasek u góry (zwijany), od `lg` pasek boczny `w-64`. Szerokość paska bocznego zmieniasz razem z `lg:pl-64` w `Layout.astro`.
- Nie zamieniaj zwijania paska na zmianę wysokości `<header>`: przeglądarka koryguje wtedy przewinięcie i pasek miga.
- Wysokość zwiniętego paska zmieniasz razem ze `scroll-padding-top` w `global.css` i z `max-h` menu mobilnego.
- Nie zastępuj `scroll-padding-top: 0` przy fokusie w nagłówku przez `focus({ preventScroll: true })`: nie obejmie klawisza Tab.
- Menu mobilne ma focus trap. Fokus wraca na hamburgera po zamknięciu przez użytkownika, a nie po poszerzeniu okna (`schowajMenu()` / `zamknijMenu()`).

**Galeria.astro** (testy: `tests/galeria.spec.ts`)
- Najwyżej 3 kolumny CSS: kolumna treści ma 960 px, a od `lg` obok stoi pasek boczny.
- Pierwsza porcja i liczba najlepszych na górze to jedna stała `PORCJA_GALERII` (`src/lib/kolejnoscGalerii.ts`). Kolejność losuje build, nie przeglądarka (inaczej przeskoki i gorszy Lighthouse). Na górze `/galeria/` stoi do `PORCJA_GALERII` losowych zdjęć z `najlepsze`, pozostałe mieszają się z resztą (bez oznaczeń mieszana jest cała galeria). `wczytajZdjecia()` daje tę samą tablicę stronie głównej: nie sortuj jej ani nie tasuj w miejscu.
- Nie wstawiaj do HTML-u klas chowających treść, które zdejmuje dopiero skrypt: gdy plik skryptu nie dojdzie, treść znika, a `noscript:` tego nie łapie. Wyjątek: karty spoza pierwszej porcji (`hidden` + `noscript:block`).
- Lightbox: nie odsłaniaj go przed `zaladujDane()` (Safari przeniesie fokus najpierw na zdjęcie) i nie zamieniaj blokady przewijania na `scrollbar-gutter: stable` (zostaje jasny pasek; `tests/pasek-przewijania.spec.ts`).

**index.astro (strona główna)** (logika w `src/lib/stronaGlowna.ts`)
- Brak albo wada pary do suwaka nie przerywa builda: zdjęcie zastępcze albo sam przełącznik „Pokaż przed” i ostrzeżenie w logu. Suwak tylko przy identycznym kadrze (tolerancja proporcji 2%).
- „Wybrane prace”: najwyżej 6 wyróżnionych, bez zdjęcia z pierwszego ekranu. Gdy żadne nie jest wyróżnione, na stronę idą pierwsze z `galeria.json`; gdy jedyne wyróżnione stoi na pierwszym ekranie, sekcja znika.
- Teksty „Co poprawiam przy retuszu” (`PUNKTY_RETUSZU`) i zaproszenia do kontaktu są tymczasowe, do potwierdzenia.
- Warunki z „Jak zamówić retusz” (`KROKI_ZAMOWIENIA`) powtarzają się gdzie indziej: `przepisy.md`, „Treści powtórzone w kilku miejscach”.

**PorownanieSuwak.astro** (testy: `tests/suwak.spec.ts`, `tests/integracyjne/porownanie-suwak.test.ts`)
- Nie usuwaj i nie pokazuj ukrytego `<input type="range">` (`data-porownanie-suwak`): obsługuje klawiaturę i czytniki, stoi na nim `tests/a11y.spec.ts`.
- Klasy z `LIMITY_SZEROKOSCI` muszą być wypisane w całości i zgadzać się z `sizes`.
- W trybie „Pokaż przed” zdjęcie „przed” ma `fetchpriority="low"`: do kliknięcia jest schowane i nie ma konkurować z „po”.
- Linię i `clip-path` ustawia `element.style.*`, nie `style=` (CSP: `AGENTS.md`, sekcja 11, pułapka 7).

**ContactForm.astro** (testy: `tests/kontakt.spec.ts`)
- Bez JavaScriptu formularz jest schowany, bo Formspree odrzuca wysyłkę bez tokenu Turnstile; adres e-mail stoi na stałe w `kontakt.astro`.
- Turnstile renderuje skrypt formularza (`render=explicit`), a `reset` dostaje identyfikator z `turnstile.render()`.
- Tekst z `?zdjecie=` to dane od obcej osoby: wyłącznie `textarea.value`, nigdy do HTML-a.

**Schema.astro i SEO.astro**
- `BreadcrumbList` tylko od 2 pozycji. Adresy absolutne przez `Astro.site`.
- Obrazek OG opisuje jeden obiekt `OBRAZEK_OG`. Własny obrazek podstrony = nowy prop razem z opisem i wymiarami, nie sam adres.
- `bezIndeksowania` tylko dla stron-szkiców.

**public/sw.js** (testy: `tests/integracyjne/service-worker.test.ts`, `tests/offline.spec.ts`)
- Strategii nie zmieniaj bez pytania (`AGENTS.md`, pułapka 5). Zmiana listy plików albo logiki = podbij `CACHE_NAME`.
- Offline w pełni działają tylko strony odwiedzone wcześniej (decyzja Wiktora 1.12): nie dopisuj do instalacji plików z `/_astro/`, `og-default.jpg` ani ikon PNG.
- Przy instalacji używaj `zapiszWCache()`, nie `cache.add()` ani `addAll()`: Cloudflare przekierowuje `/offline.html`, a podgląd testowy nie, więc błąd widać tylko w teście integracyjnym.
- `event.waitUntil` i `clone()` wołaj od razu, przed pierwszym `await`.
- Dopóki w Cloudflare włączone jest „Email Address Obfuscation”, offline adres e-mail na `/kontakt/` i w polityce prywatności może zostać ukryty.
