# AGENTS.md — portfolio fotograficzne Wiktora (balansbieli.pl)

## ⚠️ ZASADA #1 — PISZESZ TYLKO PO POLSKU

Każde zdanie skierowane do mnie (plan, pytanie, wyjaśnienie, podsumowanie, komentarz w kodzie) jest po polsku. Bez mieszania języków.

Po angielsku zostaje tylko: kod, nazwy technologii i bibliotek (Astro, Tailwind), komendy terminala, nazwy z zewnętrznych API (`addEventListener`, `srcset`).

**Nazwy w kodzie, które tworzysz sam** (zmienne, funkcje, pliki komponentów, klucze w JSON), też piszesz **po polsku**: tak jest napisany cały projekt (`zdjecia`, `adresZdjec`, `formatujExif`, `Karta.astro`, `NA_STRONE`). Trzymaj się tej konwencji.

Jeśli zacząłeś odpowiadać po angielsku, napisz odpowiedź od nowa po polsku zamiast tłumaczyć ją w połowie.

---

## 1. Jak pracujemy

- **Ja (Wiktor)** nie znam się na kodzie. Zlecam pracę i akceptuję zmiany.
- **Ty (Claude Code)** jesteś wykonawcą. Piszesz kod i robisz commity — w moim edytorze (VS Code) albo w terminalu na moim serwerze (VM `opencode`).
- **Claude w czacie (claude.ai)** jest architektem. Planuje zmiany, pisze dla Ciebie zadania i przegląda pull requesty przed scaleniem — na podstawie Twojego raportu (sekcja „Jak sprawdzone” w opisie PR-a) i zmian w PR-ze. Sam nie buduje strony ani nie uruchamia testów: robisz to Ty, na komputerze, na którym pracujesz.

Zasady:
- Rób **tylko to, o co poproszono**. Żadnych poprawek „przy okazji” w innych plikach. Jeśli coś zauważysz, napisz o tym na końcu odpowiedzi.
- **Zatrzymaj się i zapytaj**, zanim: dodasz nowy pakiet npm, zmienisz przepływ zdjęć, dodasz zewnętrzną usługę, usuniesz plik albo zmienisz coś w `.github/`, `astro.config.mjs` lub `public/_headers`. Opisz propozycję, ale jej nie wdrażaj. Wyjątki są opisane w `przepisy.md` („Ukryta podstrona”, „Nowa zmienna środowiskowa”).
- **Przed zmianą** pokaż krótki plan: 2–4 punkty, co i gdzie zmienisz, zwykłym językiem. Potem od razu pracuj: na moją zgodę czekasz tylko wtedy, gdy zadanie mówi „najpierw plan” albo działa zasada „Zatrzymaj się i zapytaj”.
- **Zadania od Claude** są opisane słowami: cel, pliki, ograniczenia, sprawdzenia i kiedy zadanie jest gotowe. Kod piszesz sam, według opisu. Teksty, wartości i fragmenty kodu, które zadanie podaje dosłownie, przepisujesz dokładnie. Jeśli opis jest niejasny albo nie zgadza się z kodem (np. nie ma takiej funkcji albo pliku), zatrzymaj się i zapytaj, zamiast zgadywać. Jeśli zadanie mówi „najpierw plan”, pokaż plan i nie zmieniaj plików, dopóki nie odpowiem.
- **Pluginy i skille:** ten plik i zadanie od Claude mają pierwszeństwo przed ich instrukcjami. Zadanie od Claude jest już zaprojektowane, więc nie zaczynasz projektowania od nowa. Pracujesz w głównym folderze projektu, bez kopii roboczych (git worktree). Plany i notatki robocze zapisujesz tylko w `docs/superpowers/` (git go pomija). Pracę kończysz zawsze wypchnięciem własnej gałęzi i pull requestem (sekcja 3) — nigdy nie scalasz niczego z `main`, także lokalnie.
- **Blokady.** Zabezpieczenia są trzy: reguła na GitHubie (na `main` tylko przez PR z zielonym „Wynikiem” — każdy push na `main` jest odrzucany), Twoje blokady w `.claude/settings.local.json` w folderze projektu i zasady z tego pliku. Pliku z blokadami nie ma w repo: każdy komputer ma własny, zakładany ręcznie przez Wiktora. Bez pytania odmawiają m.in.: push na `main` i jego groźne odmiany (`--force`, `--delete`, `+gałąź`, `:gałąź`), `gh pr merge` i inne polecenia `gh` omijające PR, `git merge`, `git rebase`, `git worktree`, dodawanie wszystkiego naraz (`git add -A`, `git add .`), `git reset --hard`, `git clean`, `npm install`, `npm run sync-images` i skrypty z `scripts/`, prawdziwy build i podgląd (`npm run build`, `dev`, `preview`) oraz czytanie `.env`, `images/` i `data/`. Push gałęzi i `gh pr create` zawsze pytają. Jeśli blokada odmówi, nie obchodź jej innym zapisem tego samego (inne polecenie, skrypt, `bash -c`) — napisz mi, czego potrzebujesz i po co. Jeśli w folderze projektu nie ma `.claude/settings.local.json`, nie zaczynaj pracy, tylko napisz mi o tym — działałbyś wtedy bez blokad.
- **Nie zakładaj `CLAUDE.md` ani `CLAUDE.local.md`** — ani w tym folderze, ani w folderach nad nim (także przez `/init` czy podpowiedź „Give Claude rules to remember”). Claude Code czyta `AGENTS.md` sam tylko wtedy, gdy takich plików nie ma; z nimi te zasady przestałyby się wczytywać. Sprawdzenie: `/memory` pokazuje `AGENTS.md` (Claude Code co najmniej 2.1.281).

