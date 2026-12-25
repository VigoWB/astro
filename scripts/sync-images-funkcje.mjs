/**
 * sync-images-funkcje.mjs
 *
 * Funkcje skryptu sync-images. Czyste: nazwy par przed/po i porównywanie nazw plików bez względu na zapis
 * polskich liter (NFC/NFD), wybór plików z images/, odpowiedź na pytanie o brak „przed”, klucze R2 i podpowiedzi
 * do błędów R2, opcje wiersza poleceń, numery w --wyroznij, wymiary i dane z aparatu do bazy (z wyniku sharp
 * i exifr, z ostrzeżeniem przy nieczytelnym EXIF-ie), czyszczenie plików do R2 (biała lista metadanych w zapisie
 * z normy, kontrola profilu ICC, porównanie pikseli), rozmiar zdjęcia pod znak wodny, sprawdzanie plików dla
 * sprawdz-czyszczenie.mjs i zamiana galeria.json ↔ baza SQLite ze sprawdzaniem pól (też zapis po --podmien).
 * Do tego przebieg trybów --usun i --podmien (usunZdjecie(), podmienPlik()).
 * Importują go scripts/sync-images.mjs, scripts/sprawdz-czyszczenie.mjs i testy Vitesta
 * (tests/jednostkowe/sync-images.test.ts, tests/integracyjne/sync-images.test.ts,
 * tests/integracyjne/sync-images-tryby.test.ts, tests/integracyjne/galeria.test.ts).
 *
 * UWAGA: ten plik nie może nic robić przy imporcie — żadnych pytań w terminalu, kończenia
 * procesu, czytania ani zapisu plików, console.* ani odczytu process.env na poziomie modułu.
 * Inaczej testy zaczęłyby pytać w terminalu albo ruszać prawdziwe pliki. Moduł sam nie dotyka R2
 * ani plików i nie kończy procesu: usunZdjecie() i podmienPlik() dostają pytania, R2, odczyt i zapis
 * w parametrze z scripts/sync-images.mjs i oddają kod wyjścia. Klient R2, terminal z Ctrl+C, pliki
 * i znak wodny zostają w skrypcie (pilnuje tego test w tests/jednostkowe/sync-images.test.ts).
 * Bazę, sharp i exifr funkcje dostają w parametrze (bez importu node:sqlite i bibliotek).
 */

// --- Pary przed/po i klucze R2 ---

// Wersja ze znakiem wodnym leży pod tym samym kluczem, tylko w folderze "znak/"
// zamiast "zdjecia/". Miniatury (Karta.astro) biorą oryginał z "zdjecia/",
// lightbox i duże porównanie "przed/po" na stronie głównej (src/lib/galeria.ts)
// wersję z "znak/" — tam musi być ta sama funkcja.
// Klucz spoza "zdjecia/" zostałby bez zmian i wersja ze znakiem nadpisałaby czysty
// oryginał — dlatego taki klucz przerywa pracę.
/**
 * Klucz wersji ze znakiem wodnym dla klucza oryginału w R2.
 * @param {string} kluczR2 klucz oryginału, np. "zdjecia/DSC_1.jpg"
 * @returns {string} klucz wersji ze znakiem, np. "znak/DSC_1.jpg"
 */
