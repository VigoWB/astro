// Service worker — tryb offline dla portfolio.
//
// Co robi:
// - przy instalacji zapisuje w pamięci przeglądarki podstrony, stronę offline,
//   favicon, manifest i czcionki;
// - strony HTML pobiera najpierw z sieci (świeża treść po każdym deployu), ale
//   gdy sieć milczy dłużej niż LIMIT_SIECI_MS, pokazuje zapisaną kopię;
// - gdy serwer odpowie błędem (5xx), a strona jest w pamięci, pokazuje zapisaną kopię;
// - bez sieci adres bez ukośnika na końcu (np. /galeria) korzysta z kopii /galeria/;
// - czcionki, ikony, obrazki, style i skrypty: najpierw z pamięci, potem z sieci.
//
// Zmieniasz listę plików albo logikę poniżej? Podbij numer w CACHE_NAME o jeden (aktualny niżej),
// inaczej odwiedzający zostaną przy starej kopii. Dotyczy to też plików bez hasha
// w nazwie (ikony, czcionki, offline.css) — te odświeżają się tylko razem z CACHE_NAME.
//
// Obsługujemy tylko zapytania do naszej domeny, bez plików spod /cdn-cgi/, które dokłada
// tam Cloudflare. Zdjęcia galerii Astro robi przy buildzie do /_astro/, więc strona nie
// pobiera niczego z R2.

const CACHE_NAME = 'foto-v21';
const LIMIT_SIECI_MS = 4000;

const OFFLINE_URL = '/offline.html';

// Bez tych dwóch plików strona offline nie ma sensu — jeśli któryś się nie pobierze,
// instalacja kończy się błędem, a przeglądarka zostaje przy poprzedniej wersji.
const WAZNE = [OFFLINE_URL, '/offline.css'];

// Reszta zapisuje się „na ile się uda": jeden brakujący plik nie blokuje instalacji.
// Adresy podstron są takie, jak serwuje je Cloudflare Pages (z ukośnikiem na końcu);
// wpisy typu "/galeria/index.html" to tylko przekierowania, więc ich nie ma.
// Offline w pełni działają tylko strony odwiedzone wcześniej (decyzja Wiktora 1.12).
// Przy instalacji zapisujemy sam HTML podstron z tej listy, bez ich plików z /_astro/
// (zdjęcia, style, skrypty) — te trafiają do pamięci dopiero przy wizycie na stronie.
// Nieodwiedzona podstrona otworzy się offline bez części zdjęć, stylów albo skryptów.
// „Odwiedzona” znaczy: otwarta, gdy worker już działał. Przy pierwszym wejściu worker przejmuje
// stronę dopiero po jej wczytaniu, więc plików z /_astro/ pobranych wcześniej (style, skrypty,
// zdjęcia z góry strony) nie zapisuje. Offline zaraz potem są one dostępne tylko dopóty, dopóki
// przeglądarka trzyma je w zwykłej pamięci (HTTP).
//
// Nie ma tu plików, których strona nie wyświetla: og-default.jpg czytają roboty, a ikony PNG
// są potrzebne przy dodawaniu strony do ekranu głównego, czyli z siecią. Każdy odwiedzający
// pobierałby je na zapas (ok. 85 KB).
const POZOSTALE = [
  '/',
  '/galeria/',
  '/kontakt/',
  '/faq/',
  '/o-mnie/',
  '/polityka-prywatnosci/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/fonts/noto-sans-latin.woff2',
  '/fonts/noto-sans-polskie-znaki.woff2',
];

const TYPY_DO_ZAPISU = new Set(['image', 'style', 'script', 'font']);

// Odpowiedź, która przyszła po przekierowaniu (Cloudflare Pages zamienia
// /offline.html na /offline), nie może być oddana jako odpowiedź na nawigację —
// Chrome zgłasza wtedy błąd i pokazuje własną stronę „brak połączenia".
// Dlatego do pamięci trafia czysta kopia, bez śladu przekierowania.
async function bezPrzekierowania(odpowiedz) {
  if (!odpowiedz.redirected) return odpowiedz;
  return new Response(await odpowiedz.blob(), {
    status: odpowiedz.status,
    statusText: odpowiedz.statusText,
    headers: odpowiedz.headers,
  });
}

async function zapiszWCache(cache, adres) {
  const odpowiedz = await fetch(adres, { cache: 'reload' });
  if (odpowiedz.status !== 200) throw new Error(`${adres}: status ${odpowiedz.status}`);
  await cache.put(adres, await bezPrzekierowania(odpowiedz));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(WAZNE.map((adres) => zapiszWCache(cache, adres)));
      await Promise.allSettled(POZOSTALE.map((adres) => zapiszWCache(cache, adres)));
    })()
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Usuwamy stare cache'y przy nowej wersji
  event.waitUntil(
    caches
      .keys()
      .then((nazwy) =>
        Promise.all(nazwy.filter((nazwa) => nazwa !== CACHE_NAME).map((nazwa) => caches.delete(nazwa)))
      )
      .then(() => self.clients.claim())
  );
});