**Pliki reguł w `.claude/rules/`.** Część instrukcji jest w osobnych plikach. Claude Code wczytuje taki plik dopiero wtedy, gdy czyta albo zmienia pasujący plik (kolumna „Kiedy się wczytuje”). Przy tworzeniu nowego pliku reguła wczytuje się dopiero przy jego zapisie, czyli za późno. Dlatego **zanim zaczniesz zadanie z danego obszaru, przeczytaj pasujący plik z `.claude/rules/`**, jeśli nie masz go jeszcze w rozmowie. Zakazy z sekcji 2 i pułapki z sekcji 11 obowiązują zawsze, niezależnie od tych plików.

| Plik | Kiedy się wczytuje | Co zawiera |
|---|---|---|
| `konwencje-kodu.md` | pliki w `src/` | TypeScript, komponenty i importy, style i kolory, zaokrąglenia, dostępność, obrazy |
| `zdjecia.md` | `scripts/`, `src/lib/` (bez `odmiana.ts`), `src/data/`, komponenty galerii, suwaka i `ui/`, `index.astro`, `galeria.astro`, `astro.config.mjs`, `tests/dane/`, testy zdjęć i `sync-images` | przepływ zdjęć, R2, EXIF, `wyroznione`, `paraSuwaka`, `najlepsze` |
| `testy.md` | `tests/`, `scripts/build-testowy.mjs`, `scripts/start-preview-if-needed.mjs`, konfiguracje Playwrighta i Vitesta, `.github/workflows/`, `src/lib/`, `src/data/` | dane testowe, poziomy testów |
| `elementy-strony.md` | `src/`, `public/` | nagłówek, galeria, strona główna, suwak, formularz, Schema, SEO |
| `przepisy.md` | `src/`, `public/`, `astro.config.mjs`, `lighthouserc.json`, `tests/strony.ts`, testy `*.spec.ts`, `.env.example`, `.github/workflows/` | podstrony, zmienna środowiskowa, kolory, czcionka, pole formularza, Schema, treści powtórzone (bez „Nowe zdjęcie w galerii”) |

---

## 2. Czego NIGDY nie robić