export function kluczZnak(kluczR2) {
  if (!kluczR2.startsWith('zdjecia/')) {
    throw new Error(
      `nieoczekiwany klucz R2 "${kluczR2}" (powinien zaczynać się od "zdjecia/") — przerywam, żeby wersja ze znakiem nie nadpisała oryginału.`
    );
  }
  return kluczR2.replace(/^zdjecia\//, 'znak/');
}

// Lista kluczy, które `--usun` kasuje z R2: oryginał i zaraz po nim jego kopia ze znakiem wodnym,
// najpierw dla "po", potem dla "przed" (jeśli jest). Bucket jest publiczny, a klucze są jawne —
// gdyby kopii "znak/…" zabrakło na tej liście, po usuniętej pracy zostałyby w nim zdjęcia.
// Klucz spoza "zdjecia/" przerywa pracę w kluczZnak(), zanim cokolwiek zostanie skasowane.
/**
 * Klucze plików w R2 do skasowania dla jednego zdjęcia z bazy.
 * @param {{ r2_klucz: string, r2_klucz_przed: string | null }} wiersz wiersz z tabeli zdjecia
 * @returns {string[]} oryginał "po", jego kopia ze znakiem, potem to samo dla "przed" (jeśli jest)
 */
export function kluczeDoUsuniecia(wiersz) {
  return [wiersz.r2_klucz, wiersz.r2_klucz_przed].filter(Boolean).flatMap((klucz) => [klucz, kluczZnak(klucz)]);
}

/**
 * Uwagi do wypisania przed potwierdzeniem `--usun`: czy zdjęcie jest wyróżnione na stronie głównej
 * ("Wybrane prace"), jest parą do suwaka przed/po albo jest wśród najlepszych (góra strony Galeria).
 * Bez oznaczeń — pusta lista. Gdy jest choć jedna uwaga, na końcu dochodzi rada, co zrobić po usunięciu.
 * @param {{ wyroznione: unknown, para_suwaka: unknown, najlepsze?: unknown }} wiersz wiersz z tabeli zdjecia (0/1);
 *   wiersz z bazy (SELECT *) zawsze ma "najlepsze", pole jest opcjonalne tylko dla wygody wywołań
 * @returns {string[]} linie do wypisania, każda osobno
 */
export function uwagiPrzedUsunieciem(wiersz) {
  const uwagi = [];
  if (Boolean(wiersz.wyroznione)) {
    uwagi.push('   ⚠️  To zdjęcie jest w "Wybranych pracach" na stronie głównej — zniknie stamtąd.');
  }
  if (Boolean(wiersz.para_suwaka)) {
    uwagi.push('   ⚠️  To zdjęcie jest parą do suwaka na stronie głównej — w jego miejscu pojawi się zdjęcie zastępcze.');
  }
  if (Boolean(wiersz.najlepsze)) {
    uwagi.push('   ⚠️  To zdjęcie jest wśród najlepszych (góra strony Galeria) — zniknie stamtąd.');
  }
  if (uwagi.length > 0) {
    uwagi.push('   Po usunięciu wybierz inne: npm run sync-images -- --wyroznij (przed wysłaniem PR-a, żeby poszło razem).');
  }
  return uwagi;
}

// Możliwe nazwy pliku "przed" dla pliku "po". Działają dwa sposoby nazywania:
// - obecny (od listopada 2026): "PRZED_" w miejscu "EDYCJA_", np.
//   październik_26_EDYCJA_DSC7102.jpg → październik_26_PRZED_DSC7102.jpg;
// - dawny: "przed_" tuż przed numerem "DSC", np. DSC_1234.jpg → przed_DSC_1234.jpg,
//   DSC_4968-Edytuj.jpg → przed_DSC_4968-Edytuj.jpg,
//   wrzesień_26_EDYCJA_DSC7062.jpg → wrzesień_26_EDYCJA_przed_DSC7062.jpg
//   (nazwa bez numeru "DSC" dostaje "przed_" na początku).
// Dawny sposób zostaje dla zdjęć już wgranych — --podmien znajdzie ich "przed" pod starą nazwą.
/**
 * Możliwe nazwy pliku "przed" dla pliku "po", w kolejności pierwszeństwa.
 * @param {string} nazwaPliku nazwa pliku "po"
 * @returns {string[]} nazwy pliku "przed"
 */
export function nazwyWersjiPrzed(nazwaPliku) {
  const nazwy = [];
  if (/EDYCJA_/i.test(nazwaPliku)) nazwy.push(nazwaPliku.replace(/EDYCJA_/i, 'PRZED_'));
  const zPrzed = nazwaPliku.replace(/(DSC_?\d)/i, 'przed_$1');
  nazwy.push(zPrzed === nazwaPliku ? `przed_${nazwaPliku}` : zPrzed);
  return nazwy;
}

// Polskie litery da się zapisać na dwa sposoby: "ń" jako jeden znak (NFC, tak zapisuje Windows) albo "n" ze znakiem
// łączonym U+0301 (NFD, tak zapisuje Mac). Dla człowieka to ta sama nazwa, dla porównania znak w znak — dwie różne.
// Bez normalizacji plik skopiowany z Maca nie znalazłby pary „przed” ani wiersza w bazie, a zdjęcie poszłoby do R2
// drugi raz pod nowym kluczem. Nazwy zapisywane w bazie i klucze R2 zostają w postaci z dysku — normalizujemy
// tylko przy porównywaniu.
// Wielkość liter też nie ma znaczenia przy szukaniu pliku „przed”, pliku w folderze (plikWFolderze), nowych
// zdjęć (nowePliki) i wiersza w bazie (wierszPoNazwie, dla --podmien i --usun): Windows i domyślnie Mac jej
// w nazwach plików nie rozróżniają, więc ten sam plik wyeksportowany ponownie jako .JPG zamiast .jpg to dla
// nich nadal ten sam plik. Bez tego --podmien DSC_1.JPG przy DSC_1.jpg w bazie mówiłoby „nie ma w bazie”, a
// zwykłe sync-images „brak nowych zdjęć” — błędne koło. Wyjątek: takaSamaNazwa zostaje co do litery
// (potwierdzenie w --usun). Klucze R2 i nazwy w bazie się przez to nie zmieniają — biorą się z bazy, a nie
// z dysku. Tu NFC i małe litery.
const dlaPorownania = (nazwa) => nazwa.normalize('NFC').toLowerCase();

/**
 * Plik "przed" dla pliku "po" spośród podanych nazw plików (np. zawartości images/).
 * Wielkość liter i zapis polskich liter (NFC/NFD) bez znaczenia, zwraca nazwę w pisowni z listy. Gdy żadnej
 * nie ma — pierwszą nazwę z nazwyWersjiPrzed() (do komunikatu „nie ma pliku …”).
 * @param {string} nazwaPliku nazwa pliku "po"
 * @param {string[]} pliki nazwy plików, wśród których szukamy
 * @returns {string} nazwa pliku "przed"
 */
export function wybierzPlikPrzed(nazwaPliku, pliki) {
  const kandydaci = nazwyWersjiPrzed(nazwaPliku);
  for (const kandydat of kandydaci) {
    const plik = pliki.find((f) => dlaPorownania(f) === dlaPorownania(kandydat));
    if (plik) return plik;
  }
  return kandydaci[0];
}

/**
 * Czy to ta sama nazwa pliku, jeśli pominąć różnicę w zapisie polskich liter (NFC/NFD). Poza tym znak w znak:
 * wielkość liter ma znaczenie, tak jak w bazie i w kluczach R2.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function takaSamaNazwa(a, b) {
  return a.normalize('NFC') === b.normalize('NFC');
}

/**
 * Kandydaci, których nie ma jeszcze wśród wgranych zdjęć (zapis polskich liter i wielkość liter bez znaczenia:
 * DSC_1.JPG z dysku to to samo zdjęcie co DSC_1.jpg w bazie, więc nie wgrywamy go drugi raz jako nowego).
 * @param {string[]} kandydaci nazwy plików z images/ (zwykle wynik wybierzZdjecia().kandydaci)
 * @param {Set<string> | string[]} wgrane nazwy zdjęć z bazy
 * @returns {string[]} w kolejności kandydatów, w pisowni z dysku
 */
export function nowePliki(kandydaci, wgrane) {
  const znane = new Set([...wgrane].map(dlaPorownania));
  return kandydaci.filter((nazwa) => !znane.has(dlaPorownania(nazwa)));
}

/**
 * Wiersz z bazy o tej nazwie pliku (zapis polskich liter i wielkość liter bez znaczenia — tak samo jak w
 * plikWFolderze). Najpierw szukamy nazwy dokładnej (poza NFC/NFD), bo w bazie mogą być dwa wiersze różniące się
 * tylko wielkością liter (dodane, zanim wielkość liter przestała się liczyć); dopiero gdy takiego nie ma —
 * pierwszego równego bez względu na wielkość liter.
 * @template {{ nazwa_pliku: string }} W
 * @param {W[]} wiersze wiersze z tabeli zdjecia
 * @param {string} nazwa szukana nazwa pliku
 * @returns {W | null} null, gdy nie ma takiego zdjęcia
 */
export function wierszPoNazwie(wiersze, nazwa) {
  const wzor = dlaPorownania(nazwa);
  return (
    wiersze.find((wiersz) => takaSamaNazwa(wiersz.nazwa_pliku, nazwa)) ??
    wiersze.find((wiersz) => dlaPorownania(wiersz.nazwa_pliku) === wzor) ??
    null
  );
}

/**
 * Nazwa pliku w folderze (np. images/) odpowiadająca podanej nazwie (zapis polskich liter i wielkość liter bez
 * znaczenia — Windows i domyślnie Mac jej nie rozróżniają). Najpierw szukamy nazwy dokładnej (poza NFC/NFD),
 * bo na Linuksie w jednym folderze mogą leżeć DSC_1.jpg i DSC_1.JPG; dopiero gdy takiej nie ma — pierwszej
 * równej bez względu na wielkość liter.
 * @param {string} nazwa szukana nazwa pliku, np. z bazy
 * @param {string[]} pliki nazwy plików z folderu
 * @returns {string | null} nazwa w pisowni z dysku (po niej otwieramy plik) albo null, gdy pliku nie ma
 */
export function plikWFolderze(nazwa, pliki) {
  const wzor = dlaPorownania(nazwa);
  return pliki.find((plik) => takaSamaNazwa(plik, nazwa)) ?? pliki.find((plik) => dlaPorownania(plik) === wzor) ?? null;
}

// Czy to plik "przed". Liczy się miejsce "przed_": na początku nazwy, tuż przed numerem DSC, za "EDYCJA_" albo
// gdziekolwiek w nazwie bez "EDYCJA_" — takie nazwy tworzy nazwyWersjiPrzed(). W innym miejscu przed "EDYCJA_"
// to opis zdjęcia "po", np. sesja_przed_slubem_EDYCJA_DSC1.jpg.
const czyPlikPrzed = (nazwa) =>
  /^przed_|przed_DSC_?\d/i.test(nazwa) || /przed_/i.test(nazwa.replace(/^.*EDYCJA_/i, ''));

// Do R2 wysyłamy tylko JPG: tylko ten format umiemy wyczyścić bez ponownej kompresji
// (wyczyscExifDoR2 niżej). Jedna reguła dla wyboru plików, czyszczenia i --podmien.
/**
 * Czy nazwa pliku (albo klucz R2) to JPG — rozszerzenie .jpg albo .jpeg, wielkość liter bez znaczenia.
 * @param {string} nazwaPliku
 * @returns {boolean}
 */
export function czyJpg(nazwaPliku) {
  return /\.jpe?g$/i.test(nazwaPliku);
}

// Formaty, których do R2 nie wysyłamy (tylko JPG umiemy wyczyścić bez ponownej kompresji),
// a które zwykle są zdjęciami: skrypt wypisze je z podpowiedzią, zamiast pominąć po cichu.
const FORMATY_INNE_NIZ_JPG = /\.(png|heic|heif|tiff?|webp)$/i;

/**
 * Zdjęcia z listy plików w images/: kandydaci do dodania jako "po", JPG bez oznaczenia w nazwie
 * i pliki w innych formatach niż JPG.
 * @param {string[]} pliki wszystkie nazwy plików z images/
 * @returns {{ zdjecia: string[], kandydaci: string[], bezOznaczenia: string[], pominiete: string[] }}
 *   zdjecia — JPG bez plików ukrytych; kandydaci — JPG poza plikami "przed", z "EDYCJA_" albo numerem DSC
 *   w nazwie, posortowani; bezOznaczenia — JPG poza plikami "przed", który nie ma ani "EDYCJA_", ani numeru
 *   DSC (zwykle literówka w nazwie), posortowane; pominiete — PNG, HEIC, HEIF, TIFF i WebP, posortowane
 */
export function wybierzZdjecia(pliki) {
  // Pliki ukryte (np. "._DSC_1234.jpg", które macOS zostawia na pendrive'ach) to nie zdjęcia.
  const widoczne = pliki.filter((f) => !f.startsWith('.'));
  const zdjecia = widoczne.filter((f) => czyJpg(f));
  const bezPrzed = zdjecia.filter((f) => !czyPlikPrzed(f));
  // "EDYCJA_" (obecny sposób, także zdjęcia z telefonu: IMG_1234, i z Fuji: DSCF1234) albo numer DSC
  // (dawny sposób: DSC_1234.jpg).
  const maOznaczenie = (f) => /EDYCJA_/i.test(f) || /DSC_?\d/i.test(f);
  const kandydaci = bezPrzed.filter(maOznaczenie).sort();
  // JPG, którego skrypt nie weźmie, też nie znika po cichu — skrypt wypisze tę listę z podpowiedzią.
  const bezOznaczenia = bezPrzed.filter((f) => !maOznaczenie(f)).sort();
  const pominiete = widoczne.filter((f) => FORMATY_INNE_NIZ_JPG.test(f)).sort();
  return { zdjecia, kandydaci, bezOznaczenia, pominiete };
}

// Zdjęcie bez pliku "przed" to najczęściej literówka w nazwie jednego z plików, a nie zamiar.
// Dlatego skrypt pyta, zamiast dodać je po cichu — i tylko wyraźne "tak" dodaje: sam Enter
// (odruch) albo literówka w odpowiedzi to "nie", które niczego nie wgrywa ani nie zapisuje.
/**
 * Czy odpowiedź na pytanie „Dodać bez „przed”?" to zgoda: tylko "tak" (spacje na brzegach i
 * wielkość liter bez znaczenia).
 * @param {string} odpowiedz wpisana odpowiedź
 * @returns {boolean}
 */
export function czyDodacBezPrzed(odpowiedz) {
  return typeof odpowiedz === 'string' && odpowiedz.trim().toLowerCase() === 'tak';
}

// --- Błędy R2 ---

/**
 * Dopisek do komunikatu o błędzie R2 (wgrywanie, usuwanie) zależny od statusu odpowiedzi: złe klucze,
 * zła nazwa bucketu, chwilowa awaria po stronie Cloudflare albo nieznana przyczyna. Zaczyna się od
 * " — " i kończy kropką.
 * @param {number} status kod HTTP odpowiedzi R2
 * @returns {string}
 */
export function podpowiedzDoBleduR2(status) {
  if (status === 401 || status === 403) return ' — sprawdź klucze R2_* w .env.';
  if (status === 404) return ' — sprawdź nazwę bucketu (R2_BUCKET_NAME) w .env.';
  if (status === 429 || (status >= 500 && status <= 599)) {
    return ' — chwilowy kłopot po stronie Cloudflare R2. Odczekaj kilka minut i uruchom to samo polecenie jeszcze raz (to, co już zapisane, zostaje).';
  }
  return ' — wklej ten komunikat do czatu z Claude.';
}

// --- Komunikaty po --usun i --podmien ---

// Pliki w R2 zmieniają się od razu, a galeria.json na main dopiero po scaleniu PR-a ze zdjęciami.
// W tym czasie prawdziwy build z main (CI innych PR-ów, cron, ponowne wdrożenie) po --usun pada
// na brakującym pliku, a po --podmien bierze nową treść ze starymi wymiarami i danymi z aparatu.
/**
 * Ostrzeżenie na końcu `--usun` i `--podmien`, gdy galeria.json naprawdę się zmienił: ten PR trzeba
 * scalić od razu. Dla pozostałych trybów (zwykłe dodawanie, `--uzupelnij`, `--wyroznij`) albo gdy
 * plik bez zmian — pusta lista.
 * @param {string | null} opcja opcja uruchomienia (np. "--usun") albo null przy zwykłym dodawaniu
 * @param {boolean} zmienionoJson czy galeria.json zmienił się w tym uruchomieniu
 * @returns {string[]} linie do wypisania, każda osobno
 */
export function ostrzezenieOScaleniu(opcja, zmienionoJson) {
  if (!zmienionoJson || (opcja !== '--usun' && opcja !== '--podmien')) return [];
  return [
    '⚠️  Zdjęcia w R2 już się zmieniły, a strona na main dalej korzysta ze starego galeria.json.',
    '   Wyślij ten plik jako PR od razu i scal go, zanim scalisz cokolwiek innego (także PR-y Dependabota).',
    opcja === '--usun'
      ? '   Do tego czasu build strony i CI innych PR-ów padną — usuniętego zdjęcia nie ma już w R2.'
      : '   Do tego czasu nowe wdrożenie może pokazać podmienione zdjęcie ze starymi wymiarami i danymi z aparatu.',
  ];
}

// Rada „uruchom jeszcze raz” ma sens tylko wtedy, gdy przyczyna jest po stronie R2, internetu albo zapisu
// pliku (BladGlobalny w sync-images.mjs) — PUT do R2 można powtórzyć. Błąd pliku (czyszczenie, piksele,
// EXIF, wymiary) wystąpi przy ponownym uruchomieniu znowu, więc trzeba najpierw usunąć jego przyczynę.
/**
 * Rada po przerwanej `--podmien` (baza i galeria.json bez zmian).
 * @param {string} plik nazwa zdjęcia podana po `--podmien`
 * @param {boolean} bladGlobalny czy błąd dotyczy R2, internetu albo zapisu pliku (powtórzenie może pomóc)
 * @returns {string} jedna linia (błąd globalny) albo dwie połączone "\n" (błąd pliku)
 */
export function radaPoPrzerwanejPodmianie(plik, bladGlobalny) {
  if (bladGlobalny) {
    return (
      '   Podmiana nie skończyła się — baza i galeria.json są bez zmian. ' +
      `Uruchom to samo polecenie jeszcze raz: npm run sync-images -- --podmien ${plik}`
    );
  }
  return (
    '   Podmiana nie skończyła się — baza i galeria.json są bez zmian. Samo ponowne uruchomienie da ten sam błąd:\n' +
    `   najpierw zrób to, co radzi komunikat wyżej, potem uruchom: npm run sync-images -- --podmien ${plik}`
  );
}

// Pliki "przed", których skrypt nie sparuje z żadnym "po" — np. "po" ma dopisek "-Edytuj",
// a "przed" nie. Bez tego ostrzeżenia zdjęcie trafiłoby na stronę po cichu bez wersji "przed".
/**
 * Pliki "przed", których nie da się sparować z żadnym "po", z podpowiedzią nazwy "po".
 * @param {string[]} zdjecia nazwy zdjęć z images/
 * @param {string[]} nazwyPo nazwy plików "po" (kandydaci i zdjęcia już w bazie)
 * @returns {{ plik: string, pasujacePo: string }[]} w kolejności z listy zdjecia
 */
export function plikiPrzedBezPary(zdjecia, nazwyPo) {
  const oczekiwane = new Set(nazwyPo.flatMap((n) => nazwyWersjiPrzed(n)).map(dlaPorownania));
  const wynik = [];
  for (const plik of zdjecia) {
    if (czyPlikPrzed(plik) && !oczekiwane.has(dlaPorownania(plik))) {
      // Podpowiedź: dawny sposób ("przed_" na początku albo "EDYCJA_" w nazwie) — "po" to nazwa bez tego "przed_"; obecny —
      // "EDYCJA_" w miejscu "PRZED_". Poza początkiem nazwy liczy się ostatnie "przed_": wcześniejsze to opis.
      const pasujacePo = /^przed_/i.test(plik)
        ? plik.replace(/^przed_/i, '')
        : plik.replace(/przed_(?!.*przed_)/i, /EDYCJA_/i.test(plik) ? '' : 'EDYCJA_');
      wynik.push({ plik, pasujacePo });
    }
  }
  return wynik;
}

// --- Opcje z wiersza poleceń ---

// Dozwolone opcje (true = po opcji musi być nazwa pliku). Literówka albo opcja "połknięta"
// przez npm (brak "--" przed opcjami) kończy się błędem — inaczej skrypt po cichu
// uruchomiłby zwykłe dodawanie zdjęć, które wgrywa pliki do R2.
const OPCJE = { '--uzupelnij': false, '--wyroznij': false, '--usun': true, '--podmien': true };
const PODPOWIEDZ_OPCJI =
  '   Dostępne opcje: --uzupelnij, --wyroznij, --usun <plik>, --podmien <plik> — zawsze po "--", np.:\n' +
  '   npm run sync-images -- --usun DSC_1111.jpg';

// "--usuń" działa jak "--usun" — polskie litery w nazwie opcji nie są błędem.
/**
 * Tekst bez polskich liter (i innych znaków diakrytycznych).
 * @param {string} tekst
 * @returns {string}
 */
export function bezPolskichLiter(tekst) {
  return tekst.normalize('NFD').replace(/\p{M}/gu, '').replace(/ł/g, 'l').replace(/Ł/g, 'L');
}

/**
 * Odczytuje opcję skryptu z argumentów wiersza poleceń. Rzuca błąd przy nieznanej opcji,
 * braku nazwy pliku, kilku opcjach naraz albo opcji przejętej przez npm.
 * @param {string[]} argumenty argumenty po nazwie skryptu (process.argv.slice(2))
 * @param {Record<string, string | undefined>} [env] zmienne środowiskowe (domyślnie process.env)
 * @returns {{ opcja: string | null, plik: string | null }}
 */
export function odczytajOpcje(argumenty, env = process.env) {
  // npm bez "--" zabiera opcję dla siebie: do skryptu dociera wtedy tylko nazwa pliku
  // (albo nic), a po opcji zostaje ślad w zmiennej środowiskowej npm_config_<opcja>.
  const polkniete = Object.keys(env)
    .filter((nazwa) => /^npm_config_/i.test(nazwa))
    .map((nazwa) => `--${bezPolskichLiter(nazwa.slice('npm_config_'.length).toLowerCase())}`)
    .filter((opcja) => Object.hasOwn(OPCJE, opcja));
  if (polkniete.length > 0) {
    throw new Error(`Opcję ${polkniete[0]} przejął npm, bo zabrakło "--" przed opcjami.\n${PODPOWIEDZ_OPCJI}`);
  }

  const wybrane = [];
  for (let i = 0; i < argumenty.length; i++) {
    const opcja = bezPolskichLiter(argumenty[i].toLowerCase());
    if (!Object.hasOwn(OPCJE, opcja)) {
      throw new Error(`Nieznana opcja albo argument: "${argumenty[i]}".\n${PODPOWIEDZ_OPCJI}`);
    }
    let plik = null;
    if (OPCJE[opcja]) {
      plik = argumenty[i + 1];
      if (!plik || plik.startsWith('--')) {
        throw new Error(`Podaj nazwę pliku, np.: npm run sync-images -- ${opcja} DSC_1111.jpg`);
      }
      i++;
    }
    wybrane.push({ opcja, plik });
  }

  if (wybrane.length > 1) {
    throw new Error(`Podaj jedną opcję naraz (podano: ${wybrane.map((w) => w.opcja).join(', ')}).`);
  }
  return wybrane[0] ?? { opcja: null, plik: null };
}

// --- Wyróżnienia (--wyroznij) ---

// Zamienia np. "1, 3 5" na [1, 3, 5]. Jeśli choć jeden fragment nie jest numerem z listy
// (literówka "1;3", zakres "1-3", słowo), zwraca null — wtedy NIC nie zmieniamy, zamiast
// zastosować resztę albo pustą listę (pusta lista skasowałaby wszystkie wyróżnienia).
/**
 * Numery z listy wpisane przez użytkownika, bez powtórzeń. Przy błędnym fragmencie
 * wypisuje ostrzeżenie i zwraca null.
 * @param {string} tekst wpisane numery, np. "1, 3 5"
 * @param {number} maks największy dozwolony numer
 * @returns {number[] | null}
 */
export function rozbijNaNumery(tekst, maks) {
  const fragmenty = tekst.split(/[\s,]+/).filter(Boolean);
  const bledne = fragmenty.filter((f) => !/^\d+$/.test(f) || Number(f) < 1 || Number(f) > maks);

  if (fragmenty.length === 0 || bledne.length > 0) {
    console.warn(
      `   ⚠️  Nieprawidłowe numery: ${bledne.join(', ') || tekst} — wpisz liczby od 1 do ${maks}, oddzielone przecinkiem lub spacją.`
    );
    return null;
  }
  return [...new Set(fragmenty.map(Number))];
}

// Nowa lista zastępuje obecną, więc zdjęcie, którego numeru nie wpisano, traci znacznik
// ("wyroznione" albo "najlepsze" — obie listy w --wyroznij działają tak samo).
/**
 * Zdjęcia, które stracą podany znacznik po wpisaniu nowej listy numerów.
 * @template {{ id: number, wyroznione?: unknown, najlepsze?: unknown }} T
 * @param {T[]} wszystkie zdjęcia w kolejności z listy (numer = pozycja + 1)
 * @param {number[]} numery wybrane numery (od 1)
 * @param {'wyroznione' | 'najlepsze'} pole znacznik, którego lista dotyczy
 * @returns {(T & { numer: number })[]} zdjęcia z tym znacznikiem spoza wybranych, z numerem na liście
 */
export function zdjeciaTracaceZnacznik(wszystkie, numery, pole) {
  const noweId = new Set(numery.map((n) => wszystkie[n - 1].id));
  return wszystkie
    .map((w, i) => ({ ...w, numer: i + 1 }))
    .filter((w) => w[pole] && !noweId.has(w.id));
}

/**
 * Zdjęcia, które stracą wyróżnienie po wpisaniu nowej listy numerów (znacznik "wyroznione").
 * @template {{ id: number, wyroznione: unknown }} T
 * @param {T[]} wszystkie zdjęcia w kolejności z listy (numer = pozycja + 1)
 * @param {number[]} numery wybrane numery (od 1)
 * @returns {(T & { numer: number })[]} wyróżnione zdjęcia spoza wybranych, z numerem na liście
 */
export function zdjeciaTracaceWyroznienie(wszystkie, numery) {
  return zdjeciaTracaceZnacznik(wszystkie, numery, 'wyroznione');
}

// Liczby ze strony, które skrypt podaje w pytaniach --wyroznij. Stoją tu drugi raz, bo skrypt nie importuje plików z src/lib/.
// Zgodności z LIMIT_WYROZNIONYCH (src/lib/stronaGlowna.ts) i PORCJA_GALERII (src/lib/kolejnoscGalerii.ts) pilnuje test.
export const LIMIT_WYROZNIONYCH = 6;
export const PORCJA_GALERII = 8;

// Zdjęcie z pierwszego ekranu nie wraca w "Wybranych pracach", więc nie liczy się do limitu. To para do suwaka,
// a bez niej zdjęcie zastępcze — zwykle jedno z wyróżnionych. Kolejność wyboru jak w wybierzBohatera()
// (src/lib/stronaGlowna.ts), zgodności pilnuje test.
/**
 * Ostrzeżenie, gdy wyróżnionych zdjęć jest więcej, niż pokazuje sekcja "Wybrane prace".
 * @param {{ nazwa_pliku_przed: string | null, wyroznione: unknown, para_suwaka: unknown }[]} wiersze zdjęcia z bazy,
 *   w kolejności z galeria.json
 * @returns {string[]} linie do wypisania; pusta lista, gdy wszystkie się mieszczą
 */
export function ostrzezenieOLimicieWyroznionych(wiersze) {
  const naPierwszymEkranie =
    wiersze.find((w) => w.para_suwaka) ??
    wiersze.find((w) => w.wyroznione && w.nazwa_pliku_przed) ??
    wiersze.find((w) => w.nazwa_pliku_przed) ??
    wiersze.find((w) => w.wyroznione);
  const ile = wiersze.filter((w) => w.wyroznione && w !== naPierwszymEkranie).length;
  if (ile <= LIMIT_WYROZNIONYCH) return [];
  return [
    `   ⚠️  Wyróżnionych zdjęć jest ${ile} (bez zdjęcia z pierwszego ekranu), a w "Wybranych pracach" mieści się ${LIMIT_WYROZNIONYCH}.`,
    `   Strona pokaże z nich pierwsze ${LIMIT_WYROZNIONYCH} w kolejności z listy wyżej, reszty nie. Żeby wybrać inne, uruchom --wyroznij jeszcze raz i wpisz mniej numerów.`,
  ];
}

// --- Dane z aparatu (EXIF) ---

// Do bazy i galeria.json może trafić tylko zwykła liczba albo tekst. Część aparatów
// zapisuje w jednym polu kilka wartości (np. ISO jako [100, 0]) — wtedy bierzemy pierwszą.
// Inaczej do galeria.json trafiłby obiekt, strona pokazałaby "ISO [object Object]",
// a następne uruchomienie skryptu przerwałoby się przy odtwarzaniu bazy.
/**
 * Pierwsza dodatnia, skończona liczba (także z listy) albo null.
 * @param {unknown} wartosc
 * @returns {number | null}
 */
export function liczbaLubNull(wartosc) {
  const pierwsza = Array.isArray(wartosc) || ArrayBuffer.isView(wartosc) ? wartosc[0] : wartosc;
  return typeof pierwsza === 'number' && Number.isFinite(pierwsza) && pierwsza > 0 ? pierwsza : null;
}

// Tekst za znakiem NUL odpada: exifr oddaje pole EXIF razem z nim (np. Make "NIKON\u0000…"), a z bazy
// trafiłby do publicznego galeria.json. Z tego, co zostanie, znaki sterujące (Unicode Cc, np. tabulator,
// koniec wiersza, dzwonek) zamieniamy na spację, żeby „Canon<tabulator>EOS” nie sklejało się w „CanonEOS”,
// a znaki niewidoczne (Cf, np. spacja zerowej szerokości, BOM) usuwamy — w galeria.json byłyby niewidoczne dla
// człowieka. Kolejność ma znaczenie: najpierw obcięcie na NUL (to też znak Cc — zamieniony na spację
// przed obcięciem dokleiłby tekst za nim). Dwie spacje obok siebie zostają, HTML pokazuje je jako jedną.
// Polskie litery i zwykłe spacje zostają.
/**
 * Tekst do pierwszego znaku NUL; znaki sterujące (Unicode Cc) zamienione na spację, niewidoczne (Cf) usunięte;
 * przycięty. Pusty tekst i wartość, która nie jest tekstem, dają null.
 * @param {unknown} wartosc
 * @returns {string | null}
 */
export function tekstLubNull(wartosc) {
  if (typeof wartosc !== 'string') return null;
  return wartosc.split('\u0000')[0].replace(/\p{Cc}/gu, ' ').replace(/\p{Cf}/gu, '').trim() || null;
}

// --- Wymiary i dane z aparatu do bazy ---

// Wymiary czytamy z samego pliku (sharp), a nie z EXIF: po eksporcie z Lightroom/Photoshopa
// EXIF bywa pusty albo nieaktualny po kadrowaniu. Sam odczyt (sharp(…).metadata()) robi
// scripts/sync-images.mjs, tu jest tylko to, co dzieje się z jego wynikiem.
/**
 * Szerokość i wysokość zdjęcia z metadanych sharp, tak jak widzi je przeglądarka (z uwzględnieniem
 * obrotu — komentarz przy warunku w kodzie). Rzuca błąd, gdy w metadanych brakuje szerokości albo wysokości.
 * @param {{ width?: number, height?: number, orientation?: number }} meta wynik sharp(…).metadata()
 * @returns {{ szerokosc: number, wysokosc: number }}
 */
export function wymiaryZMetadanych(meta) {
  let { width, height } = meta;

  if (!width || !height) {
    throw new Error('nie udało się odczytać wymiarów pliku');
  }

  // Orientacja EXIF 5–8 oznacza zdjęcie obrócone o 90° — po wyświetleniu
  // w przeglądarce szerokość i wysokość zamieniają się miejscami.
  if (meta.orientation && meta.orientation >= 5) {
    [width, height] = [height, width];
  }

  return { szerokosc: width, wysokosc: height };
}

// Pola, które skrypt prosi exifr o odczyt z pliku (opcja `pick`) — dokładnie te, które potem czyta exifDoBazy().
/**
 * Nazwy pól EXIF z exifr, zapisywane w bazie (kolejność jak w exifDoBazy()).
 * @type {string[]}
 */
export const POLA_EXIF_DO_BAZY = ['ISO', 'FNumber', 'FocalLength', 'ExposureTime', 'CreateDate', 'Make', 'Model', 'LensModel'];

// exifr przy polu w nietypowym zapisie (np. tekst typu 129 z EXIF-u 3.0) nie rzuca błędu, tylko zwraca
// { errors: [...] } i gubi to pole oraz pola za nim (przy Make — cały IFD0). Bez tego ostrzeżenia galeria.json
// dostałby po cichu pusty EXIF. Plik dalej idzie do R2: czyszczenie kopii radzi sobie z typem 129.
/**
 * Ostrzeżenie dla zdjęcia, którego EXIF exifr odczytał tylko częściowo (wynik z listą `errors`).
 * @param {Record<string, any> | null | undefined} wynik wynik exifr.parse(); lista `errors` pojawia się tylko przy błędach odczytu
 * @param {string} sciezka ścieżka pliku (do komunikatu)
 * @returns {string | null} tekst ostrzeżenia albo null, gdy exifr nie zgłosił błędów
 */
export function ostrzezenieOdczytuExif(wynik, sciezka) {
  const bledy = wynik?.errors;
  if (!Array.isArray(bledy) || bledy.length === 0) return null;
  // W exifr 7.1.3 element listy bywa tekstem albo Error.
  const opis = bledy.map((blad) => String(blad?.message ?? blad)).join('; ');
  return (
    `⚠️  Nie udało się odczytać części danych z aparatu (EXIF) z ${sciezka}: ${opis} — przy tym zdjęciu galeria może pokazać mniej ` +
    'danych z aparatu albo żadnych. Skrypt działa dalej; jeśli te dane są potrzebne, wklej ten komunikat do czatu z Claude.'
  );
}

/**
 * @typedef {{
 *   iso: number | null, przyslona: number | null, ogniskowa: number | null, czas_naswietlania: number | null,
 *   data_wykonania: string | null, make: string | null, model: string | null, lens_model: string | null
 * }} ExifDoBazy
 */

/**
 * Pola z odczytu exifr zamienione na pola bazy (kolumny tabeli zdjęcia). Pole, którego nie ma albo
 * które ma zły typ, daje null (liczbaLubNull, tekstLubNull). Datę wykonania zostawiamy tylko z lat
 * od 1990 do roku z `teraz` + 1, jako tekst ISO; inna albo niepoprawna daje null.
 * @param {{ ISO?: unknown, FNumber?: unknown, FocalLength?: unknown, ExposureTime?: unknown, CreateDate?: any,
 *   Make?: unknown, Model?: unknown, LensModel?: unknown }} exif wynik exifr.parse() (puste {} gdy brak EXIF-u)
 * @param {Date} [teraz] bieżący czas — parametr tylko po to, żeby test nie zależał od dzisiejszej daty
 * @returns {ExifDoBazy}
 */
export function exifDoBazy(exif, teraz = new Date()) {
  // Aparat bez ustawionego zegara zapisuje datę "0000:00:00 00:00:00", z której exifr
  // robi rok 1899 — taką (i każdą inną spoza rozsądnego zakresu) datę pomijamy.
  const data = exif.CreateDate ? new Date(exif.CreateDate) : null;
  const rok = data?.getFullYear();
  const dataWykonania = rok >= 1990 && rok <= teraz.getFullYear() + 1 ? data.toISOString() : null;

  return {
    iso: liczbaLubNull(exif.ISO),
    przyslona: liczbaLubNull(exif.FNumber),
    ogniskowa: liczbaLubNull(exif.FocalLength),
    czas_naswietlania: liczbaLubNull(exif.ExposureTime),
    data_wykonania: dataWykonania,
    make: tekstLubNull(exif.Make),
    model: tekstLubNull(exif.Model),
    lens_model: tekstLubNull(exif.LensModel),
  };
}

// EXIF bierzemy przede wszystkim z "przed" (bliżej pliku z aparatu — "po" po eksporcie
// z Photoshopa bywa bez EXIF-u), a pola, których tam brak, uzupełniamy z "po".
// Dzięki temu "przed" bez EXIF-u nie kasuje danych, które ma "po" — i odwrotnie.
/**
 * Łączy EXIF pary plików: pola z „przed”, a puste (null albo undefined) uzupełnione z „po”. Wartość 0
 * i pusty tekst nie są puste (`??=`), więc nie są uzupełniane. Brak któregoś z plików to null.
 * @param {Record<string, any> | null | undefined} exifPrzed wynik exifDoBazy() dla „przed” albo null
 * @param {Record<string, any> | null | undefined} exifPo wynik exifDoBazy() dla „po” albo null
 * @returns {Record<string, any>}
 */
export function polaczExifPary(exifPrzed, exifPo) {
  const wynik = {};
  for (const exif of [exifPrzed, exifPo]) {
    if (!exif) continue;
    for (const [pole, wartosc] of Object.entries(exif)) {
      wynik[pole] ??= wartosc;
    }
  }
  return wynik;
}

// --- Czyszczenie pliku do R2 (biała lista) ---

// Czysty oryginał trafia do publicznego bucketu R2 pod kluczem "zdjecia/…", a klucze są jawne
// (galeria.json leży w publicznym repo). Dlatego zostaje w nim tylko to, czego potrzebuje build
// i o czym zdecydował Wiktor: biała lista segmentów pliku i pól EXIF. Lista zakazów zawsze
// czegoś nie przewidzi (XMP z GPS, IPTC, miniatury, podgląd z aparatu doklejony po końcu obrazu,
// pola Windows XP*, Photographer z EXIF 3.0…). Nowe pole na liście = decyzja Wiktora + test.
// Pikseli nie kodujemy drugi raz: dane obrazu przechodzą bajt w bajt.
// Wersja ze znakiem wodnym (nalozZnak w scripts/sync-images.mjs) powstaje z czystego pliku.

// Pola EXIF, które zostają. Make, Model, daty i obiektyw — decyzja Wiktora z 1.10; ekspozycja —
// to samo, co strona i tak pokazuje w podpisie EXIF; Orientation — według niego sharp w Astro
// obraca miniatury, a inferRemoteSize zamienia szerokość z wysokością pliku "przed".
// Przy każdym polu nazwa (do uwag i komunikatów) i rodzaj zapisu z normy EXIF — poprawPoleExif niżej.
const POLA_IFD0 = new Map([
  [0x010f, { nazwa: 'Make', rodzaj: 'tekst' }],
  [0x0110, { nazwa: 'Model', rodzaj: 'tekst' }],
  [0x0112, { nazwa: 'Orientation', rodzaj: 'obrot' }],
]);
const POLA_EXIF = new Map([
  [0x829a, { nazwa: 'ExposureTime', rodzaj: 'ulamki', liczba: 1 }],
  [0x829d, { nazwa: 'FNumber', rodzaj: 'ulamki', liczba: 1 }],
  [0x8827, { nazwa: 'ISO', rodzaj: 'iso' }], // PhotographicSensitivity
  [0x9003, { nazwa: 'DateTimeOriginal', rodzaj: 'data' }],
  // DateTimeDigitized w exifr to CreateDate — z niego sync-images bierze datę do galeria.json.
  [0x9004, { nazwa: 'DateTimeDigitized', rodzaj: 'data' }],
  [0x920a, { nazwa: 'FocalLength', rodzaj: 'ulamki', liczba: 1 }],
  [0xa432, { nazwa: 'LensSpecification', rodzaj: 'ulamki', liczba: 4 }], // w exifr: LensInfo
  [0xa433, { nazwa: 'LensMake', rodzaj: 'tekst' }],
  [0xa434, { nazwa: 'LensModel', rodzaj: 'tekst' }],
]);
const WSKAZNIK_EXIF = 0x8769; // pole w IFD0 z położeniem katalogu Exif

// Rozmiar jednej wartości w bajtach dla typów pól TIFF 1–13 (BYTE, ASCII, SHORT, LONG, RATIONAL…)
// i typu 129 (UTF-8 z EXIF-u 3.0). Typ spoza tej listy to uszkodzony EXIF — plik nie idzie.
const ROZMIAR_TYPU = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4, 129: 1 };

