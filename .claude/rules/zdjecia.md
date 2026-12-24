---
paths:
  - "scripts/**"
  - "src/lib/galeria.ts"
  - "src/lib/stronaGlowna.ts"
  - "src/lib/kolejnoscGalerii.ts"
  - "src/lib/losowanie.ts"
  - "src/lib/exif.ts"
  - "src/lib/zapytanie.ts"
  - "src/data/**"
  - "src/components/Galeria.astro"
  - "src/components/PorownanieSuwak.astro"
  - "src/components/ui/**"
  - "src/pages/index.astro"
  - "src/pages/galeria.astro"
  - "astro.config.mjs"
  - "tests/dane/**"
  - "tests/**/sync-images*"
  - "tests/integracyjne/galeria.test.ts"
  - "tests/integracyjne/porownanie-suwak.test.ts"
  - "tests/jednostkowe/stronaGlowna.test.ts"
  - "tests/jednostkowe/kolejnoscGalerii.test.ts"
  - "tests/jednostkowe/exif.test.ts"
  - "tests/jednostkowe/zapytanie.test.ts"
  - "tests/jednostkowe/dane-galerii.test.ts"
  - "tests/galeria.spec.ts"
  - "tests/suwak.spec.ts"
  - "tests/dane-testowe.spec.ts"
  - "tests/piexifjs.d.ts"
---

# Przepływ zdjęć — portfolio fotograficzne (balansbieli.pl)

Dawna sekcja 7 `AGENTS.md` (część o zdjęciach: schemat, R2, czyszczenie plików, EXIF, `wyroznione`, `paraSuwaka` i `najlepsze`). Claude Code wczytuje ten plik sam, gdy czyta albo zmienia plik zdjęć: skrypty w `scripts/`, `src/lib/galeria.ts`, logikę strony głównej, kolejności galerii, podpisu EXIF i linku „Zapytaj o podobny retusz” w `src/lib/`, dane w `src/data/`, komponenty galerii i suwaka, strony `/` i `/galeria`, `astro.config.mjs`, dane testowe w `tests/dane/` albo testy zdjęć i `sync-images`. Zakazy z sekcji 2 i pułapki z sekcji 11 `AGENTS.md` obowiązują niezależnie od niego.

```
images/październik_26_EDYCJA_DSC7102.jpg (+ opcjonalnie październik_26_PRZED_DSC7102.jpg — PRZED w miejscu EDYCJA;
                      kandydat to JPG z „EDYCJA_” w nazwie (także _IMG_1234, _DSCF1234) albo z numerem DSC;
                      dawny sposób też działa: DSC_1234.jpg + przed_DSC_1234.jpg, wielkość liter bez znaczenia)
  → npm run sync-images
      ├─ wysyła pliki do Cloudflare R2
      ├─ zapisuje dane (opis, kategorie, wymiary, EXIF) do data/galeria.db
      └─ eksportuje src/data/galeria.json   ← to trafia do gita
  → src/lib/galeria.ts (wczytajZdjecia) czyta galeria.json i skleja adresy z PUBLIC_R2_URL — wspólne dla / i /galeria
  → Galeria.astro → Karta.astro (<Image> z astro:assets robi miniatury przy buildzie)
  → wczytajZdjecia() robi też przez getImage() wersje do lightboxa (webp, dłuższy bok 1280 i 1920 px)
```