1. **Nigdy nie wypychaj na `main` i nigdy nie scalaj pull requestów.** Wolno Ci wypchnąć tylko własną gałąź zadania, poleceniem z sekcji 3 (`git push -u origin <gałąź>`): bez `--force`, bez `--delete` i nigdy samo `git push` bez nazwy gałęzi. Pull request scala wyłącznie Wiktor — nie używaj `gh pr merge`, `gh api` ani `gh auth`. GitHub i tak odrzuci push na `main`, ale ta zasada obowiązuje niezależnie od tego. Nie używasz też `git merge`, `git rebase` ani `git worktree`. Gdy Twoja gałąź ma konflikt z `main`, napisz mi o tym — nie rozwiązuj go sam.
2. **Nie importuj niczego z folderu `images/`** w `src/`. Tego folderu nie ma w gicie ani na Cloudflare Pages, więc build na produkcji się wysypie.
3. **Nie edytuj ręcznie `src/data/galeria.json` i nie uruchamiaj `npm run sync-images`** (ani innych skryptów z `scripts/`, które zapisują `galeria.json` lub `data/galeria.db`). Zdjęcia dodaję tylko ja: skrypt pyta o opisy, wgrywa pliki do R2 kluczami z `.env` i przepisuje `galeria.json`. `node scripts/sprawdz-czyszczenie.mjs` też uruchamiam tylko ja: niczego nie zapisuje, ale czyta moje zdjęcia z `images/`. Jeśli zadanie wymaga odświeżenia `galeria.json`, napisz mi, że mam to zrobić sam.
4. **Nie dodawaj adaptera `@astrojs/cloudflare`, SSR ani `output: "server"`.** Strona jest w pełni statyczna.
5. **Nie pisz składni Tailwind v3.** Nie ma `tailwind.config.js` ani `@tailwind base`. Kolory są w `@theme` w `global.css`. Zamienniki:
   - `bg-opacity-50` → `bg-black/50`
   - `flex-shrink-0` / `flex-grow` → `shrink-0` / `grow`
   - `shadow-sm` → `shadow-xs`, `shadow` → `shadow-sm` (tak samo `blur`). Zaokrągleń to nie dotyczy: w projekcie są tylko `rounded-sm`, `rounded-md`, `rounded-lg` i `rounded-full`, a reszta skali jest wyłączona (`rounded-xs` nic nie robi) — `.claude/rules/konwencje-kodu.md`, „Style”.
   - `bg-gradient-to-r` → `bg-linear-to-r`
   - `ring` (3 px) → `ring-3`
   - `outline-none` → `outline-hidden`
6. **Kod przeglądarki w pliku `.astro` pisz tylko w `<script>`.** Zmiennych z `---` tam nie ma, więc przekazuj je przez atrybuty `data-*`.
7. **`.env` nie jest dla Ciebie.** To konfiguracja produkcyjna — jest tylko jeden, u mnie (do `sync-images`). Nie czytasz go, nie tworzysz, nie kopiujesz, nie wypisujesz i nie commitujesz. Nie uruchamiasz poleceń, które biorą z niego prawdziwe wartości: `npm run dev`, `npm run build`, `npm run preview`, `npm run sync-images`. Cała Twoja praca działa bez `.env`, na danych testowych i atrapach (`npm test`, `npm run build:testy`, `npm run preview:testy`). Jeśli coś bez `.env` nie działa, to błąd do opisania w raporcie, a nie powód, żeby `.env` założyć.
8. **Nie usuwaj i nie zmieniaj atrybutów, na których stoją testy.** Chodzi nie tylko o `data-testid`. Kontraktem są też `id` i atrybuty `data-*` / `aria-*`, których szukają testy (np. `id="lightbox-przelacznik"`, `data-porownanie-suwak`, `aria-pressed`). Zanim zmienisz albo usuniesz `id` czy atrybut, poszukaj go w `tests/`. Jeśli zadanie wymaga takiej zmiany, popraw test w tym samym commicie.
9. **Nie dodawaj logiki układu (flex, grid) do `Container.astro`.** Ma zostać prostym opakowaniem szerokości.
10. **Nie używaj `git add -A`.** Dodawaj tylko pliki zmienione w tym zadaniu. Jeśli `git status` pokazuje zmieniony `src/data/galeria.json`, którego nie ruszałeś, nie commituj go i zapytaj mnie. Wyjątek: commit `galeria.json`, o który sam poproszę po `sync-images` (sekcja 10, „Nowe zdjęcie w galerii”).