const NAJDLUZSZY_TEKST = 128; // znaków w polu tekstowym EXIF-u
const FORMAT_DATY = /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/; // RRRR:MM:DD GG:MM:SS — data w EXIF-ie wg normy

// Pole z białej listy w zapisie z normy EXIF. Zwraca wpis do zapiszExif albo null — wtedy pole wypada,
// a powód trafia do uwag. Strona bierze EXIF z galeria.json, liczonego z oryginału, więc pole pominięte
// w kopii do R2 nic na niej nie zmienia.
// - Tekst (Make, Model, LensMake, LensModel) i daty: typ ASCII (2) albo UTF-8 z EXIF-u 3.0 (129), liczba
//   wartości dowolna. Zostaje tekst do pierwszego NUL, bez spacji na końcu, 1–128 znaków 0x20–0x7E (daty
//   tylko w formacie RRRR:MM:DD GG:MM:SS), zapisany od nowa jako ASCII: tekst + NUL. Typu 129 nie zostawiamy,
//   bo exifr go nie czyta — przy Make gubi cały IFD0.
// - ExposureTime, FNumber, FocalLength (RATIONAL, 1) i LensSpecification (RATIONAL, 4): bajt w bajt.
// - ISO: SHORT, co najmniej 1 wartość — zostaje pierwsza.
// - Orientation: tylko SHORT, 1 wartość, 1–8, bajt w bajt. Inny zapis rzuca błąd (plik nie idzie): sharp,
//   exifr i Astro czytają go różnie, a pominięcie zmieniłoby obrót zdjęcia.
function poprawPoleExif({ pole, typ, ile, wartosc }, { nazwa, rodzaj, liczba }, le, uwagi) {
  const u16 = (b) => (le ? b.readUInt16LE(0) : b.readUInt16BE(0));
  const u32 = (b) => (le ? b.readUInt32LE(0) : b.readUInt32BE(0));
  const pomin = (powod) => {
    uwagi.push(`${nazwa}: pominięty (${powod})`);
    return null;
  };
  const zlyZapis = (wgNormy) => pomin(`typ ${typ}, liczba ${ile} — wg normy ${wgNormy}`);

  if (rodzaj === 'obrot') {
    if (typ === 3 && ile === 1 && u16(wartosc) >= 1 && u16(wartosc) <= 8) return { pole, typ, ile, wartosc };
    // Do komunikatu: pierwsza wartość według typu (SHORT, LONG, BYTE), inaczej "?".
    const pierwsza = ile === 0 ? '?' : typ === 3 ? u16(wartosc) : typ === 4 ? u32(wartosc) : typ === 1 ? wartosc[0] : '?';
    throw new Error(
      `nietypowy zapis obrotu w EXIF-ie (Orientation: typ ${typ}, liczba ${ile}, wartość ${pierwsza}) — programy obróciłyby to zdjęcie różnie`
    );
  }
  if (rodzaj === 'ulamki') {
    return typ === 5 && ile === liczba ? { pole, typ, ile, wartosc } : zlyZapis(`RATIONAL, ${liczba}`);
  }
  if (rodzaj === 'iso') {
    if (typ !== 3 || ile < 1) return zlyZapis('SHORT, co najmniej 1');
    if (ile > 1) uwagi.push(`ISO: zostawiona pierwsza z ${ile} wartości`);
    return { pole, typ, ile: 1, wartosc: wartosc.subarray(0, 2) };
  }

  // Tekst i daty.
  if (typ !== 2 && typ !== 129) return zlyZapis('ASCII, dowolna');
  const nul = wartosc.indexOf(0);
  let dlugosc = nul === -1 ? wartosc.length : nul;
  while (dlugosc > 0 && wartosc[dlugosc - 1] === 0x20) dlugosc--;
  const tekst = wartosc.subarray(0, dlugosc);
  if (tekst.length === 0) return pomin('pusty');
  if (tekst.some((bajt) => bajt < 0x20 || bajt > 0x7e)) return pomin('znaki spoza ASCII');
  if (tekst.length > NAJDLUZSZY_TEKST) return pomin(`dłuższy niż ${NAJDLUZSZY_TEKST} znaków`);
  if (rodzaj === 'data' && !FORMAT_DATY.test(tekst.toString('latin1'))) return pomin('zły format daty');
  // Same zera za NUL to zwykłe dopełnienie pola — uwaga tylko wtedy, gdy za NUL coś było.
  if (nul !== -1 && wartosc.subarray(nul).some((bajt) => bajt !== 0)) uwagi.push(`${nazwa}: obcięty za znakiem NUL`);
  if (typ === 129) uwagi.push(`${nazwa}: zapisany jako ASCII (był UTF-8)`);
  return { pole, typ: 2, ile: tekst.length + 1, wartosc: Buffer.concat([tekst, Buffer.alloc(1)]) };
}