- Na stronie nie ma żadnego adresu z R2: miniatury, lightbox i dane dla Google (Schema.org) wskazują pliki w `/_astro/`. Oryginały z R2 pobiera tylko build.
- **Do R2 trafia tylko czysty JPG.** Bucket jest publiczny, a klucze plików są jawne (`galeria.json` leży w publicznym repo). `wyczyscExifDoR2()` (`scripts/sync-images-funkcje.mjs`) przechodzi plik po znacznikach JPEG-a, bez ponownej kompresji, i zostawia w czystym oryginale (`zdjecia/…`) tylko białą listę: EXIF (`Make`, `Model`, `Orientation`, `DateTimeOriginal`, `DateTimeDigitized`, `LensModel`, `LensMake`, `LensSpecification`, `ExposureTime`, `FNumber`, `ISO`, `FocalLength`), profil kolorów ICC, nagłówki JFIF (bez miniatury) i Adobe oraz dane obrazu do znacznika końca. Znika wszystko inne: GPS, numery seryjne, autor i prawa autorskie, komentarze, nazwa programu, XMP, IPTC, miniatury, podglądy z aparatu i dane doklejone po końcu obrazu (np. film z „Motion Photo”). Pola EXIF z białej listy zostają tylko w zapisie z normy (typ i liczba wartości, tekst do pierwszego znaku NUL); pole w innym zapisie wypada, a nietypowy zapis obrotu, niepełny albo rozjechany profil ICC i znacznik DNL zatrzymują wgranie pliku. Czyszczenie nie wykryje danych schowanych w samych danych obrazu: bajtów dopisanych na końcu danych skanu (przed znacznikiem końca obrazu) ani nieużywanych tabel kodowania (DQT, DHT) — dekoder je pomija, więc piksele się nie zmieniają, porównanie ich nie złapie i trafiłyby do R2. Biała lista chroni przed metadanymi, które zapisują aparaty i programy, a nie przed danymi celowo ukrytymi w pliku. Treści profilu kolorów (opisu, praw autorskich, opisu urządzenia) czyszczenie nie sprawdza — profil z kalibracji monitora może mieć w opisie nazwisko albo numer seryjny monitora; co pójdzie do R2, pokazuje linia „Profil kolorów” w `sprawdz-czyszczenie`, a zdjęcia eksportuję w sRGB albo Display P3. Nowe pole na białej liście = decyzja Wiktora + test.
- `plikiDoWgrania()` po czyszczeniu porównuje piksele, wymiary i obrót z oryginałem. Przy różnicy, tak samo jak przy pliku, którego nie da się wyczyścić, nic nie trafia do R2. Wersja ze znakiem wodnym (`znak/…`) powstaje z czystego pliku. Pliki inne niż JPG (PNG, HEIC, TIFF, WebP) i JPG bez `EDYCJA_`/DSC skrypt pomija z ostrzeżeniem; przy braku „przed” pyta, czy dodać. „Przed” to `przed_` na początku nazwy, tuż przed numerem DSC, za `EDYCJA_` albo gdziekolwiek w nazwie bez `EDYCJA_`; w innym miejscu przed `EDYCJA_` to opis zdjęcia „po” (np. `sesja_przed_slubem_EDYCJA_DSC1.jpg`). Pliki przed `--podmien` sprawdzam `node scripts/sprawdz-czyszczenie.mjs` (sekcja 5).
- Wymiary pliku „przed” build odczytuje z R2 (`inferRemoteSize`). Brak pliku „przed” w R2 = build przerywa się z komunikatem, którego pliku brakuje. Brak kopii ze znakiem wodnym (`znak/…`, dla „po” albo „przed”) też przerywa build (decyzja Wiktora z 24.12): inaczej w podglądzie, w danych dla Google i w sitemapie byłby czysty oryginał. Komunikat mówi, którego pliku brakuje („po” czy „przed”) i co zrobić: po `--usun` scalić PR ze zdjęciami i nie uruchamiać `--podmien` (wgrałoby usunięte zdjęcie z powrotem), w innym przypadku włożyć podany plik do `images/` i uruchomić `npm run sync-images -- --podmien <plik „po”>`. Klucz spoza `zdjecia/` też przerywa build (`kluczZnak()`).
- Adresy z R2 przekazywane do `getImage()` i `<Image>` mają na końcu wersję pliku (`?v=` + skrót ETag z zapytania `HEAD`, funkcja `adresZWersjaWR2()` w `src/lib/galeria.ts`). Astro liczy nazwy plików w `/_astro/` z adresu, a nie z treści, a te pliki przeglądarka i `sw.js` trzymają długo — bez wersji zdjęcie podmienione przez `--podmien` dostałoby starą nazwę i odwiedzający widzieliby starą wersję. Nie usuwaj tej wersji z adresów.
- `--usun` i `--podmien` zmieniają R2 od razu, a `galeria.json` na `main` dopiero po scaleniu PR-a ze zdjęciami (decyzja Wiktora 1.12: tylko ostrzeżenie, bez zmiany przepływu). W tym czasie każdy prawdziwy build z `main` — CI innych PR-ów i Dependabota, poniedziałkowy przebieg CI, ponowne wdrożenie w Cloudflare — po `--usun` pada na brakującym pliku w R2, a po `--podmien` bierze nową treść ze starymi wymiarami i EXIF-em. Skrypt ostrzega o tym na końcu obu trybów (`ostrzezenieOScaleniu()`), a ściąga i `AGENTS.md` (sekcja 10) każą scalić taki PR przed wszystkimi innymi. Listę kluczy kasowanych przez `--usun` (oryginały i kopie ze znakiem) daje `kluczeDoUsuniecia()` z testem — bez kopii `znak/…` w publicznym buckecie zostałyby zdjęcia z usuniętej pracy.