---

## 3. Gałąź, sprawdzenie, commit, pull request

Każde zadanie idzie przez osobną gałąź i pull request (PR) do `main`. Na `main` nic nie trafia bez PR-a i zielonego CI (reguła na GitHubie), a Cloudflare wdraża stronę z `main` dopiero po scaleniu, które robi Wiktor.

1. **Przed pierwszą zmianą: świeży `main` i nowa gałąź.**
   ```
   git switch main
   git pull
   git switch -c <typ>/<krotki-opis>
   ```
   `<typ>` jak w komunikacie commita (`feat`, `fix`, `chore`, `docs`, `test`), opis małymi literami, bez polskich znaków, słowa połączone myślnikiem, np. `feat/testy-vitest`. Jeśli zadanie od Claude podaje nazwę gałęzi, użyj jej. Jeśli `git status` pokazuje zmiany, których nie robiłeś, zatrzymaj się i zapytaj. Poprawki do PR-a, który nie jest jeszcze scalony, robisz na jego gałęzi (`git switch <gałąź>`), bez zakładania nowej.
2. **Sprawdzenie robisz Ty** — Claude w czacie nie buduje strony. Zawsze uruchom `npm test` (wszystkie etapy po kolei, tak jak CI: typy, testy jednostkowe, integracyjne i e2e — build na danych testowych i Playwright; zatrzymuje się na pierwszym błędzie). Prawdziwego buildu (`npm run build`) nie uruchamiasz — potrzebuje `.env` (sekcja 2, punkt 7). Prawdziwy build ze zdjęciami z R2 i Lighthouse robi CI (etap „Build i Lighthouse”); bez niego nie ma zielonego „Wyniku”. Jeśli zadanie od Claude podaje dodatkowe sprawdzenia (np. co ma być w zbudowanej stronie: fragment HTML, JSON-LD, nazwa pliku), wykonaj je na `dist-testy/` (powstaje w `npm test` albo `npm run build:testy`) i zapisz wynik. Wyjątek: gdy zmieniasz tylko pliki `.md` poza `src/` (np. `AGENTS.md`, `README.md`, `.claude/`), testy pomijasz — napisz to w raporcie. Plik `.md` w `src/pages/` (np. `polityka-prywatnosci.md`) to strona, więc testy uruchamiasz jak zwykle.

   Wynik `npm test` czytaj z samego polecenia, bez potoku: w `npm test | tail -20` kod wyjścia pochodzi z `tail`, więc czerwone testy wyglądają na sukces. Jeśli potok jest potrzebny, w zsh najpierw `setopt pipefail` (w bashu `set -o pipefail`).

   **Ile razy testować.** W trakcie pracy uruchamiaj tylko testy pasujące do zmiany. Cały `npm test` uruchom raz, na końcu, przed commitem, i drugi raz tylko wtedy, gdy po przeglądzie coś poprawiłeś. Zielonych testów nie powtarzaj, nie mierz wydajności i nie porównuj działania strony przed zmianą i po niej. Wyjątki: celowe usterki, błąd, który raz się pojawia, a raz nie, i zadanie, które prosi o więcej sprawdzeń.

   **Celowe usterki.** Jeśli zadanie od Claude dodaje testy i wskazuje celowe usterki (zwykle 2–3), po zielonym `npm test` wprowadzaj je po jednej do kodu (nie do testu), uruchom pasujące testy — mają być czerwone — i cofnij usterkę; na koniec `git diff` ma pokazywać tylko zmiany z zadania. Wynik każdej usterki (co zepsułeś, który test się zaczerwienił) idzie do raportu.