// Pola z białej listy z EXIF-u (TIFF z segmentu APP1 "Exif\0\0"). Czyta tylko IFD0 i katalog
// Exif — do GPS, Interop i 1st IFD (miniatura) w ogóle nie zagląda, więc ich uszkodzenie nie
// przeszkadza. Najpierw błędy budowy (katalog albo wartość poza danymi, nieznany typ) — wtedy plik
// nie idzie; potem poprawPoleExif: pole zostaje tylko w zapisie z normy, w kolejności bajtów
// oryginału (II albo MM), a pole w innym zapisie wypada i trafia do uwag. Decyduje pierwszy wpis
// pola, także pominięty — drugiego wpisu z tym samym numerem nie bierzemy.
function polaExifZBialejListy(tiff, uwagi) {
  if (tiff.length < 8) throw new Error('uszkodzony EXIF: za krótki');
  const kolejnosc = tiff.toString('latin1', 0, 2);
  if (kolejnosc !== 'II' && kolejnosc !== 'MM') throw new Error('uszkodzony EXIF: brak kolejności bajtów II/MM');
  const le = kolejnosc === 'II';
  const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  if (u16(2) !== 42) throw new Error('uszkodzony EXIF: brak nagłówka TIFF');

  const katalog = (offset, dozwolone, wIfd0) => {
    // 4 bajtów wskaźnika za katalogiem nie wymagamy: piexifjs nie zapisuje ich po katalogu Exif,
    // a za tym wskaźnikiem (1st IFD = miniatura) i tak nie idziemy.
    if (offset < 8 || offset + 2 > tiff.length) throw new Error('uszkodzony EXIF: katalog poza danymi');
    const liczba = u16(offset);
    if (offset + 2 + liczba * 12 > tiff.length) throw new Error('uszkodzony EXIF: katalog poza danymi');
    const wpisy = [];
    const widziane = new Set(); // pola już przeczytane, także pominięte
    let wskaznikExif = null;
    for (let k = 0; k < liczba; k++) {
      const p = offset + 2 + k * 12;
      const pole = u16(p);
      if (wIfd0 && pole === WSKAZNIK_EXIF) {
        wskaznikExif ??= u32(p + 8);
        continue;
      }
      if (!dozwolone.has(pole) || widziane.has(pole)) continue;
      widziane.add(pole);
      const typ = u16(p + 2);
      const ile = u32(p + 4);
      const rozmiar = ROZMIAR_TYPU[typ];
      if (!rozmiar) throw new Error(`uszkodzony EXIF: pole 0x${pole.toString(16)} ma nieznany typ ${typ}`);
      const dlugosc = rozmiar * ile;
      let wartosc;
      if (dlugosc <= 4) {
        wartosc = tiff.subarray(p + 8, p + 8 + dlugosc); // krótka wartość leży w samym wpisie
      } else {
        const o = u32(p + 8);
        if (o < 8 || o + dlugosc > tiff.length) throw new Error(`uszkodzony EXIF: wartość pola 0x${pole.toString(16)} poza danymi`);
        wartosc = tiff.subarray(o, o + dlugosc);
      }
      const wpis = poprawPoleExif({ pole, typ, ile, wartosc }, dozwolone.get(pole), le, uwagi);
      if (wpis) wpisy.push(wpis);
    }
    return { wpisy, wskaznikExif };
  };

  const ifd0 = katalog(u32(4), POLA_IFD0, true);
  const exif = ifd0.wskaznikExif === null ? [] : katalog(ifd0.wskaznikExif, POLA_EXIF, false).wpisy;
  return { le, ifd0: ifd0.wpisy, exif };
}

// Nowy TIFF z wybranych pól: nagłówek (8 B), zaraz za nim IFD0 — parser wymiarów w Astro
// (inferRemoteSize) czyta Orientation tylko spod offsetu 8 — potem wartości IFD0, katalog Exif
// i jego wartości. Wpisy rosnąco po numerze pola, wartości dłuższe niż 4 bajty pod parzystym
// offsetem (wymogi TIFF), wskaźnik następnego katalogu 0 (bez 1st IFD z miniaturą). Wskaźnik
// Exif tylko wtedy, gdy katalog Exif ma choć jedno pole. Nic z listy = null (segment wypada).
function zapiszExif(le, ifd0, exif) {
  if (ifd0.length === 0 && exif.length === 0) return null;
  const rosnaco = (a, b) => a.pole - b.pole;
  const wpisy0 = [...ifd0];
  if (exif.length > 0) wpisy0.push({ pole: WSKAZNIK_EXIF, typ: 4, ile: 1, wartosc: null });
  wpisy0.sort(rosnaco);
  const wpisyExif = [...exif].sort(rosnaco);

  const parzyscie = (n) => n + (n % 2);
  const rozmiarKatalogu = (liczba) => 2 + liczba * 12 + 4;
  const rozmiarWartosci = (wpisy) =>
    wpisy.reduce((suma, w) => suma + (w.wartosc && w.wartosc.length > 4 ? parzyscie(w.wartosc.length) : 0), 0);

  const poczatek0 = 8;
  const wartosci0 = poczatek0 + rozmiarKatalogu(wpisy0.length);
  const poczatekExif = wartosci0 + rozmiarWartosci(wpisy0);
  const wartosciExif = poczatekExif + rozmiarKatalogu(wpisyExif.length);
  const calosc = wpisyExif.length > 0 ? wartosciExif + rozmiarWartosci(wpisyExif) : poczatekExif;

  const t = Buffer.alloc(calosc); // same zera, więc dopełnienie do parzystego offsetu też jest zerem
  const w16 = (v, o) => (le ? t.writeUInt16LE(v, o) : t.writeUInt16BE(v, o));
  const w32 = (v, o) => (le ? t.writeUInt32LE(v, o) : t.writeUInt32BE(v, o));
  t.write(le ? 'II' : 'MM', 0, 'latin1');
  w16(42, 2);
  w32(poczatek0, 4);

  const zapiszKatalog = (wpisy, poczatek, poczatekWartosci) => {
    w16(wpisy.length, poczatek);
    let wolne = poczatekWartosci;
    wpisy.forEach((w, k) => {
      const p = poczatek + 2 + k * 12;
      w16(w.pole, p);
      w16(w.typ, p + 2);
      w32(w.ile, p + 4);
      if (w.wartosc === null) {
        w32(poczatekExif, p + 8); // wskaźnik Exif
      } else if (w.wartosc.length <= 4) {
        w.wartosc.copy(t, p + 8); // krótka wartość w samym wpisie, od lewej
      } else {
        w32(wolne, p + 8);
        w.wartosc.copy(t, wolne);
        wolne += parzyscie(w.wartosc.length);
      }
    });
    w32(0, poczatek + 2 + wpisy.length * 12); // brak następnego katalogu
  };
  zapiszKatalog(wpisy0, poczatek0, wartosci0);
  if (wpisyExif.length > 0) zapiszKatalog(wpisyExif, poczatekExif, wartosciExif);
  return t;
}

