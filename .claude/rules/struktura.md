---
paths:
  - "src/**"
  - "tests/**"
  - "scripts/**"
  - "public/**"
---

# Struktura plików — portfolio fotograficzne (balansbieli.pl)

Dawna sekcja 6 `AGENTS.md`. Claude Code wczytuje ten plik sam, gdy czyta albo zmienia plik w `src/`, `tests/`, `scripts/` albo `public/`. Zakazy z sekcji 2 i pułapki z sekcji 11 `AGENTS.md` obowiązują niezależnie od niego.

```
AGENTS.md                  zasady dla wykonawcy (Claude Code czyta go sam); README.md — opis projektu i komendy
astro.config.mjs           konfiguracja Astro: PUBLIC_R2_URL → image.remotePatterns, sprawdzanie zmiennych, sitemapa (STRONY_POZA_SITEMAPA)
package.json, package-lock.json   zależności i skrypty npm (instalacja tylko `npm ci`)
tsconfig.json              TypeScript strict
playwright.config.ts       testy e2e (*.spec.ts) na buildzie testowym, podgląd na porcie 4323
lighthouserc.json          strony i progi Lighthouse w CI (wydajność ≥ 90, dostępność = 100)
.node-version              wersja Node dla CI i Cloudflare Pages
.env.example               wzór zmiennych (prawdziwy .env tylko u Wiktora)
.gitignore                 pliki poza gitem: m.in. .env, images/, data/*.db, dist/, dist-testy/, opis-pr.md, .claude/settings.local.json
.vscode/                   polecane rozszerzenie Astro i konfiguracja uruchamiania dla VS Code
.claude/skills/            skille Astro: docs-lookup, astro-best-practices, create-component (sekcja 11)
.claude/rules/             7 plików reguł (konwencje kodu, struktura, testy, przepisy, elementy strony, zdjęcia, funkcje AI), każdy wczytywany przy pracy na pasujących plikach (`paths` na górze pliku)
.github/workflows/ci.yml   etapy po kolei: typy i testy jednostkowe → testy integracyjne → testy e2e → build + Lighthouse → „Wynik” (wymagany do scalenia PR)
.github/pull_request_template.md   szablon opisu PR: co i po co, wiedza z zadania, jak sprawdzone
.github/dependabot.yml     cotygodniowe PR-y z aktualizacjami npm i akcji GitHuba
public/
  _headers                 nagłówki HTTP Cloudflare (komentarze TYLKO przez "#")
  fonts/                   podzbiór Noto Sans (2 pliki .woff2) — patrz global.css i przepis „Brakujący znak w czcionce” (przepisy.md)
  sw.js                    service worker (offline), ma ręczną listę stron
  manifest.webmanifest, offline.html + offline.css, ikony, og-default.jpg, robots.txt
  favicon.svg, icon-*.png, og-default.jpg   przygotowuje Claude z logo — nie edytuj ręcznie
scripts/
  sync-images.mjs          images/ → R2 + data/galeria.db → src/data/galeria.json
  sync-images-funkcje.mjs   funkcje sync-images: czyste (nazwy par i porównywanie nazw bez względu na zapis polskich liter i wielkość liter, klucze R2, opcje, numery, wymiary i dane z aparatu do bazy (z ostrzeżeniem przy nieczytelnym EXIF-ie), czyszczenie plików do R2 z porównaniem pikseli, rozmiar zdjęcia pod znak wodny, sprawdzanie plików dla sprawdz-czyszczenie.mjs, galeria.json ↔ baza ze sprawdzaniem pól i zapis po --podmien) oraz przebieg --usun i --podmien (pytania, R2 i pliki dostają w parametrze) — bez skutków przy imporcie, z testami Vitesta
  sprawdz-czyszczenie.mjs   tylko odczyt: co czyszczenie zostawi w zdjęciach z images/ (uruchamia Wiktor przed --podmien; logika w sync-images-funkcje.mjs)
  build-testowy.mjs        build na danych testowych do dist-testy/ (atrapa R2, tests/dane/galeria.json, stała kolejność galerii przez podmianę src/lib/losowanie.ts) — dla npm test
  start-preview-if-needed.mjs  uruchamia podgląd builda testowego dla testów, port 4323 (Node, działa też na Windowsie)
src/
  assets/moje-zdjecie.jpg  zdjęcie profilowe (o-mnie.astro i Schema.astro)
  assets/logo.svg          logo: nagłówek (Header.astro), stopka (Footer.astro) i znak wodny (sync-images.mjs)
  components/
    Header.astro           logo i menu: pasek u góry (telefon, tablet) albo pasek boczny (od lg)
    Footer.astro
    SEO.astro              meta, Open Graph, Twitter, canonical
    Schema.astro           dane strukturalne JSON-LD: Person, ProfessionalService, WebSite (zawsze), ImageGallery (gdy strona przekaże zdjęcia) i BreadcrumbList (gdy strona przekaże co najmniej 2 pozycje)
    Galeria.astro          siatka, filtry, "Załaduj więcej", lightbox (używana też na / bez filtrów/"Załaduj więcej")
    PorownanieSuwak.astro  suwak przed/po (albo zastępczy przełącznik) na pierwszym ekranie /
    ContactForm.astro      formularz Formspree + walidacja + Turnstile
    NajczestszePytania.astro  lista najczęstszych pytań na /faq/ (treść pytań jest tutaj)
    ui/Container.astro     tylko w-full max-w-240 mx-auto px-4
    ui/Karta.astro         kafelek zdjęcia w galerii
    ui/Pytanie.astro       jedno rozwijane pytanie (<details>, bez JS), odpowiedź w slocie
  data/
    galeria.json           GENEROWANY, nie edytuj ręcznie
    kategorie.ts           lista kategorii LICZONA przy buildzie z galeria.json
    nav.ts                 linki w menu i w stopce (`navLinks`) oraz tylko w stopce (`linkiStopki`)
    siteConfig.json        dane osoby i firmy dla Schema/SEO, lista usług do formularza (`uslugi`)
  lib/galeria.ts           wczytywanie zdjęć (adresy R2, wersje do lightboxa) — wspólne dla / i /galeria
  lib/odmiana.ts           odmiana słowa „zdjęcie” przez liczebnik (1 zdjęcie, 2 zdjęcia, 5 zdjęć)
  lib/kolejnoscGalerii.ts  kolejność zdjęć na /galeria/: PORCJA_GALERII, tasuj() (Fisher–Yates od końca) i ulozGalerie() (najlepsze na górze, reszta wymieszana; pracuje na kopii)
  lib/losowanie.ts         losowaLiczba() — osobny plik tylko po to, żeby build testowy podmienił go na stałą (scripts/build-testowy.mjs)
  lib/stronaGlowna.ts      wybór zdjęć na stronę główną: para do suwaka (wybierzBohatera) i „Wybrane prace” (wybierzWyroznione)
  lib/exif.ts              podpis z danych aparatu do lightboxa (formatujExif, używa Karta.astro)
  lib/zapytanie.ts         link „Zapytaj o podobny retusz” z lightboxa: adres /kontakt/?zdjecie= i tekst wpisywany do wiadomości (tylko przez .value)
  env.d.ts                 typy zmiennych środowiskowych
  layouts/Layout.astro, ArticleLayout.astro
  pages/index.astro, galeria.astro, kontakt.astro, faq.astro, o-mnie.astro, 404.astro
  pages/oferta.astro       szkic oferty — UKRYTY do czasu cen (przepis „Ukryta podstrona” w przepisy.md)
  pages/polityka-prywatnosci.md  polityka prywatności (ArticleLayout) — to strona: zmiana = testy (AGENTS.md, sekcja 3, krok 2)
  styles/global.css        Tailwind v4, @theme (kolory), font Noto Sans
tests/404.spec.ts, a11y.spec.ts, adres-r2.spec.ts, csp.spec.ts, dane-testowe.spec.ts, galeria.spec.ts, kontakt.spec.ts, naglowek.spec.ts, oferta.spec.ts, offline.spec.ts, pasek-przewijania.spec.ts, pytania.spec.ts, seo.spec.ts, sitemapa.spec.ts, suwak.spec.ts; pomocnicze.ts (funkcje dla testów i `test` z automatyczną atrapą statystyk Cloudflare)
tests/strony.ts            wspólna lista stron STRONY i STRONA_POZA_PAMIECIA (strona tylko z buildu testowego) — bez importów, czytają ją i Vitest, i Playwright (przez pomocnicze.ts)
tests/naglowki.ts          czytanie public/_headers reguła po regule (`parsujNaglowki`, `wczytajNaglowki`) — bez importów z Playwrighta, czytają je i Vitest, i Playwright (csp.spec.ts)
tests/dane/galeria.json    dane testowe galerii (edytowane ręcznie) — z nich powstaje strona do testów
tests/piexifjs.d.ts   typy dla piexifjs (paczka ich nie ma) — tylko dla testu EXIF-u
tests/jednostkowe/         testy jednostkowe Vitesta (*.test.ts): ci.test.ts (ci.yml: `needs` i kroki etapu „Wynik”, polecenia etapów i warunki `if:`; progi w lighthouserc.json, skrypty testów w package.json, sprzątanie po teście w vitest.config.ts), dane-galerii.test.ts (oba galeria.json mają te same pola; pole tylko w danych testowych jest dozwolone, gdy zna je skrypt — POLA_GALERII / POLA_EXIF_GALERII), exif.test.ts, kategorie.test.ts, kolejnoscGalerii.test.ts (tasuj i ulozGalerie sterowane parametrem `losuj`), konfiguracja.test.ts (odczytajAdres z astro.config.mjs: tylko adresy http(s) z hostem), naglowki.test.ts (public/_headers: nagłówki bezpieczeństwa i CSP tylko pod regułą /*, Cache-Control dla /_astro/* i /fonts/*), nawigacja.test.ts, odmiana.test.ts, polozenie-testow.test.ts (pliki .test.ts i .spec.ts leżą tam, gdzie je uruchomi Vitest albo Playwright), stronaGlowna.test.ts, strony.test.ts (public/sw.js i lighthouserc.json zgodne z listą STRONY), sync-images.test.ts, zapytanie.test.ts
tests/integracyjne/        testy integracyjne Vitesta (*.test.ts): galeria.test.ts (src/lib/galeria.ts z atrapą R2), porownanie-suwak.test.ts, seo-i-schema.test.ts, service-worker.test.ts (prawdziwy public/sw.js w node:vm z atrapami caches, fetch i zdarzeń), sync-images.test.ts, sync-images-tryby.test.ts (--usun i --podmien na atrapach, baza w pamięci)
vitest.config.ts           konfiguracja Vitesta: dwa projekty, „jednostkowe” i „integracyjne”
images/, data/galeria.db   TYLKO na moim komputerze, poza gitem
```