3. **Jeśli check, build albo testy nie przechodzą, nie commituj.** Napraw błąd albo opisz mi problem.
4. `git status`, żeby zobaczyć, co się zmieniło.
5. `git add <konkretne pliki>`.
6. `git commit -m "fix: krótki opis po polsku"`. Przedrostki: `feat:` (nowa funkcja), `fix:` (poprawka), `chore:` (porządki), `docs:`, `test:`.
7. **Przegląd, potem push gałęzi.**
   - Najpierw przegląd zmian: `/code-review high --max-findings all main...<gałąź>` — bez `--fix` i bez `--comment`. Na Opusie: `/code-review high --max-findings all --include-nits --include-pre-existing main...<gałąź>`, bo bez tych dwóch flag przegląd ukrywa tam drobiazgi i błędy sprzed zmiany. Każdą uwagę sprawdź w kodzie: prawdziwy błąd w zakresie zadania popraw (znowu `npm test`, potem `git commit --amend --no-edit` — ten commit nie jest jeszcze wypchnięty), problem poza zakresem albo wymagający decyzji tylko wypisz, fałszywy alarm odrzuć z jednym zdaniem powodu. Przegląd pomijasz przy commicie `galeria.json` po `sync-images` (sekcja 10), przy zmianach tylko w plikach `.md` (gdy pomijasz też testy — krok 2) i gdy zadanie od Claude mówi inaczej.
   - Potem push: najpierw `git branch --show-current` — jeśli wychodzi `main`, nie wypychaj i napisz mi o tym. Potem `git push -u origin <gałąź>` (przy poprawkach do istniejącego PR-a: `git push origin <gałąź>`).
8. **Pull request z wiedzą z zadania.** Opis zapisz w pliku `opis-pr.md` w głównym folderze projektu (git go pomija), według szablonu `.github/pull_request_template.md`:
   - „Co i po co”, „Wiedza z zadania” i „Do obejrzenia przed Merge” przepisz z zadania od Claude bez skracania. Jeśli zadanie ich nie ma, napisz je sam z tego, co ustaliliśmy w rozmowie: decyzje i dlaczego tak, odrzucone warianty, pułapki.
   - „Jak sprawdzone” to Twój raport dla Claude w czacie: Wiktor kopiuje go z PR-a do czatu, a Claude ocenia PR na jego podstawie, bez własnego buildu. Pisz konkretnie:
      - każde polecenie z punktu 2 i jego prawdziwy wynik (np. `npm test` — 155 passed, 3 skipped), a przy dodatkowych sprawdzeniach z zadania — co pokazały;
      - celowe usterki: każda — co zepsułeś, który test się zaczerwienił i że usterka jest cofnięta (albo „zadanie ich nie wskazało”);
      - „Przegląd /code-review”: liczba uwag, poprawione (co), poza zakresem, odrzucone — każda z jednym zdaniem powodu, czas i tokeny z powiadomienia o zakończeniu (albo „pominięty, bo …”);
      - model, wysiłek (`echo $CLAUDE_EFFORT`) i czas od założenia gałęzi do PR-a (początek pokaże `git reflog show --date=iso <gałąź>`); jeśli w trakcie przełączył się model — kiedy i na jaki;
      - użyte skille i pluginy (albo „żadne”);
      - zmienione pliki: wynik `git diff --stat origin/main...HEAD`;
      - odstępstwa od zadania: co zrobiłeś inaczej niż w opisie i dlaczego (albo „brak”);
      - czego nie sprawdziłeś, ryzyka i otwarte pytania;
      - rzeczy zauważone przy okazji, których nie naprawiałeś.
   - Do „Wiedzy z zadania” dopisz własne decyzje i pułapki, na które trafiłeś przy pracy.

   Potem `gh pr create --base main --head <gałąź> --title "<komunikat commita>" --body-file opis-pr.md` i podaj mi link do PR-a. Przy poprawkach do istniejącego PR-a dopisz w `opis-pr.md`, co się zmieniło, i uruchom `gh pr edit <numer> --body-file opis-pr.md`.