const hex = (znacznik) => `FF${znacznik.toString(16).toUpperCase().padStart(2, '0')}`;
// SOF0–SOF15 bez DHT (FFC4), JPG (FFC8) i DAC (FFCC).
const czySof = (z) => z >= 0xc0 && z <= 0xcf && z !== 0xc4 && z !== 0xc8 && z !== 0xcc;
// Inne części kodowania obrazu, które zostają bajt w bajt: DHT, DAC, DQT, DRI (DNL odrzuca wyczyscJpeg).
const czyTabela = (z) => z === 0xc4 || z === 0xcc || z === 0xdb || z === 0xdd;
const czyAppn = (z) => z >= 0xe0 && z <= 0xef;
const zaczynaSie = (dane, tekst) => dane.length >= tekst.length && dane.toString('latin1', 0, tekst.length) === tekst;

// Przejazd po znacznikach JPEG-a: segment przeskakujemy po jego długości, a w danych skanu
// FF 00 (bajt FF w danych) i FF D0–D7 (RST) to nie znaczniki — każdy inny znacznik kończy dane
// skanu (w JPEG-u progresywnym dalej są DHT i kolejne SOS). Końca obrazu NIE szukamy jako
// pierwszego "FF D9" w bajtach: takie bajty bywają w tabeli DHT między skanami, w profilu ICC
// i w miniaturze w EXIF-ie (ona ma własne FF D8 … FF D9). Zwraca części pliku do EOI włącznie.
function rozbierzJpeg(b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw new Error('to nie jest plik JPEG');
  const urwany = () => new Error('plik urwany — brak znacznika końca obrazu');
  const czesci = [];
  let i = 2;
  for (;;) {
    if (i >= b.length) throw urwany();
    if (b[i] !== 0xff) throw new Error(`nieoczekiwane bajty na pozycji ${i} — plik uszkodzony`);
    while (i < b.length && b[i] === 0xff) i++; // bajty wypełnienia (FF FF …) przed znacznikiem
    if (i >= b.length) throw urwany();
    const znacznik = b[i++];
    if (znacznik === 0xd9) {
      czesci.push({ znacznik, dane: null, skan: null });
      return { czesci, koniecObrazu: i };
    }
    // FF 00 i RST0–7 mają sens tylko w danych skanu, drugi SOI (i TEM) — wcale.
    if (znacznik === 0x00 || znacznik === 0x01 || (znacznik >= 0xd0 && znacznik <= 0xd8)) {
      throw new Error(`nieoczekiwany znacznik ${hex(znacznik)} na pozycji ${i - 2}`);
    }
    if (i + 2 > b.length) throw urwany();
    const dlugosc = b.readUInt16BE(i);
    if (dlugosc < 2 || i + dlugosc > b.length) throw new Error(`segment ${hex(znacznik)} wychodzi poza plik — plik urwany albo uszkodzony`);
    const dane = b.subarray(i + 2, i + dlugosc);
    i += dlugosc;
    let skan = null;
    if (znacznik === 0xda) {
      const start = i;
      for (;;) {
        const j = b.indexOf(0xff, i);
        if (j === -1) throw urwany();
        let k = j + 1;
        while (k < b.length && b[k] === 0xff) k++;
        if (k >= b.length) throw urwany();
        if (b[k] === 0x00 || (b[k] >= 0xd0 && b[k] <= 0xd7)) {
          i = k + 1;
          continue;
        }
        skan = b.subarray(start, j); // dane skanu kończą się tuż przed znacznikiem
        i = j;
        break;
      }
    }
    czesci.push({ znacznik, dane, skan });
  }
}

function segment(znacznik, dane) {
  const dlugosc = dane.length + 2;
  if (dlugosc > 0xffff) throw new Error(`segment ${hex(znacznik)} za długi`);
  return Buffer.concat([Buffer.from([0xff, znacznik, dlugosc >> 8, dlugosc & 0xff]), dane]);
}

// Nagłówek części profilu ICC w APP2: "ICC_PROFILE\0" (12 B), numer części i liczba części (po 1 B).
const NAGLOWEK_CZESCI_ICC = 14;
// Nagłówek profilu ICC (128 B) i liczba tagów (4 B); za nimi tabela tagów, po 12 B na tag.
const POCZATEK_TABELI_ICC = 132;

// Profil kolorów idzie do R2 bajt w bajt, więc musi być kompletny i bez doklejonych danych: części
// po kolei, rozmiar z nagłówka równy długości złożonego profilu, znacznik "acsp", tabela tagów i każdy
// tag w granicach profilu (tagi mogą dzielić dane, np. rTRC, gTRC i bTRC). Bez profilu zdjęcie np.
// w Display P3 zmieniłoby kolory, więc zły profil zatrzymuje wgranie. Zer w przerwach między tagami nie
// sprawdzamy (decyzja Wiktora 7.12: nie było prawdziwego profilu z Lightrooma do próby), a listy
// dozwolonych profili nie ma — zablokowałaby zmieniony profil po aktualizacji Lightrooma.
function sprawdzProfilIcc(czesci) {
  const blad = (szczegol) => new Error(`profil kolorów ICC jest niekompletny albo ma doklejone dane (${szczegol})`);
  if (czesci.some((c) => c.length <= NAGLOWEK_CZESCI_ICC)) throw blad('pusta część profilu');
  const liczbaCzesci = czesci[0][13];
  if (liczbaCzesci < 1 || czesci.some((c) => c[13] !== liczbaCzesci)) {
    throw blad('części podają różną albo zerową liczbę części');
  }
  czesci.forEach((c, k) => {
    if (c[12] !== k + 1 || k + 1 > liczbaCzesci) throw blad('części w złej kolejności albo powtórzone');
  });
  if (czesci.length < liczbaCzesci) throw blad(`brak części ${czesci.length + 1} z ${liczbaCzesci}`);

  const profil = Buffer.concat(czesci.map((c) => c.subarray(NAGLOWEK_CZESCI_ICC)));
  const dlugosc = profil.length;
  if (dlugosc < POCZATEK_TABELI_ICC) throw blad(`profil krótszy niż ${POCZATEK_TABELI_ICC} B (${dlugosc} B)`);
  const rozmiar = profil.readUInt32BE(0);
  if (rozmiar !== dlugosc) throw blad(`rozmiar w nagłówku ${rozmiar} B, a profil ma ${dlugosc} B`);
  if (profil.toString('latin1', 36, 40) !== 'acsp') throw blad('brak znacznika acsp');
  const liczbaTagow = profil.readUInt32BE(128);
  const koniecTabeli = POCZATEK_TABELI_ICC + 12 * liczbaTagow;
  if (koniecTabeli > dlugosc) throw blad('tabela tagów wychodzi poza profil');
  for (let t = 0; t < liczbaTagow; t++) {
    const p = POCZATEK_TABELI_ICC + 12 * t;
    const poczatek = profil.readUInt32BE(p + 4);
    const rozmiarTagu = profil.readUInt32BE(p + 8);
    if (poczatek < koniecTabeli || poczatek + rozmiarTagu > dlugosc) {
      const nazwa = profil.toString('latin1', p, p + 4).replace(/[^\x20-\x7e]/g, '?');
      throw blad(`tag ${nazwa} wychodzi poza profil`);
    }
  }
}

// Czysty JPEG z białej listy segmentów: SOI, APP0 JFIF bez miniatury, jeden przepisany APP1 Exif,
// APP2 ICC_PROFILE (wszystkie części, sprawdzone przez sprawdzProfilIcc), APP14 Adobe, części
// kodowania obrazu i EOI — za nim nic. Pola EXIF poprawione albo pominięte trafiają do uwag.
function wyczyscJpeg(b, uwagi) {
  const wynik = [Buffer.from([0xff, 0xd8])];
  const czesciIcc = [];
  let bylSof = false;
  let bylSkan = false;
  let bylExif = false;
  for (const { znacznik, dane, skan } of rozbierzJpeg(b).czesci) {
    if (znacznik === 0xd9) {
      if (!bylSkan) throw new Error('brak danych obrazu (SOS)');
      wynik.push(Buffer.from([0xff, 0xd9]));
    } else if (czySof(znacznik)) {
      if (bylSof) throw new Error('drugi nagłówek obrazu (SOF) — nieobsługiwany rodzaj JPEG-a');
      bylSof = true;
      wynik.push(segment(znacznik, dane));
    } else if (znacznik === 0xda) {
      if (!bylSof) throw new Error('dane obrazu przed nagłówkiem (SOS przed SOF)');
      bylSkan = true;
      wynik.push(segment(znacznik, dane), skan);
    } else if (czyTabela(znacznik)) {
      wynik.push(segment(znacznik, dane));
    } else if (znacznik === 0xdc) {
      // DNL: wysokość obrazu zapisana dopiero za danymi skanu. Przy wysokości 0 w SOF sharp takiego pliku
      // nie odczyta, a obok zwykłej wysokości dekoder DNL pomija — mógłby więc służyć tylko do chowania danych.
      throw new Error('znacznik DNL (wysokość obrazu zapisana za danymi obrazu) — nieobsługiwany rodzaj JPEG-a');
    } else if (czyAppn(znacznik) || znacznik === 0xfe) {
      // Po pierwszym skanie dekoder APPn już nie czyta — wypadają razem z komentarzami (COM).
      if (bylSkan) continue;
      if (znacznik === 0xe0 && zaczynaSie(dane, 'JFIF\x00')) {
        // Sam nagłówek JFIF (wersja, gęstość pikseli) z miniaturą 0×0 — miniatura potrafi
        // pokazywać kadr sprzed przycięcia. Długość segmentu: 16.
        if (dane.length < 14) throw new Error('uszkodzony nagłówek JFIF');
        const jfif = Buffer.from(dane.subarray(0, 14));
        jfif[12] = 0; // szerokość miniatury
        jfif[13] = 0; // wysokość miniatury
        wynik.push(segment(znacznik, jfif));
      } else if (znacznik === 0xe1 && zaczynaSie(dane, 'Exif\x00\x00')) {
        // Dwa bloki EXIF: Astro bierze obrót z ostatniego, a my zostawilibyśmy pierwszy — obrót
        // miniatur i wymiary "przed" mogłyby się rozjechać. Taki plik nie idzie.
        if (bylExif) throw new Error('plik ma dwa bloki EXIF');
        bylExif = true;
        const { le, ifd0, exif } = polaExifZBialejListy(dane.subarray(6), uwagi);
        const tiff = zapiszExif(le, ifd0, exif);
        if (tiff) wynik.push(segment(znacznik, Buffer.concat([dane.subarray(0, 6), tiff])));
      } else if (znacznik === 0xe2 && zaczynaSie(dane, 'ICC_PROFILE\x00')) {
        // Profil kolorów, bajt w bajt — bez niego miniatura np. z pliku Display P3 wychodzi w innych kolorach.
        // Części sprawdza sprawdzProfilIcc po przejściu całego pliku.
        czesciIcc.push(dane);
        wynik.push(segment(znacznik, dane));
      } else if (znacznik === 0xee && zaczynaSie(dane, 'Adobe')) {
        // 12 bajtów: wersja i sposób zapisu kolorów (wpływa na odczyt części JPEG-ów). Długość segmentu: 14.
        if (dane.length < 12) throw new Error('uszkodzony segment Adobe');
        wynik.push(segment(znacznik, dane.subarray(0, 12)));
      }
      // Reszta (XMP, rozszerzony XMP, MPF, IPTC, C2PA, JFXX, inne APPn) i COM wypada.
    } else {
      throw new Error(`nieznany segment ${hex(znacznik)}`);
    }
  }
  if (czesciIcc.length > 0) sprawdzProfilIcc(czesciIcc);
  return Buffer.concat(wynik);
}

const bladCzyszczenia = (powod) =>
  new Error(
    `nie udało się wyczyścić pliku (${powod}) — nie wysyłam pliku, w którym mogłyby zostać dane prywatne (GPS, numer seryjny, autor). ` +
      'Wyeksportuj zdjęcie jeszcze raz jako JPG i spróbuj ponownie.'
  );

// Pliku, którego nie da się wyczyścić, NIE wysyłamy (bucket jest publiczny).
/**
 * Czysty JPEG do R2: tylko segmenty i pola EXIF z białej listy, pola EXIF w zapisie z normy (pole w innym
 * zapisie wypada), dane obrazu bajt w bajt (bez ponownej kompresji). Rzuca błąd dla pliku innego niż JPG
 * (po nazwie i po treści) i dla pliku, którego nie da się wyczyścić — także przy nietypowym zapisie obrotu,
 * niepełnym albo rozjechanym profilu ICC i znaczniku DNL.
 * @param {Buffer} bufor zawartość pliku
 * @param {string} kluczR2 klucz w R2 albo nazwa pliku (po rozszerzeniu poznajemy format)
 * @param {string[]} [uwagi] lista, do której funkcja dopisuje pola EXIF poprawione albo pominięte przy
 *   czyszczeniu (np. "Make: obcięty za znakiem NUL") — dla sprawdzCzyszczenie; bez niej uwagi przepadają
 * @returns {Buffer}
 */
export function wyczyscExifDoR2(bufor, kluczR2, uwagi = []) {
  if (!czyJpg(kluczR2)) throw bladCzyszczenia('to nie JPG — do R2 wysyłamy tylko JPG');
  try {
    return wyczyscJpeg(bufor, uwagi);
  } catch (err) {
    throw bladCzyszczenia(err.message);
  }
}

// Nazwa segmentu do podglądu: znacznik, a przy APPn także początek danych (np. "APP13 Photoshop 3.0").
function nazwaSegmentu(znacznik, dane) {
  if (znacznik === 0xd9) return 'EOI';
  if (znacznik === 0xfe) return 'COM';
  if (czySof(znacznik)) return `SOF${znacznik - 0xc0}`;
  if (czyAppn(znacznik)) {
    const app = `APP${znacznik - 0xe0}`;
    if (zaczynaSie(dane, 'http://ns.adobe.com/xap/1.0/\x00')) return `${app} XMP`;
    if (zaczynaSie(dane, 'http://ns.adobe.com/xmp/extension/\x00')) return `${app} XMP (rozszerzony)`;
    const nazwa = dane.toString('latin1', 0, Math.min(dane.length, 16)).split('\x00')[0].replace(/[^\x20-\x7e]/g, '?');
    return nazwa ? `${app} ${nazwa}` : app;
  }
  return { 0xc4: 'DHT', 0xcc: 'DAC', 0xda: 'SOS', 0xdb: 'DQT', 0xdc: 'DNL', 0xdd: 'DRI' }[znacznik] ?? hex(znacznik);
}

