// @ts-check
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { loadEnv } from 'vite';

import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';

// Astro nie udostępnia zmiennych z pliku .env wewnątrz astro.config.mjs,
// więc wczytujemy je ręcznie. Chodzi o PUBLIC_R2_URL — adres, pod którym
// leżą zdjęcia. Astro musi znać ten adres, żeby pozwolić sobie pobierać
// stamtąd zdjęcia i robić z nich miniatury podczas budowania strony.
// Gdy zmienisz adres (np. na własną subdomenę), w kodzie nic nie trzeba poprawiać —
// nową wartość PUBLIC_R2_URL wpisuje się w .env, w zmiennych Cloudflare Pages,
// w sekrecie GitHub Actions i w sekrecie Dependabota.
const env = loadEnv(process.env.NODE_ENV ?? 'production', process.cwd(), '');
// Literówka w adresie (np. brak "https://") nie może wywalać całego configu
// tajemniczym "Invalid URL" — czytelny komunikat daje sprawdzZmienneSrodowiskowe().
// Przyjmujemy tylko http: i https: z niepustym hostem: `new URL()` parsuje też np. "localhost:4324"
// (protokół "localhost:", pusty host), a remotePatterns dostałoby wtedy pusty host.
// http: zostaje, bo build testowy używa atrapy R2 pod http://127.0.0.1:4324.
// Wyeksportowana tylko dla testu (tests/jednostkowe/konfiguracja.test.ts).
/** @param {string | undefined} tekst */
export function odczytajAdres(tekst) {
  if (!tekst) return null;
  try {
    const adres = new URL(tekst);
    const protokolOk = adres.protocol === 'http:' || adres.protocol === 'https:';
    return protokolOk && adres.hostname ? adres : null;
  } catch {
    return null;
  }
}
const adresZdjec = odczytajAdres(env.PUBLIC_R2_URL);

// --- Sprawdzanie zmiennych środowiskowych (jedno miejsce dla całego builda) ---
// Dwie grupy:
// - WYMAGANE: bez nich strona nie ma sensu, build się zatrzymuje z czytelnym błędem.
// - ZALECANE: strona i tak się zbuduje, ale dana funkcja się wyłączy — w logu
//   builda pojawia się wyraźne ostrzeżenie, żeby to było widać od razu, a nie
//   dopiero gdy ktoś zauważy, że formularz nie działa albo nie ma ochrony
//   przed spamem.
//
// Dopisując w przyszłości kolejny sekret: dodaj go do jednej z list poniżej
// (albo zostaw poza nimi, jeśli ma być w pełni opcjonalny, jak dziś
// PUBLIC_CF_BEACON_TOKEN) — więcej nigdzie w tym pliku nic nie trzeba ruszać.
//
// Sprawdzanie odpalamy dopiero z hooka "astro:build:start" / "astro:server:start",
// NIE bezpośrednio tutaj w kodzie modułu — inaczej `npm run check` (krok
// "Type check" w CI, celowo uruchamiany bez żadnych zmiennych środowiskowych)
// wywalałby się przy każdym uruchomieniu, mimo że nie robi żadnego builda.
const WYMAGANE_ZMIENNE = [
  {
    klucz: 'PUBLIC_R2_URL',
    powod: 'bez niej strona nie wie, skąd pobierać zdjęcia — galeria nie może powstać',
  },
];

const ZALECANE_ZMIENNE = [
  {
    klucz: 'PUBLIC_FORMSPREE_ID',
    powod: 'formularz kontaktowy nie wyśle żadnej wiadomości',
  },
  {
    klucz: 'PUBLIC_TURNSTILE_SITE_KEY',
    powod: 'formularz zostaje bez ochrony przed spamem (Turnstile)',
  },
];

/** @param {import('astro').AstroIntegrationLogger} logger */
function sprawdzZmienneSrodowiskowe(logger) {
  const brakujaceWymagane = WYMAGANE_ZMIENNE.filter(({ klucz }) => !env[klucz]);
  if (brakujaceWymagane.length > 0) {
    const lista = brakujaceWymagane.map(({ klucz, powod }) => `  - ${klucz}: ${powod}`).join('\n');
    throw new Error(
      `Brak wymaganych zmiennych środowiskowych:\n${lista}\n\nUstaw je w pliku .env (lokalnie) oraz w ustawieniach Cloudflare Pages (produkcja). Zob. .env.example.\nJeśli jesteś wykonawcą (Claude Code, OpenCode): nie uruchamiaj prawdziwego buildu — użyj \`npm run build:testy\` (dane testowe i atrapa R2, bez \`.env\`).`
    );
  }

  if (env.PUBLIC_R2_URL && !adresZdjec) {
    throw new Error(
      `PUBLIC_R2_URL ma niepoprawną wartość: "${env.PUBLIC_R2_URL}". Adres musi zaczynać się od https:// (np. https://pub-xxxx.r2.dev). Zob. .env.example.`
    );
  }

  for (const { klucz, powod } of ZALECANE_ZMIENNE) {
    if (!env[klucz]) {
      logger.warn(`Brak zmiennej ${klucz} — ${powod}. Zob. .env.example.`);
    }
  }
}