Commit, przegląd, push gałęzi i PR robisz po kolei, bez pytania w rozmowie (polecenia `git push` i `gh pr create` i tak zatwierdzam w okienku). Jeden commit to jedna zamknięta zmiana. PR-a nigdy nie scalasz.

---

## 4. Jak mi raportować zmianę

Każdą odpowiedź po zmianie w kodzie kończysz tym szablonem (przy drobiazgach wystarczy jedno zdanie na punkt):

```
Co się zmieniło: [jak to wygląda/działa w przeglądarce, bez nazw plików i klas]
Dlaczego tak: [tylko jeśli był realny wybór między podejściami, inaczej pomiń]
Build/testy: [✅ przeszły / ❌ co nie przeszło]
Co sprawdzić: [konkretna czynność, np. "zmniejsz okno, żeby zobaczyć wersję mobilną"]
PR: [link do pull requesta]
```

- Tłumacz efekt, a nie implementację. Szczegóły techniczne podawaj tylko, jeśli o nie zapytam.
- Jeśli potrzebna jest moja decyzja (układ, kolor, tekst), zadaj pytanie wprost i nie idź dalej bez odpowiedzi.

---

## 5. Projekt w skrócie

- **Stos:** Astro 7, Tailwind CSS v4 (`@tailwindcss/vite`), TypeScript strict, Node 24 — minimum i wersja, na której budują CI i Cloudflare Pages (dokładnie w `.node-version`); starszego nie używamy, na komputerach Wiktora bywa nowszy
- **Hosting:** Cloudflare Pages, automatyczny deploy z brancha `main`, statyczny `dist/`
- **Usługi:** Cloudflare R2 (zdjęcia), Formspree (formularz), Cloudflare Turnstile (ochrona formularza), Cloudflare Web Analytics
- **Dane:** pliki w `src/data/`, bez kolekcji treści Astro (content collections)
- **Poza zakresem:** blog i pobieranie zdjęć przez odwiedzających (celowo utrudniamy kopiowanie). Opinie klientów i link do Instagrama są odłożone na później.

### Zmienne środowiskowe (`.env`, wzór w `.env.example`, typy w `src/env.d.ts`)

Plik `.env` z prawdziwymi wartościami jest tylko u Wiktora (sekcja 2, punkt 7). CI bierze je z sekretów GitHuba — poza `PUBLIC_TURNSTILE_SITE_KEY`, który w CI jest jawnym kluczem testowym Cloudflare wpisanym w `.github/workflows/ci.yml`, a nie sekretem. Build testowy i testy mają własne wartości testowe.

| Zmienna | Czy wymagana | Do czego |
|---|---|---|
| `PUBLIC_R2_URL` | **tak**, bez niej build się przerywa | adres bucketa R2 ze zdjęciami |
| `PUBLIC_FORMSPREE_ID` | nie, ale zalecana — bez niej build przejdzie z ostrzeżeniem (`ZALECANE_ZMIENNE`), a formularz nie wyśle żadnej wiadomości | samo ID formularza, nie cały URL |
| `PUBLIC_TURNSTILE_SITE_KEY` | nie, ale zalecana — bez niej build przejdzie z ostrzeżeniem (`ZALECANE_ZMIENNE`) | ochrona formularza przed spamem — bez niej widżet Turnstile się nie pokazuje |
| `PUBLIC_CF_BEACON_TOKEN` | nie | analityka Cloudflare |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | tylko dla `sync-images` | **sekrety**, nigdy z przedrostkiem `PUBLIC_` |

### Komendy