/**
 * Segmenty pliku JPEG po kolei, np. ["SOI", "APP1 Exif", "APP2 ICC_PROFILE", "DQT", …, "EOI",
 * "(po EOI: 907 B)"] — do testów i do scripts/sprawdz-czyszczenie.mjs. Rzuca błąd dla pliku,
 * którego nie da się przejść po znacznikach.
 * @param {Buffer} bufor zawartość pliku
 * @returns {string[]}
 */
export function segmentyJpeg(bufor) {
  const { czesci, koniecObrazu } = rozbierzJpeg(bufor);
  const lista = ['SOI', ...czesci.map(({ znacznik, dane }) => nazwaSegmentu(znacznik, dane))];
  if (koniecObrazu < bufor.length) lista.push(`(po EOI: ${bufor.length - koniecObrazu} B)`);
  return lista;
}

// --- Rozmiar zdjęcia pod znak wodny ---

// Znak wodny (nalozZnak w scripts/sync-images.mjs) ma szerokość ZNAK_SZEROKOSC krótszego boku zdjęcia, ale nigdy
// mniej niż NAJMNIEJSZE_LOGO px. Poniżej progu logo musiałoby być mniejsze niż te 48 px (a przy zdjęciu mniejszym
// niż ok. 52×46 px sharp rzucał w composite angielski błąd), więc takie zdjęcie zatrzymujemy z czytelnym komunikatem.
// Po zmianie którejś z tych liczb trzeba wgrać zdjęcia ponownie przez --podmien (znak jest „wypalony” w kopii w R2).
/** Szerokość logo jako część krótszego boku zdjęcia. */
export const ZNAK_SZEROKOSC = 0.22;
/** Najmniejsza szerokość logo w pikselach — logo nigdy nie jest węższe. */
export const NAJMNIEJSZE_LOGO = 48;
/** Najkrótszy bok zdjęcia (px), przy którym logo ma jeszcze przynajmniej NAJMNIEJSZE_LOGO. Liczony, nie wpisany na sztywno. */
export const NAJMNIEJSZY_BOK_DO_ZNAKU = Math.ceil(NAJMNIEJSZE_LOGO / ZNAK_SZEROKOSC);

/**
 * Rzuca błąd, gdy zdjęcie jest za małe na znak wodny: krótszy bok mniejszy niż NAJMNIEJSZY_BOK_DO_ZNAKU.
 * @param {number} szerokosc szerokość po obrocie (tak, jak widzi ją przeglądarka)
 * @param {number} wysokosc wysokość po obrocie
 * @returns {void}
 */
export function sprawdzRozmiarDoZnaku(szerokosc, wysokosc) {
  if (Math.min(szerokosc, wysokosc) < NAJMNIEJSZY_BOK_DO_ZNAKU) {
    throw new Error(
      `zdjęcie jest za małe na znak wodny (${szerokosc}×${wysokosc} px, krótszy bok musi mieć co najmniej ${NAJMNIEJSZY_BOK_DO_ZNAKU} px) — wyeksportuj je w pełnym rozmiarze`
    );
  }
}

// --- Porównanie po czyszczeniu i pliki do wysłania ---

/**
 * @typedef {{ piksele: Buffer, szerokosc: number, wysokosc: number, orientacja: number | undefined }} Obraz
 * @typedef {(bufor: Buffer) => Promise<Obraz>} Dekoder
 */

/**
 * Funkcja dekodująca do pikseleIObrotBezZmian(): piksele (raw) z wymiarami i orientacja z EXIF-u.
 * sharp przychodzi w parametrze, żeby ten moduł niczego nie ładował sam.
 * @param {typeof import('sharp').default} sharp
 * @returns {Dekoder}
 */
export function dekoderPikseli(sharp) {
  return async (bufor) => {
    const [{ data, info }, meta] = await Promise.all([
      sharp(bufor).raw().toBuffer({ resolveWithObject: true }),
      sharp(bufor).metadata(),
    ]);
    return { piksele: data, szerokosc: info.width, wysokosc: info.height, orientacja: meta.orientation };
  };
}

// Testy sprawdzają sztuczne pliki — to porównanie sprawdza każdy prawdziwy plik przy wgrywaniu.
/**
 * Czy po czyszczeniu piksele, wymiary i obrót są takie jak w oryginale. Oryginał, którego nie da się
 * odczytać, kończy się błędem czyszczenia; czysty plik, którego nie da się odczytać, to "nie".
 * @param {Buffer} oryginal
 * @param {Buffer} czysty wynik wyczyscExifDoR2()
 * @param {Dekoder} dekoduj np. dekoderPikseli(sharp)
 * @returns {Promise<boolean>}
 */
export async function pikseleIObrotBezZmian(oryginal, czysty, dekoduj) {
  let przed;
  try {
    przed = await dekoduj(oryginal);
  } catch (err) {
    throw bladCzyszczenia(`nie da się odczytać obrazu: ${err.message}`);
  }
  let po;
  try {
    po = await dekoduj(czysty);
  } catch {
    return false;
  }
  return (
    przed.szerokosc === po.szerokosc &&
    przed.wysokosc === po.wysokosc &&
    przed.orientacja === po.orientacja &&
    przed.piksele.equals(po.piksele)
  );
}

const BLAD_POROWNANIA =
  'nie udało się wyczyścić pliku (po czyszczeniu zmieniły się piksele albo obrót — to błąd skryptu, nie zdjęcia) — nie wysyłam pliku. ' +
  'Zachowaj ten plik i wklej komunikat do czatu z Claude.';

// Jedyne miejsce, które składa pliki do R2 — test pilnuje, że skrypt nie wysyła nic obok niego.
/**
 * Pliki do wysłania do R2 dla jednego zdjęcia: czysty oryginał pod "zdjecia/…" (z niego build robi
 * miniatury) i wersja ze znakiem wodnym pod "znak/…", zrobiona z czystego pliku. Kolejność: klucz,
 * czyszczenie, porównanie z oryginałem, znak wodny — każdy błąd przerywa, zanim cokolwiek trafi do R2.
 * Każdy błąd wychodzi z przedrostkiem `wersja "po" (nazwa pliku): `, żeby było wiadomo, który plik zawiódł
 * (pierwotny błąd zostaje w `cause`). Jedno miejsce zamiast osobnego try/catch przy każdym wywołaniu w skrypcie.
 * @param {Buffer} oryginal zawartość pliku z images/
 * @param {string} kluczR2 klucz oryginału, np. "zdjecia/DSC_1.jpg"
 * @param {{
 *   nalozZnak: (bufor: Buffer) => Promise<Buffer>, dekoduj: Dekoder, wersja: 'po' | 'przed', nazwa: string
 * }} zaleznosci nalozZnak — znak wodny (scripts/sync-images.mjs); dekoduj — dekoderPikseli(sharp);
 *   wersja — którą wersję zdjęcia przygotowujemy; nazwa — nazwa pliku z dysku (oba do komunikatu błędu)
 * @returns {Promise<{ klucz: string, bufor: Buffer, typ: string }[]>}
 */
export async function plikiDoWgrania(oryginal, kluczR2, { nalozZnak, dekoduj, wersja, nazwa }) {
  try {
    const kluczZeZnakiem = kluczZnak(kluczR2);
    const czysty = wyczyscExifDoR2(oryginal, kluczR2);
    if (!(await pikseleIObrotBezZmian(oryginal, czysty, dekoduj))) throw new Error(BLAD_POROWNANIA);
    return [
      { klucz: kluczR2, bufor: czysty, typ: 'image/jpeg' },
      { klucz: kluczZeZnakiem, bufor: await nalozZnak(czysty), typ: 'image/jpeg' },
    ];
  } catch (err) {
    throw new Error(`wersja "${wersja}" (${nazwa}): ${err?.message ?? err}`, { cause: err });
  }
}

// --- Sprawdzanie własnych plików przed podmianą (scripts/sprawdz-czyszczenie.mjs) ---

// Opis profilu kolorów, który pójdzie do R2. Profile z kalibracji monitora potrafią mieć w opisie nazwisko
// albo numer seryjny — linia „Profil kolorów” pokazuje, co trafi do publicznego bucketu. Czy profil jest,
// rozstrzygają segmenty czystego pliku; opis, prawa i urządzenie czyta exifr. Błąd exifr to nie problem
// zdjęcia (profil przeszedł już sprawdzProfilIcc) — wtedy tylko informacja, że opisu nie odczytał.
async function opisProfiluKolorow(czysty, segmentyPo, exifr) {
  if (!segmentyPo.includes('APP2 ICC_PROFILE')) return 'brak';
  let icc;
  try {
    icc = (await exifr.parse(czysty, { tiff: false, icc: true, multiSegment: true, mergeOutput: false }))?.icc ?? {};
  } catch (err) {
    return `jest, ale exifr nie odczytał opisu (${err.message})`;
  }
  // Tekst albo lista — przy opisie w kilku językach exifr daje listę obiektów { lang, country, text }.
  const tekst = (wartosc) =>
    (Array.isArray(wartosc) ? wartosc : [wartosc])
      .map((w) => (typeof w === 'string' ? w : typeof w?.text === 'string' ? w.text : '').trim())
      .filter(Boolean)
      .join(', ');
  const opis = tekst(icc.ProfileDescription) || 'bez opisu';
  const prawa = tekst(icc.ProfileCopyright) || 'brak';
  const urzadzenie = [tekst(icc.DeviceMfgDesc), tekst(icc.DeviceModelDesc)].filter(Boolean).join(' ');
  return urzadzenie ? `${opis} (prawa: ${prawa}; urządzenie: ${urzadzenie})` : `${opis} (prawa: ${prawa})`;
}

/**
 * Wynik sprawdzenia jednego pliku: co czyszczenie zostawi, czy exifr znajdzie GPS, które pola EXIF
 * czyszczenie poprawiło albo pominęło, jaki profil kolorów pójdzie do R2 i czy piksele, wymiary i obrót
 * zostaną te same. Niczego nie wysyła i niczego nie zapisuje.
 * @param {Buffer} oryginal zawartość pliku
 * @param {string} nazwaPliku nazwa pliku (po rozszerzeniu poznajemy format)
 * @param {{ dekoduj: Dekoder, exifr: Pick<typeof import('exifr').default, 'gps' | 'parse'> }} zaleznosci
 * @returns {Promise<{ linie: string[], problem: boolean }>} problem — tego zdjęcia nie podmieniać
 */
export async function sprawdzCzyszczenie(oryginal, nazwaPliku, { dekoduj, exifr }) {
  try {
    const uwagi = [];
    const czysty = wyczyscExifDoR2(oryginal, nazwaPliku, uwagi);
    const segmentyPo = segmentyJpeg(czysty);
    const gpsPrzed = await exifr.gps(oryginal);
    const gpsPo = await exifr.gps(czysty);
    const zostaje = await exifr.parse(czysty, { ifd1: true, interop: true, xmp: true, iptc: true, mergeOutput: false });
    const profil = await opisProfiluKolorow(czysty, segmentyPo, exifr);
    const bezZmian = await pikseleIObrotBezZmian(oryginal, czysty, dekoduj);
    const gps = (dane) => (dane ? JSON.stringify(dane) : 'brak');
    return {
      problem: !bezZmian || Boolean(gpsPo),
      linie: [
        `Segmenty przed: ${segmentyJpeg(oryginal).join(', ')}`,
        `Segmenty po:    ${segmentyPo.join(', ')}`,
        `GPS przed: ${gps(gpsPrzed)} | po: ${gps(gpsPo)}`,
        `Zostaje: ${JSON.stringify(zostaje ?? {})}`,
        `Poprawione pola EXIF: ${uwagi.join('; ') || 'brak'}`,
        `Profil kolorów: ${profil}`,
        `Piksele i obrót bez zmian: ${bezZmian ? 'tak' : 'NIE'}`,
      ],
    };
  } catch (err) {
    return { problem: true, linie: [`Błąd: ${err.message}`] };
  }
}

// Sama nazwa (np. DSC_6910.jpg) to zawsze plik z images/ — wcześniej plik o tej nazwie w bieżącym folderze wygrywał
// bez słowa, a nagłówek tego nie zdradzał. Argument z „/” albo „\” to ścieżka i znaczy dokładnie ten plik (np. kopia
// pobrana z R2). Bez node:path, żeby tak samo działało na Windowsie, Macu i w testach.
/**
 * Ścieżka pliku do sprawdzenia dla argumentu z wiersza poleceń.
 * @param {string} argument nazwa pliku albo ścieżka
 * @param {string} folder folder ze zdjęciami (images)
 * @returns {string} `${folder}/${argument}` dla samej nazwy, inaczej argument bez zmian
 */
export function sciezkaDoSprawdzenia(argument, folder) {
  return /[/\\]/.test(argument) ? argument : `${folder}/${argument}`;
}

/**
 * Sprawdza jeden plik z dysku: odczyt, potem sprawdzCzyszczenie(). Folder, brak pliku albo brak dostępu to linia
 * „Błąd: …” i problem — zamiast wyjątku, który kończyłby skrypt przed sprawdzeniem reszty plików.
 * @param {string} sciezka ścieżka pliku (z „/” albo „\”)
 * @param {{
 *   czytaj: (sciezka: string) => Buffer | Promise<Buffer>, dekoduj: Dekoder,
 *   exifr: Pick<typeof import('exifr').default, 'gps' | 'parse'>
 * }} zaleznosci czytaj — odczyt pliku (readFileSync w skrypcie); dekoduj i exifr jak w sprawdzCzyszczenie()
 * @returns {Promise<{ linie: string[], problem: boolean }>}
 */