// Strony HTML: najpierw sieć (po deployu ma być świeża treść), ale z limitem czasu.
// Bez limitu przy słabym zasięgu przeglądarka czeka na sieć nawet kilka minut,
// choć zapisana kopia leży gotowa.
async function obsluzNawigacje(event) {
  const { request } = event;

  // Kopię zapisujemy i szukamy pod adresem bez części po „?”: wejścia z Facebooka
  // i Google mają dopiski typu ?fbclid= albo ?utm_source=, a HTML strony jest ten sam.
  // Do sieci idzie pełny adres (parametr ma dotrzeć do serwera).
  const adres = new URL(request.url);
  adres.search = '';
  const klucz = adres.href;

  // Adres bez ukośnika na końcu (np. /galeria): online Cloudflare Pages przekierowuje go na /galeria/,
  // ale bez sieci nie ma kogo zapytać, więc szukamy też kopii z ukośnikiem. Tylko dla ścieżek, których
  // ostatni fragment nie ma kropki — pliki (np. /offline.html) tak nie działają. Oddajemy samą kopię,
  // bez przekierowania z workera.
  const sciezka = adres.pathname;
  let kluczZUkosnikiem = null;
  if (!sciezka.endsWith('/') && !sciezka.slice(sciezka.lastIndexOf('/') + 1).includes('.')) {
    adres.pathname = `${sciezka}/`;
    kluczZUkosnikiem = adres.href;
  }

  const siec = fetch(request);

  // Zapis kopii po odpowiedzi sieci. event.waitUntil wołamy tu, od razu — zanim funkcja pierwszy raz
  // na cokolwiek poczeka: gdy sieć jest wolniejsza niż LIMIT_SIECI_MS, przeglądarka dostaje kopię
  // z pamięci i kończy obsługę zdarzenia, a spóźnione waitUntil rzuca wtedy InvalidStateError.
  // Obietnica kończy się po zapisie kopii, a bez błędu, gdy sieć zawiedzie albo status ≠ 200
  // (błąd sieci obsługujemy niżej). Błąd samego zapisu (np. brak miejsca) nie jest połykany:
  // zostaje w konsoli, jak dotąd.
  const zapisKopii = siec.then(
    (odpowiedz) => {
      // Tylko poprawna odpowiedź zastępuje kopię — strona błędu (404/500) jej nie nadpisze.
      if (odpowiedz.status !== 200) return;
      // clone() od razu w pierwszym .then, a nie po await caches.open(...): inaczej przeglądarka
      // może już czytać treść odpowiedzi i clone() rzuci „body already used”.
      const kopia = odpowiedz.clone();
      return caches.open(CACHE_NAME).then((cache) => cache.put(klucz, kopia));
    },
    () => {} // błąd sieci obsługujemy niżej
  );
  event.waitUntil(zapisKopii);

  const zapisana = async () => (await caches.match(klucz)) || (kluczZUkosnikiem && (await caches.match(kluczZUkosnikiem)));

  try {
    const zwloka = new Promise((resolve) => setTimeout(resolve, LIMIT_SIECI_MS, null));
    const wynik = await Promise.race([siec, zwloka]);
    if (wynik) {
      // Błąd serwera (5xx) nie zastępuje strony z pamięci; bez kopii oddajemy odpowiedź serwera.
      // Inne statusy (np. 404) idą z sieci — usunięta strona ma pokazać 404, nie starą kopię.
      if (wynik.status >= 500) return (await zapisana()) || wynik;
      return wynik;
    }
    // Sieć zwleka: jest kopia — pokazujemy ją od razu; nie ma — czekamy dalej na sieć.
    return (await zapisana()) || (await siec);
  } catch {
    return (await zapisana()) || (await caches.match(OFFLINE_URL)) || Response.error();
  }
}

// Pozostałe zasoby (pliki z hashem w /_astro/, czcionki, ikony): najpierw pamięć,
// bo pod tym samym adresem mają tę samą treść.
async function obsluzZasob(event) {
  const { request } = event;

  const zapisana = await caches.match(request);
  if (zapisana) return zapisana;

  try {
    const odpowiedz = await fetch(request);
    if (odpowiedz.status === 200 && TYPY_DO_ZAPISU.has(request.destination)) {
      const kopia = odpowiedz.clone();
      event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, kopia)));
    }
    return odpowiedz;
  } catch {
    return new Response('Offline', { status: 503 });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Wysyłka formularza, Turnstile, analityka i inne domeny — zostają przy przeglądarce.
  if (request.method !== 'GET') return;
  const adres = new URL(request.url);
  if (adres.origin !== location.origin) return;

  // Pliki spod /cdn-cgi/ dokłada na naszej domenie sam Cloudflare (np. skrypt, który odkodowuje adres e-mail,
  // albo wykrywanie botów). Część nie ma hasha w nazwie, a obsluzZasob bierze pliki najpierw z pamięci, więc
  // stara wersja zostałaby u odwiedzającego aż do zmiany CACHE_NAME. Nawigacje pod /cdn-cgi/ (link z ukrytym
  // adresem e-mail) obsługujemy dalej: bez sieci pokazują stronę offline, a nie błąd przeglądarki.
  if (request.mode !== 'navigate' && adres.pathname.startsWith('/cdn-cgi/')) return;

  event.respondWith(request.mode === 'navigate' ? obsluzNawigacje(event) : obsluzZasob(event));
});