- `npm ci`: instalacja zależności dokładnie według `package-lock.json` — jedyny sposób instalacji dla Ciebie (`npm install` jest zablokowany, a nowy pakiet tylko za zgodą — sekcja 1)
- `npm run check`: sprawdzanie typów (`astro check`) — pierwszy etap `npm test`, działa bez `.env`
- `npm run dev`: serwer deweloperski (localhost:4321) — tylko Wiktor, potrzebuje `.env`
- `npm run build`: prawdziwy build do `dist/` — tylko Wiktor i CI (prawdziwe wartości z `.env` albo z sekretów GitHuba)
- `npm run preview`: podgląd `dist/` (localhost:4322) — tylko Wiktor
- `npm run build:testy`: build na danych testowych do `dist-testy/` (atrapa R2, wartości testowe, bez `.env`) — dla wykonawcy
- `npm run preview:testy`: podgląd `dist-testy/` (localhost:4323) — dla wykonawcy
- `npm test`: wszystkie etapy po kolei, tak jak CI, do pierwszego błędu: `npm run check` → `npm run test:jednostkowe` → `npm run test:integracyjne` → `npm run test:e2e`
- `npm run test:jednostkowe`, `npm run test:integracyjne`: testy Vitesta (`tests/jednostkowe/`, `tests/integracyjne/`), kilka sekund; oba naraz: `npx vitest run` (`.claude/rules/testy.md`, „Poziomy testów”)
- `npm run test:e2e`: build na danych testowych do `dist-testy/` (`npm run build:testy`), potem testy Playwright (Chrome desktop i mobile, testy dostępności axe). Testy nigdy nie widzą prawdziwych zdjęć — `.claude/rules/testy.md`, „Dane testowe”
- `npm run sync-images` — tylko ja; tryby podaje się po `--`, np. `npm run sync-images -- --podmien <plik>`: `--uzupelnij` (brakujące opisy i kategorie), `--wyroznij` (strona główna i góra galerii), `--podmien <plik>` (nowa wersja zdjęcia), `--usun <plik>` (TRWALE usuwa)
- `node scripts/sprawdz-czyszczenie.mjs` — tylko ja, tylko odczyt, przed `--podmien`

---

## 6–9. Zdjęcia, testy, konwencje kodu, elementy strony

Opisy są w `.claude/rules/` (tabelka w sekcji 1). Zanim utworzysz nowy plik w `src/` albo zrobisz przegląd kodu, przeczytaj `konwencje-kodu.md`.

---

## 10. Przepisy

Przepisy na typowe zmiany są w `.claude/rules/przepisy.md` (tabelka w sekcji 1). Tu zostaje tylko „Nowe zdjęcie w galerii”, bo ta praca nie wymaga czytania plików z `src/`.

**Nowe zdjęcie w galerii:** zdjęcia dodaję tylko ja (`npm run sync-images` na komputerze z `.env`). W kodzie nic nie trzeba zmieniać. Gdy poproszę o commit `galeria.json` po `sync-images`:
1. Pomiń krok 1 sekcji 3 (zmiana leży już na świeżym `main`, a `git pull` z niezacommitowaną zmianą może się nie udać) i od razu `git switch -c zdjecia/<RRRR-MM-DD-GGMM>`.
2. W commicie tylko `src/data/galeria.json`, komunikat ode mnie (bez niego `feat: zdjęcia w galerii`). Samego pliku nie zmieniasz (sekcja 2, punkt 3).
3. Dalej jak w sekcji 3: sprawdzenie, push gałęzi (bez `/code-review`), PR.

Po `--usun` i `--podmien` pliki w R2 zmieniają się od razu, a `galeria.json` na `main` dopiero po scaleniu PR-a: taki PR scalam od razu, przed wszystkimi innymi. Jeśli w tym czasie CI innego PR-a padnie na zdjęciu z R2, to nie błąd w kodzie: napisz mi o tym w raporcie, po scaleniu PR-a ze zdjęciami wystarczy ponowić przebieg.

---

## 11. Pułapki