export async function sprawdzPlik(sciezka, { czytaj, dekoduj, exifr }) {
  let bufor;
  try {
    bufor = await czytaj(sciezka);
  } catch (err) {
    const powod =
      err?.code === 'ENOENT'
        ? `nie ma pliku ${sciezka}`
        : err?.code === 'EISDIR'
          ? `${sciezka} to folder, a nie plik JPG`
          : `nie mogę odczytać pliku ${sciezka} (${err?.code ?? err?.message ?? err})`;
    return { problem: true, linie: [`Błąd: ${powod}`] };
  }
  const nazwa = sciezka.slice(Math.max(sciezka.lastIndexOf('/'), sciezka.lastIndexOf('\\')) + 1);
  return sprawdzCzyszczenie(bufor, nazwa, { dekoduj, exifr });
}

/**
 * Ostatnia linia scripts/sprawdz-czyszczenie.mjs i kod wyjścia (1 = są problemy albo nie było czego sprawdzić).
 * @param {number} liczbaPlikow ile plików sprawdzono
 * @param {number} liczbaProblemow ile z nich ma problem
 * @returns {{ tekst: string, kodWyjscia: number }}
 */
export function podsumowanieSprawdzenia(liczbaPlikow, liczbaProblemow) {
  if (liczbaPlikow === 0) {
    return { tekst: '❌ Nie ma plików JPG do sprawdzenia (w images/ albo podanych w poleceniu).', kodWyjscia: 1 };
  }
  if (liczbaProblemow === 0) return { tekst: `✅ Wszystkie pliki czyste (${liczbaPlikow})`, kodWyjscia: 0 };
  return { tekst: `❌ Problemy: ${liczbaProblemow} — tych zdjęć nie podmieniaj, wklej wynik do czatu z Claude`, kodWyjscia: 1 };
}

// --- galeria.json ↔ baza SQLite ---

// Tabela jako stała, bo tworzymy ją w dwóch miejscach: przy otwarciu bazy
// i przy odtwarzaniu bazy z galeria.json.
/**
 * Polecenie SQL tworzące tabelę zdjęć.
 * @type {string}
 */
export const TABELA_ZDJEC = `
    CREATE TABLE IF NOT EXISTS zdjecia (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nazwa_pliku TEXT UNIQUE NOT NULL,
      nazwa_pliku_przed TEXT,
      opis TEXT DEFAULT '',
      kategorie TEXT DEFAULT '[]',
      szerokosc INTEGER,
      wysokosc INTEGER,
      iso INTEGER,
      przyslona REAL,
      ogniskowa REAL,
      czas_naswietlania REAL,
      data_wykonania TEXT,
      make TEXT,
      model TEXT,
      lens_model TEXT,
      r2_klucz TEXT,
      r2_klucz_przed TEXT,
      wyroznione INTEGER DEFAULT 0,
      para_suwaka INTEGER DEFAULT 0,
      najlepsze INTEGER DEFAULT 0
    );
`;

/**
 * Lista kategorii z tekstu JSON w bazie; zły format daje pustą listę.
 * @param {string | null | undefined} tekst
 * @returns {string[]}
 */
export function parsujKategorie(tekst) {
  try {
    const wynik = JSON.parse(tekst ?? '[]');
    return Array.isArray(wynik) ? wynik : [];
  } catch {
    return [];
  }
}

// Znak BOM na początku pliku (dopisują go niektóre edytory, np. stary Notatnik) nie jest
// częścią JSON-a — bez jego usunięcia JSON.parse zgłasza błąd, choć plik jest w porządku.
/**
 * Tekst bez znaku BOM na początku.
 * @param {string} tekst
 * @returns {string}
 */
export function bezBom(tekst) {
  return tekst.charCodeAt(0) === 0xfeff ? tekst.slice(1) : tekst;
}

// Pola zdjęcia w galeria.json (nazwa pola → opis typu do komunikatu błędu) i pola obiektu "exif". Tych pól wczytajListe()
// pilnuje: pole spoza listy albo wartość złego typu zatrzymuje skrypt, zanim zmieni bazę, R2 albo plik — inaczej
// zapiszListeWBazie() zgubiłaby nieznane pole przy najbliższym eksporcie, a "false" w "wyroznione" zamieniłaby w true.
// Nowe pole w galeria.json (np. punkt 9 Roadmapy) = dopisać je tutaj; pilnuje tego test strażnik (porównuje te listy
// z polami, które oddaje listaZBazy()).
/**
 * Pola zdjęcia w galeria.json i oczekiwany typ każdego (opis do komunikatu; sprawdzanie: TYPY_POL niżej).
 * @type {Record<string, string>}
 */
export const POLA_GALERII = {
  nazwaPliku: 'niepusty tekst',
  opis: 'tekst albo null',
  kategorie: 'lista tekstów',
  szerokosc: 'liczba całkowita większa od 0 albo null',
  wysokosc: 'liczba całkowita większa od 0 albo null',
  klucz: 'tekst albo null',
  kluczPrzed: 'tekst albo null',
  wyroznione: 'true albo false',
  paraSuwaka: 'true albo false',
  najlepsze: 'true albo false',
  exif: 'obiekt z danymi z aparatu',
};

/**
 * Pola obiektu "exif" w galeria.json i oczekiwany typ każdego (jak w POLA_GALERII).
 * @type {Record<string, string>}
 */
export const POLA_EXIF_GALERII = {
  iso: 'liczba albo null',
  przyslona: 'liczba albo null',
  ogniskowa: 'liczba albo null',
  czasNaswietlania: 'liczba albo null',
  dataWykonania: 'tekst albo null',
  make: 'tekst albo null',
  model: 'tekst albo null',
  lensModel: 'tekst albo null',
};

// Sprawdzanie typu po jego opisie z POLA_GALERII / POLA_EXIF_GALERII — opis w komunikacie i sprawdzenie są w jednym miejscu.
const TYPY_POL = {
  'niepusty tekst': (w) => typeof w === 'string' && w.length > 0,
  'tekst albo null': (w) => w === null || typeof w === 'string',
  'lista tekstów': (w) => Array.isArray(w) && w.every((element) => typeof element === 'string'),
  'liczba albo null': (w) => w === null || (typeof w === 'number' && Number.isFinite(w)),
  'liczba całkowita większa od 0 albo null': (w) => w === null || (Number.isInteger(w) && w > 0),
  'true albo false': (w) => typeof w === 'boolean',
  'obiekt z danymi z aparatu': (w) => typeof w === 'object' && w !== null && !Array.isArray(w),
};

// Pola jednego obiektu po kolei, w kolejności z pliku; pierwszy błąd przerywa. Brak pola jest dozwolony (jak dotąd).
// Object.hasOwn zamiast `in`, żeby "toString" albo "__proto__" w pliku nie uchodziły za znane pola.
function sprawdzPola(obiekt, opisy, nazwaZdjecia, sciezka, przedrostek = '') {
  for (const [klucz, wartosc] of Object.entries(obiekt)) {
    const pole = `${przedrostek}${klucz}`;
    if (!Object.hasOwn(opisy, klucz)) {
      throw new Error(
        `Plik ${sciezka}: zdjęcie "${nazwaZdjecia}" ma pole "${pole}", którego ten skrypt nie zna — pewnie plik jest z nowszej wersji skryptu. ` +
        'Zrób git pull i uruchom skrypt jeszcze raz. Nic nie zmieniono.'
      );
    }
    if (!TYPY_POL[opisy[klucz]](wartosc)) {
      throw new Error(
        `Plik ${sciezka}: zdjęcie "${nazwaZdjecia}" ma w polu "${pole}" wartość ${JSON.stringify(wartosc)}, a powinno być: ${opisy[klucz]}. ` +
        'Popraw plik albo przywróć jego poprzednią wersję z gita. Nic nie zmieniono.'
      );
    }
  }
}

/**
 * Lista zdjęć z treści galeria.json. Rzuca błąd przy uszkodzonym JSON-ie, złym formacie listy, polu spoza
 * POLA_GALERII / POLA_EXIF_GALERII albo wartości złego typu (nic wtedy nie jest zmieniane). Kolejność sprawdzania:
 * JSON, lista z obiektami z niepustym nazwaPliku, potem pola każdego zdjęcia, a po nich jego pola "exif".
 * @param {string} tekst treść pliku
 * @param {string} sciezka ścieżka pliku (do komunikatu błędu)
 * @returns {any[]}
 */
export function wczytajListe(tekst, sciezka) {
  let lista;
  try {
    lista = JSON.parse(bezBom(tekst));
  } catch (err) {
    // Uszkodzony plik (np. nierozwiązany konflikt gita) — przerywamy, żeby go nie nadpisać.
    throw new Error(
      `Plik ${sciezka} nie jest poprawnym JSON-em (${err.message}). ` +
      'Możliwy nierozwiązany konflikt gita. Nic nie zmieniono — napraw plik albo przywróć jego poprzednią wersję z gita.'
    );
  }
  const zlyWpis = (z) => typeof z !== 'object' || z === null || typeof z.nazwaPliku !== 'string' || z.nazwaPliku === '';
  if (!Array.isArray(lista) || lista.some(zlyWpis)) {
    throw new Error(
      `Plik ${sciezka} ma nieoczekiwany format (oczekiwana lista zdjęć, każde z niepustym polem nazwaPliku). Nic nie zmieniono.`
    );
  }
  for (const zdjecie of lista) {
    sprawdzPola(zdjecie, POLA_GALERII, zdjecie.nazwaPliku, sciezka);
    if (Object.hasOwn(zdjecie, 'exif')) sprawdzPola(zdjecie.exif, POLA_EXIF_GALERII, zdjecie.nazwaPliku, sciezka, 'exif.');
  }
  return lista;
}

/**
 * Buduje tabelę zdjęć od zera z listy (w jednej transakcji). Przy błędzie baza zostaje
 * taka jak przed wywołaniem, a funkcja rzuca błąd „Nie udało się odtworzyć bazy z …”.
 * @param {import('node:sqlite').DatabaseSync} db otwarta baza
 * @param {any[]} lista zdjęcia w formacie galeria.json
 * @param {string} sciezka ścieżka galeria.json (do komunikatu błędu)
 * @returns {void}
 */