- Komponenty zawsze opierają się na `galeria.json`, nigdy na bazie SQLite.
- `astro.config.mjs` buduje `image.remotePatterns` z `PUBLIC_R2_URL`. Przy zmianie domeny zdjęć kod się nie zmienia — tylko wartość `PUBLIC_R2_URL` w czterech miejscach po stronie Wiktora: `.env`, zmienne Cloudflare Pages, sekret GitHub Actions i sekret Dependabota (przepis „Nowa zmienna środowiskowa” w `przepisy.md`).
- EXIF czytany jest z pliku „przed” (oryginał z aparatu), jeśli taki istnieje; pola, których tam brakuje, skrypt uzupełnia z pliku „po” (`pobierzExifZPary()`).
- Pola `wyroznione` i `paraSuwaka` (ustawia `npm run sync-images -- --wyroznij`) sterują stroną główną: `wyroznione` — sekcja "Wybrane prace", `paraSuwaka` — jedna para do suwaka na pierwszym ekranie. Brak oznaczeń nie przerywa builda — `wybierzBohatera()` i `wybierzWyroznione()` w `src/lib/stronaGlowna.ts` dobierają zastępcze zdjęcia i logują ostrzeżenie (`elementy-strony.md`, „index.astro”). Pole `najlepsze` (też z `--wyroznij`, dowolna liczba) oznacza zdjęcia na górę strony Galeria: kolejność `/galeria/` jest losowana przy każdym buildzie (wdrożeniu), a na górze stoi `PORCJA_GALERII` (8) losowych zdjęć z najlepszych (`ulozGalerie()` w `src/lib/kolejnoscGalerii.ts`, wywołanie w `src/pages/galeria.astro`). Najlepszych najwyżej 8 — stoją wszystkie, dalej reszta; więcej niż 8 — pozostałe mieszają się z resztą; bez oznaczeń cała galeria jest po prostu mieszana (nie przerywa to builda). Strona główna dalej idzie po kolejności z `galeria.json`. „Wybrane prace” mieszczą `LIMIT_WYROZNIONYCH` (6) zdjęć, nie licząc tego z pierwszego ekranu — przy większej liczbie `--wyroznij` ostrzega na końcu (`ostrzezenieOLimicieWyroznionych()`). Skrypt ma własne kopie `LIMIT_WYROZNIONYCH`, `PORCJA_GALERII` i kolejności wyboru zdjęcia na pierwszy ekran, bo nie importuje plików z `src/lib/`; zgodności pilnują `sync-images.test.ts` i `stronaGlowna.test.ts`.