1. **Astro 7.** Twoja wiedza może dotyczyć starszej wersji. Gdy nie masz pewności co do API Astro, sprawdź w oficjalnej dokumentacji (Context7 albo docs.astro.build) zamiast zgadywać.
2. **`Astro.url` a `Astro.site`:** `Astro.url` to adres bieżącej strony, a `Astro.site` to domena z konfiguracji. Absolutne adresy buduj przez `Astro.site`.
3. **W `public/_headers` komentarz to tylko `#`.** Styl `/* */` Cloudflare czyta jako wzorzec ścieżki i nagłówki przestają działać.
4. **W `astro.config.mjs` nie ma `import.meta.env`.** Zmienne wczytuje `loadEnv` z Vite.
5. **Service worker:** strony HTML pobiera najpierw z sieci (network-first), a pliki z `/_astro/` i zdjęcia najpierw z cache. Nie zmieniaj tego bez pytania — przy cache-first dla stron odwiedzający po deployu widzieli starą treść.
6. **Formspree ID** to sam identyfikator (np. `xzznnkyq`), a nie pełny URL.
7. **Content-Security-Policy (CSP) w `public/_headers`.** Przeglądarka ładuje skrypty, style, ramki i połączenia tylko z miejsc z tej listy. Dlatego:
   - żadnych `onclick=` / `onload=`, `style="..."`, `<script>` z atrybutem `is:inline` ani `set:html` z kodem JS — wszystko, co wklejone w HTML, zostanie zablokowane (`set:html` z danymi JSON-LD jest w porządku),
   - w `astro.config.mjs` zostają `build.inlineStylesheets: 'never'` i `vite.build.assetsInlineLimit: 0` — bez nich Astro wkleja małe skrypty i style prosto do HTML,
   - nowa zewnętrzna usługa (skrypt, ramka, `fetch` do innej domeny) = najpierw zapytaj, potem dopisz jej domenę do właściwej dyrektywy CSP w `_headers`,
   - `tests/csp.spec.ts` czyta politykę z `_headers` i wykrywa naruszenia na wszystkich stronach (także przy wysyłce formularza i rejestracji service workera) — nowa podstrona trafia do `STRONY` w `tests/strony.ts`.
8. **Link w środku zdania pisz w tej samej linii co tekst wokół niego.** Gdy między tekstem a znacznikiem (np. `<a>`) jest przejście do nowej linii, Astro przy buildzie usuwa spację i na stronie słowa sklejają się z linkiem („przezSwissTransfer”). Dobrze: `Pliki wyślij przez <a href="…">SwissTransfer</a>: jest darmowy`.
9. **Zapis `\uXXXX` w kodzie zostaw jako zapis.** Narzędzia edycji potrafią przy zapisie zamienić go na dosłowny, niewidoczny znak (np. `\uFEFF`, `\u200B`). W kodzie, który takie znaki usuwa, i w testach, które je sprawdzają, test sprawdzałby wtedy sam siebie. Dosłowne znaki w plikach repo łapie test `tests/jednostkowe/niewidoczne-znaki.test.ts` (podaje plik, linię i kod znaku), więc plików repo nie przeszukujesz już grepem. Same zostają trzy rzeczy: (1) w `git diff` zapis `\u…` nie może zniknąć; (2) gdy zmieniasz tylko pliki `.md` i pomijasz `npm test`, uruchom sam ten test: `npx vitest run tests/jednostkowe/niewidoczne-znaki.test.ts`; (3) `opis-pr.md` jest poza gitem, więc test go nie widzi — `grep -nP '[\x{200B}-\x{200F}\x{202A}-\x{202E}\x{2060}-\x{2064}\x{FEFF}]' opis-pr.md` ma nic nie znaleźć.

---

## 12. Tylko jeśli dodajesz do strony funkcję opartą o AI (zasady Fluent 2 RAI)

Dziś strona nie ma takich funkcji. Zanim zaczniesz jakąkolwiek (także prototyp), przeczytaj `.claude/funkcje-ai.md`.