export function zapiszListeWBazie(db, lista, sciezka) {
  // Tabelę tworzymy od zera, więc stara baza z innego komputera (np. bez nowszych kolumn)
  // też zadziała. Wszystko w jednej transakcji: błąd w połowie nie zostawi połowy bazy.
  db.exec('BEGIN');
  try {
    db.exec('DROP TABLE IF EXISTS zdjecia');
    db.exec(TABELA_ZDJEC);

    const wstaw = db.prepare(`
      INSERT INTO zdjecia
        (nazwa_pliku, nazwa_pliku_przed, opis, kategorie, szerokosc, wysokosc,
         iso, przyslona, ogniskowa, czas_naswietlania, data_wykonania, make, model, lens_model, r2_klucz, r2_klucz_przed,
         wyroznione, para_suwaka, najlepsze)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const z of lista) {
      try {
        wstaw.run(
          z.nazwaPliku,
          z.kluczPrzed ? z.kluczPrzed.replace(/^zdjecia\//, '') : null, // nazwa "przed" = klucz bez folderu (pasuje do każdego sposobu nazywania)
          z.opis ?? '',
          JSON.stringify(z.kategorie ?? []),
          z.szerokosc ?? null,
          z.wysokosc ?? null,
          z.exif?.iso ?? null,
          z.exif?.przyslona ?? null,
          z.exif?.ogniskowa ?? null,
          z.exif?.czasNaswietlania ?? null,
          z.exif?.dataWykonania ?? null,
          z.exif?.make ?? null,
          z.exif?.model ?? null,
          z.exif?.lensModel ?? null,
          z.klucz ?? null,
          z.kluczPrzed ?? null,
          z.wyroznione ? 1 : 0,
          z.paraSuwaka ? 1 : 0,
          z.najlepsze ? 1 : 0
        );
      } catch (err) {
        throw new Error(`zdjęcie "${z.nazwaPliku}": ${err.message}`);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    // Przy niektórych błędach (np. pełny dysk) SQLite sam wycofuje transakcję — wtedy
    // ROLLBACK rzuciłby własny błąd i zasłonił ten prawdziwy.
    try {
      db.exec('ROLLBACK');
    } catch {
      // transakcja już wycofana
    }
    throw new Error(`Nie udało się odtworzyć bazy z ${sciezka} (${err.message}). Plik nie został zmieniony.`);
  }
}

/**
 * Zapis zdjęcia po --podmien: nazwa „przed”, klucze R2 i wymiary zawsze takie, jak przyszły; dane z aparatu
 * tylko wtedy, gdy nowa wartość nie jest null — puste pole w nowym pliku (np. „po” z Photoshopa bez EXIF-u)
 * nie kasuje tego, co już jest zapisane (COALESCE = "nowa wartość albo stara").
 * @param {import('node:sqlite').DatabaseSync} db otwarta baza
 * @param {{
 *   nazwaPrzed: string | null, kluczPo: string | null, kluczPrzed: string | null,
 *   wymiary: { szerokosc: number | null, wysokosc: number | null }, exif: ExifDoBazy, id: number
 * }} dane nazwaPrzed — nazwa pliku „przed” do zapisania w bazie; wymiary i exif — z wymiaryZMetadanych()
 *   i polaczExifPary(); id — id wiersza zdjęcia
 * @returns {void}
 */
export function zapiszPodmianeWBazie(db, { nazwaPrzed, kluczPo, kluczPrzed, wymiary, exif, id }) {
  db.prepare(`
    UPDATE zdjecia SET
      nazwa_pliku_przed = ?, r2_klucz = ?, r2_klucz_przed = ?, szerokosc = ?, wysokosc = ?,
      iso = COALESCE(?, iso), przyslona = COALESCE(?, przyslona), ogniskowa = COALESCE(?, ogniskowa),
      czas_naswietlania = COALESCE(?, czas_naswietlania), data_wykonania = COALESCE(?, data_wykonania),
      make = COALESCE(?, make), model = COALESCE(?, model), lens_model = COALESCE(?, lens_model)
    WHERE id = ?
  `).run(
    nazwaPrzed,
    kluczPo,
    kluczPrzed,
    wymiary.szerokosc,
    wymiary.wysokosc,
    exif.iso,
    exif.przyslona,
    exif.ogniskowa,
    exif.czas_naswietlania,
    exif.data_wykonania,
    exif.make,
    exif.model,
    exif.lens_model,
    id
  );
}

/**
 * Zdjęcia z bazy w formacie galeria.json, posortowane po nazwie pliku.
 * @param {import('node:sqlite').DatabaseSync} db otwarta baza
 * @returns {any[]}
 */
export function listaZBazy(db) {
  const wiersze = db.prepare('SELECT * FROM zdjecia ORDER BY nazwa_pliku').all();

  return wiersze.map((w) => ({
    nazwaPliku: w.nazwa_pliku,
    opis: w.opis ?? '',
    kategorie: parsujKategorie(w.kategorie),
    szerokosc: w.szerokosc ?? null,
    wysokosc: w.wysokosc ?? null,
    klucz: w.r2_klucz,
    kluczPrzed: w.r2_klucz_przed ?? null,
    wyroznione: Boolean(w.wyroznione),
    paraSuwaka: Boolean(w.para_suwaka),
    najlepsze: Boolean(w.najlepsze),
    exif: {
      iso: w.iso ?? null,
      przyslona: w.przyslona ?? null,
      ogniskowa: w.ogniskowa ?? null,
      czasNaswietlania: w.czas_naswietlania ?? null,
      dataWykonania: w.data_wykonania ?? null,
      make: w.make ?? null,
      model: w.model ?? null,
      lensModel: w.lens_model ?? null,
    },
  }));
}

/**
 * Treść pliku galeria.json dla listy zdjęć (wcięcie 2 spacje, nowa linia na końcu).
 * @param {any[]} lista
 * @returns {string}
 */
export function tekstGalerii(lista) {
  return JSON.stringify(lista, null, 2) + '\n';
}

// --- Tryby --usun i --podmien ---
export const IMAGES_DIR = 'images';
export const JSON_PATH = 'src/data/galeria.json';

// --- Tryb "usuń": TRWALE kasuje zdjęcie z R2, bazy i galeria.json ---
/**
 * Tryb --usun: TRWALE kasuje zdjęcie z R2, z bazy i z galeria.json, po potwierdzeniu nazwą pliku.
 * @param {import('node:sqlite').DatabaseSync} db otwarta baza
 * @param {string} nazwaPliku nazwa podana po --usun
 * @param {{
 *   pobierzKlienta: () => unknown,
 *   zapytaj: (pytanie: string) => Promise<string>,
 *   usunZR2: (kluczR2: string) => Promise<void>,
 *   eksportujJson: (db: import('node:sqlite').DatabaseSync) => Promise<void>
 * }} zaleznosci pobierzKlienta — sprawdza klucze dostępu do R2, bez nich kończy skrypt; zapytaj — pytanie w terminalu,
 *   oddaje odpowiedź bez spacji na brzegach, po Ctrl+C odrzuca (błąd leci dalej); usunZR2 — kasuje jeden klucz,
 *   przy odmowie R2 rzuca; eksportujJson — zapisuje galeria.json z bazy, przy nieudanym zapisie rzuca
 * @returns {Promise<0 | 1>} kod wyjścia: 1, gdy zdjęcia nie ma w bazie; 0 poza tym (także po „Anulowano”)
 */
export async function usunZdjecie(db, nazwaPliku, { pobierzKlienta, zapytaj, usunZR2, eksportujJson }) {
  // Szukamy przez wierszPoNazwie(), a nie w SQL: nazwa wpisana z klawiatury jest zwykle NFC, a w bazie z Maca może być NFD;
  // wielkość liter bez znaczenia (jak w Eksploratorze), dokładna nazwa ma pierwszeństwo. Potwierdzenie niżej
  // dalej co do litery: skrypt sam pokazuje nazwę z bazy do przepisania.
  const wiersz = wierszPoNazwie(db.prepare('SELECT * FROM zdjecia').all(), nazwaPliku);

  if (!wiersz) {
    console.error(`❌ Nie znaleziono w bazie zdjęcia "${nazwaPliku}" (podaj samą nazwę pliku „po”, bez folderu images/).`);
    return 1;
  }

  const klucze = kluczeDoUsuniecia(wiersz);

  console.log(`🗑️  Do usunięcia: ${wiersz.nazwa_pliku}${wiersz.opis ? ` — ${wiersz.opis}` : ''}`);
  console.log(`   Z R2 zniknie: ${klucze.join(', ')}`);
  for (const uwaga of uwagiPrzedUsunieciem(wiersz)) console.log(uwaga);
  console.log('   To działanie jest NIEODWRACALNE.');
  pobierzKlienta(); // klucze R2 sprawdzone, zanim zapytamy o potwierdzenie
  const potwierdzenie = await zapytaj(`   Wpisz dokładnie "${wiersz.nazwa_pliku}", żeby potwierdzić: `);
  if (!takaSamaNazwa(potwierdzenie, wiersz.nazwa_pliku)) {
    console.log('   Anulowano — nic nie zmieniono.\n');
    return 0;
  }

  // Usuwamy najpierw z R2, a dopiero po sukcesie z bazy — w razie przerwania w połowie
  // (np. błąd sieci) wystarczy uruchomić usuwanie tego samego pliku jeszcze raz: DELETE
  // na już nieistniejącym kluczu w R2 i tak kończy się sukcesem (patrz usunZR2() w sync-images.mjs).
  console.log('   🗑️  Usuwanie z R2 (oryginały + wersje ze znakiem)...');
  try {
    for (const klucz of klucze) {
      await usunZR2(klucz);
    }
  } catch (err) {
    throw new Error(
      `${err.message}\n   Usuwanie przerwane w połowie: część plików mogła już zniknąć z R2, a zdjęcie wciąż jest w galeria.json ` +
      '(build strony może się teraz nie udać). Uruchom to samo polecenie jeszcze raz.'
    );
  }
  db.prepare('DELETE FROM zdjecia WHERE id = ?').run(wiersz.id);
  // Pliki zniknęły już z R2, więc sam komunikat o nietkniętym galeria.json brzmiałby, jakby nic się nie stało.
  try {
    await eksportujJson(db);
  } catch (err) {
    throw new Error(
      `${err.message}\n   Plików tego zdjęcia nie ma już w R2, a zdjęcie wciąż jest w galeria.json (build strony się nie uda). Uruchom to samo polecenie jeszcze raz.`
    );
  }

  console.log(`   ✅ Usunięto "${wiersz.nazwa_pliku}" — z R2, bazy i ${JSON_PATH}.`);
  console.log(`   Pliki w ${IMAGES_DIR}/ (jeśli je masz) zostają — usuń je albo przenieś, bo zwykłe "npm run sync-images" dodałoby zdjęcie z powrotem.\n`);
  return 0;
}

// --- Tryb "podmień": nowy/zmieniony plik dla zdjęcia JUŻ w bazie ---
// Zwykłe dodawanie (dodajNoweZdjecia() w sync-images.mjs) pomija pliki, których nazwa_pliku już jest w bazie —
// więc samo dorzucenie "przed_DSC_1111.jpg" do zdjęcia dodanego wcześniej bez wersji "przed"
// nic by nie zrobiło. Ten tryb wgrywa ponownie to, co akurat znajdzie lokalnie w images/
// (samo "po", samo "przed" albo oba) i nadpisuje odpowiednie pola w bazie.
/**
 * Tryb --podmien: ponownie wgrywa "po" i/lub "przed" zdjęcia, które już jest w bazie, po odpowiedzi "tak".
 * @param {import('node:sqlite').DatabaseSync} db otwarta baza
 * @param {string} nazwaPliku nazwa podana po --podmien
 * @param {{
 *   plikiZFolderu: string[],
 *   pobierzWymiary: (sciezka: string) => Promise<{ szerokosc: number, wysokosc: number }>,
 *   pobierzExifZPary: (sciezkaPrzed: string | null, sciezkaPo: string | null) => Promise<Record<string, any>>,
 *   przygotujDoWgrania: (sciezka: string, kluczR2: string, wersja: 'po' | 'przed') => Promise<{ klucz: string, bufor: Buffer, typ: string }[]>,
 *   pobierzKlienta: () => unknown,
 *   zapytaj: (pytanie: string) => Promise<string>,
 *   wgrajDoR2: (pliki: { klucz: string, bufor: Buffer, typ: string }[]) => Promise<void>,
 *   eksportujJson: (db: import('node:sqlite').DatabaseSync) => Promise<void>
 * }} zaleznosci plikiZFolderu — nazwy plików z images/ (pusta lista, gdy folderu nie ma); pobierzWymiary — wymiary po
 *   obrocie; pobierzExifZPary — dane z aparatu pary (brak pliku = null); przygotujDoWgrania — czysty plik i wersja ze
 *   znakiem (zły plik = błąd); wgrajDoR2 — wysyła pliki po kolei, przy odmowie R2 rzuca; reszta jak w usunZdjecie()
 * @returns {Promise<0 | 1>} kod wyjścia: 1, gdy to nie JPG, zdjęcia nie ma w bazie albo w images/ nie ma żadnego z plików; 0 poza tym
 */
export async function podmienPlik(db, nazwaPliku, { plikiZFolderu, pobierzWymiary, pobierzExifZPary, przygotujDoWgrania, pobierzKlienta, zapytaj, wgrajDoR2, eksportujJson }) {
  // Bez tego skrypt odesłałby do zwykłego "npm run sync-images", które PNG pomija.
  if (!czyJpg(nazwaPliku)) {
    console.error(`❌ "${nazwaPliku}" to nie JPG — do R2 wysyłamy tylko JPG. Wyeksportuj zdjęcie jako JPG.`);
    return 1;
  }

  // Wiersz szukamy po nazwie bez względu na zapis polskich liter (NFC/NFD) i wielkość liter (.JPG a .jpg); dalej bierzemy nazwę z bazy, nie z argumentu.
  const wiersz = wierszPoNazwie(db.prepare('SELECT * FROM zdjecia').all(), nazwaPliku);

  if (!wiersz) {
    console.error(`❌ "${nazwaPliku}" nie ma jeszcze w bazie — dodaj je zwykłym "npm run sync-images".`);
    return 1;
  }

  // "po" leży w images/ pod nazwą z dysku (może być w innym zapisie polskich liter albo wielkości liter, np. .JPG, niż w bazie), "przed" szuka wybierzPlikPrzed() w tej samej liście.
  const plikPo = plikWFolderze(wiersz.nazwa_pliku, plikiZFolderu);
  const sciezkaPo = `${IMAGES_DIR}/${plikPo ?? wiersz.nazwa_pliku}`;
  const nazwaPrzed = wybierzPlikPrzed(wiersz.nazwa_pliku, plikiZFolderu);
  const sciezkaPrzed = `${IMAGES_DIR}/${nazwaPrzed}`;
  const maPo = plikPo !== null;
  const maPrzed = plikiZFolderu.includes(nazwaPrzed);

  if (!maPo && !maPrzed) {
    console.error(`❌ Brak lokalnie "${nazwaPliku}" i "${nazwaPrzed}" w ${IMAGES_DIR}/ — nie ma czego wgrać.`);
    return 1;
  }

  console.log(`🔄 Podmiana dla: ${nazwaPliku}`);
  if (maPo) console.log('   "po" znaleziono lokalnie — nadpisze wersję w R2.');
  if (maPrzed) {
    console.log(`   "przed" znaleziono lokalnie — ${wiersz.r2_klucz_przed ? 'nadpisze wersję w R2.' : 'doda nową wersję "przed".'}`);
  }

  const kluczPo = wiersz.r2_klucz ?? `zdjecia/${wiersz.nazwa_pliku}`;
  const kluczPrzed = maPrzed ? (wiersz.r2_klucz_przed ?? `zdjecia/${nazwaPrzed}`) : wiersz.r2_klucz_przed;

  // Najpierw wszystko lokalnie (wymiary, EXIF, czyszczenie i porównanie pikseli, znak wodny) —
  // błąd pliku wyjdzie tu, zanim cokolwiek trafi do R2.
  // Wymiary (szerokość/wysokość w galeria.json) opisują "po" — zmieniają się tylko,
  // gdy naprawdę podmieniamy "po".
  const wymiary = maPo ? await pobierzWymiary(sciezkaPo) : { szerokosc: wiersz.szerokosc, wysokosc: wiersz.wysokosc };
  const exif = await pobierzExifZPary(maPrzed ? sciezkaPrzed : null, maPo ? sciezkaPo : null);
  const pliki = [
    ...(maPo ? await przygotujDoWgrania(sciezkaPo, kluczPo, 'po') : []),
    ...(maPrzed ? await przygotujDoWgrania(sciezkaPrzed, kluczPrzed, 'przed') : []),
  ];

  pobierzKlienta(); // klucze R2 sprawdzone, zanim zapytamy o potwierdzenie
  const potwierdzenie = await zapytaj('   Wgrać do R2 i zaktualizować bazę? (tak/nie): ');
  if (potwierdzenie.toLowerCase() !== 'tak') {
    console.log('   Anulowano — nic nie zmieniono.\n');
    return 0;
  }

  console.log('   ⬆️  Wgrywanie do R2 (oryginał + wersja ze znakiem)...');
  await wgrajDoR2(pliki);

  // Dane z aparatu: puste pole w nowym pliku (np. "po" z Photoshopa bez EXIF-u)
  // nie kasuje tego, co już jest zapisane (zapiszPodmianeWBazie).
  zapiszPodmianeWBazie(db, {
    nazwaPrzed: maPrzed ? nazwaPrzed : wiersz.nazwa_pliku_przed,
    kluczPo,
    kluczPrzed,
    wymiary,
    exif,
    id: wiersz.id,
  });

  await eksportujJson(db);
  console.log(`   ✅ Zaktualizowano "${nazwaPliku}".\n`);
  return 0;
}