// Integracja bez własnej logiki budowania — służy tylko do odpalenia
// sprawdzZmienneSrodowiskowe() we właściwym momencie (patrz komentarz wyżej).
const walidacjaZmiennychSrodowiskowych = {
  name: 'walidacja-zmiennych-srodowiskowych',
  hooks: {
    /** @param {import('astro').HookParameters<'astro:build:start'>} params */
    'astro:build:start': ({ logger }) => sprawdzZmienneSrodowiskowe(logger),
    /** @param {import('astro').HookParameters<'astro:server:start'>} params */
    'astro:server:start': ({ logger }) => sprawdzZmienneSrodowiskowe(logger),
  },
};

// --- Folder z gotową stroną ---
// Zwykle dist/, a przy buildzie na danych testowych dist-testy/ (scripts/build-testowy.mjs).
// Odczytany z konfiguracji Astro, żeby sitemapa czytała strony z tego samego buildu.
let katalogWyjsciowy = join(process.cwd(), 'dist');
const zapamietajKatalogWyjsciowy = {
  name: 'katalog-wyjsciowy',
  hooks: {
    /** @param {import('astro').HookParameters<'astro:config:done'>} params */
    'astro:config:done': ({ config }) => {
      katalogWyjsciowy = fileURLToPath(config.outDir);
    },
  },
};

// --- Zdjęcia w sitemapie (image:image) dla Google Grafika ---
// Sitemapa powstaje PO zbudowaniu stron (hook astro:build:done), więc
// dist/galeria/index.html już istnieje. Zamiast drugi raz liczyć zmniejszone
// wersje zdjęć (adresy /_astro/ są haszowane, nieprzewidywalne z góry),
// czytamy gotowe dane ImageGallery (Schema.org), które galeria.astro już
// zapisało w tej stronie — te same zmniejszone wersje 1920 px, co
// w lightboxie. Żadnych adresów R2 w sitemapie.
async function obrazyGaleriiDlaSitemapy() {
  const sciezkaHtml = join(katalogWyjsciowy, 'galeria', 'index.html');

  let html;
  try {
    html = await readFile(sciezkaHtml, 'utf8');
  } catch {
    console.warn(`⚠️  sitemap: nie znaleziono ${sciezkaHtml} — sitemapa powstanie bez zdjęć galerii.`);
    return [];
  }

  const bloki = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  const galeria = bloki
    .map(([, tresc]) => {
      try {
        return JSON.parse(tresc);
      } catch {
        return null;
      }
    })
    .find((dane) => dane?.['@type'] === 'ImageGallery');

  if (!galeria?.image?.length) {
    console.warn(`⚠️  sitemap: nie znaleziono danych ImageGallery w ${sciezkaHtml} — sitemapa powstanie bez zdjęć galerii.`);
    return [];
  }

  return galeria.image.map(
    (/** @type {{ contentUrl: string; name?: string }} */ obraz) => ({
      url: obraz.contentUrl,
      ...(obraz.name ? { caption: obraz.name } : {}),
    })
  );
}

// Strony-szkice, których jeszcze nie pokazujemy (mają też noindex i nie ma do nich linków):
// nie trafiają do sitemapy. Strona gotowa = usuń ją z tej listy (.claude/rules/przepisy.md, „Ukryta podstrona”).
export const STRONY_POZA_SITEMAPA = ['/oferta/'];

export default defineConfig({
  site: 'https://balansbieli.pl',
  base: '/',
  integrations: [
    walidacjaZmiennychSrodowiskowych,
    zapamietajKatalogWyjsciowy,
    sitemap({
      filter: (strona) => !STRONY_POZA_SITEMAPA.includes(new URL(strona).pathname),
      // Dokładamy zdjęcia (image:image) tylko do wpisu /galeria, reszta
      // stron wraca bez zmian.
      serialize: async (item) => {
        const sciezka = new URL(item.url).pathname.replace(/\/+$/, '');
        if (sciezka === '/galeria') {
          const obrazy = await obrazyGaleriiDlaSitemapy();
          if (obrazy.length > 0) {
            // @astrojs/sitemap nie ma pola "img" w swoich typach, choć
            // biblioteka `sitemap`, z której korzysta, w pełni je obsługuje
            // (generuje <image:image> w XML) — stąd rzutowanie typu.
            return /** @type {import('@astrojs/sitemap').SitemapItem} */ ({
              ...item,
              img: obrazy,
            });
          }
        }
        return item;
      },
    }),
  ],
  output: 'static',
  // Content-Security-Policy (public/_headers) wpuszcza tylko skrypty i style
  // z plików, a nie wklejone prosto w HTML. Astro domyślnie wkleja małe
  // arkusze stylów do <style> w HTML — tu każemy mu zawsze robić z nich
  // osobne pliki w /_astro/.
  build: {
    inlineStylesheets: 'never',
  },
  image: {
    remotePatterns: adresZdjec
      ? [
          {
            protocol: adresZdjec.protocol.replace(':', ''),
            hostname: adresZdjec.hostname,
            ...(adresZdjec.port ? { port: adresZdjec.port } : {}),
          },
        ]
      : [],
  },
  vite: {
    plugins: [
      tailwindcss(),
    ],
    build: {
      // To samo dla skryptów: Astro wkleja do HTML każdy <script> mniejszy
      // niż ten limit (domyślnie 4 KB), a CSP by go zablokowała. 0 = nigdy
      // nie wklejaj — każdy skrypt, czcionka i obrazek trafia do osobnego
      // pliku w /_astro/ (żadnych adresów data:). Nie zmieniaj bez
      // poprawienia Content-Security-Policy w public/_headers.
      assetsInlineLimit: 0,
    },
  }
});