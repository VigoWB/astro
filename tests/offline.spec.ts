import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { test, expect, podstawAtrapeTurnstile, STRONA_POZA_PAMIECIA } from './pomocnicze';

// Tryb offline (public/sw.js). Zwykłe "offline" Playwrighta (context.setOffline) nie odcina
// zapytań, które wysyła sam service worker, więc sieć odcinamy (albo podmieniamy) przez context.route —
// ono przechwytuje też zapytania workera, a page.route ich nie widzi.
test('offline: odwiedzona strona działa bez sieci (także pod adresem z parametrem), a nieodwiedzona pokazuje stronę "Jesteś offline"', async ({ page, context }) => {
	await page.goto('/');
	// Worker instaluje się po "load" i zapisuje strony z listy w sw.js.
	await expect
		.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active)), {
			message: 'Service worker się nie zainstalował',
		})
		.toBe(true);
	// Po przeładowaniu worker obsługuje stronę — odwiedzona teraz galeria zapisuje się razem ze stylami i skryptami.
	await page.reload();
	await page.goto('/galeria/');
	// Strony testowej STRONA_POZA_PAMIECIA (jest tylko w dist-testy/, scripts/build-testowy.mjs) nie ma na liście w sw.js,
	// więc do pamięci trafia tylko przez tę wizytę z parametrem (tak przychodzą wejścia z Facebooka).
	// Kopia ma się zapisać pod adresem bez części po "?".
	await page.goto(`${STRONA_POZA_PAMIECIA}?fbclid=test-online`);

	await context.route('**/*', (route) => route.abort('internetdisconnected'));

	// Adres z innym parametrem niż online: strona główna jest w pamięci, więc nie może wyjść "Jesteś offline".
	await page.goto('/?fbclid=test-offline');
	await expect(page.getByRole('heading', { name: 'Retusz zdjęć produktowych · Poznań', level: 1 })).toBeVisible();

	// Dowód, że kopia z wizyty z parametrem leży pod adresem bez "?".
	await page.goto(STRONA_POZA_PAMIECIA);
	await expect(page.getByRole('heading', { name: 'Strona spoza pamięci', level: 1 })).toBeVisible();

	await page.goto('/galeria/');
	await expect(page.getByRole('heading', { name: 'Galeria', level: 1 })).toBeVisible();
	// Style są z pamięci (bez nich podgląd zdjęcia byłby widoczny od razu), skrypty też (otwiera się po kliknięciu).
	const podglad = page.getByRole('dialog', { name: 'Podgląd zdjęcia' });
	await expect(podglad).toBeHidden();
	await page.getByTestId('gallery-item').first().click();
	await expect(podglad).toBeVisible();

	// Strona, której nie ma w pamięci: zamiast błędu przeglądarki — nasza strona offline.
	await page.goto('/strona-ktorej-nie-ma-w-pamieci/');
	await expect(page.getByRole('heading', { name: 'Jesteś offline' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Wróć na stronę główną' })).toBeVisible();
	await expect(page.locator('head meta[name="robots"][content="noindex"]')).toHaveCount(1);
});

// --- Strategia workera: strony HTML najpierw z sieci, z limitem czasu (LIMIT_SIECI_MS = 4 s w sw.js) ---
// Pułapka 5 w AGENTS.md: przy kopii z pamięci na pierwszym miejscu odwiedzający po deployu widzieliby starą treść.
// Test „odwiedzona strona działa offline” wyżej przechodzi przy obu strategiach, więc te trzy sprawdzają ją wprost.

// Strona pod kontrolą workera: worker instaluje się po „load” (zapisuje /faq/ i resztę listy z sw.js),
// po przeładowaniu obsługuje już wszystkie zapytania strony.
async function uruchomPodWorkerem(page: Page) {
	await page.goto('/');
	await expect
		.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active)), {
			message: 'Service worker się nie zainstalował',
		})
		.toBe(true);
	await page.reload();
	await expect
		.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
			message: 'Po przeładowaniu strona nie jest pod kontrolą service workera',
		})
		.toBe(true);
}

// Czeka podaną liczbę ms albo do zamknięcia kontekstu — zamknięcie po zakończeniu testu przerywa
// czekającą obsługę trasy, więc nie zostaje po niej timer ani błąd.
function odczekaj(context: BrowserContext, ms: number): Promise<void> {
	return new Promise((gotowe) => {
		const licznik = setTimeout(gotowe, ms);
		context.once('close', () => {
			clearTimeout(licznik);
			gotowe();
		});
	});
}

test('service worker: strony HTML najpierw z sieci — po deployu widać świeżą wersję, a nie kopię z pamięci', async ({ page, context }) => {
	await uruchomPodWorkerem(page);

	// „Deploy”: sieć oddaje /faq/ z dopiskiem w nagłówku. Kopia zapisana przy instalacji workera go nie ma.
	await context.route('**/faq/', async (route) => {
		const odpowiedz = await route.fetch();
		const html = (await odpowiedz.text()).replace(/(<h1\b[^>]*>[\s\S]*?)(<\/h1>)/, '$1 (świeża wersja)$2');
		await route.fulfill({ status: odpowiedz.status(), contentType: 'text/html; charset=utf-8', body: html });
	});

	await page.goto('/faq/');
	await expect(
		page.getByRole('heading', { level: 1 }),
		'Widać kopię z pamięci zamiast odpowiedzi z sieci — worker obsługuje strony HTML najpierw z pamięci (sw.js, obsluzNawigacje)'
	).toContainText('(świeża wersja)');
});

test('service worker: sieć milczy dłużej niż limit — worker pokazuje kopię z pamięci, zamiast czekać na sieć', async ({ page, context }) => {
	test.setTimeout(60_000);
	await uruchomPodWorkerem(page);

	// Limit czekania na sieć czytamy z public/sw.js (LIMIT_SIECI_MS), żeby zmiana limitu nie wymagała zmiany testu.
	const limitSieciMs = Number(readFileSync(join(process.cwd(), 'public', 'sw.js'), 'utf8').match(/const LIMIT_SIECI_MS = (\d+);/)?.[1]);
	expect(limitSieciMs, 'Nie znalazłem `const LIMIT_SIECI_MS = <liczba>;` w public/sw.js — czy ktoś przemianował stałą? Popraw wyrażenie w tym teście').toBeGreaterThan(0);

	// Sieć zawiesza się na 15 s. Worker ma czekać na nią tylko limit (LIMIT_SIECI_MS, dziś 4 s), potem oddać zapisaną kopię /faq/.
	await context.route('**/faq/', async (route) => {
		await odczekaj(context, 15_000);
		await route.continue().catch(() => {});
	});

	const start = Date.now();
	await page.goto('/faq/');
	// Ma być treść /faq/ z pamięci, a nie strona „Jesteś offline” (ona też ma nagłówek h1).
	await expect(page.getByRole('heading', { level: 1, name: 'Najczęstsze pytania' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Jesteś offline' })).toHaveCount(0);
	const czas = Date.now() - start;

	// Progi liczone z limitu, z zapasem na wolne CI: dolny (limit − 500 ms) odróżnia „worker czekał na sieć” od „oddał kopię
	// od razu”, górny (limit + 5000 ms) — „oddał kopię po limicie” od „czekał, aż sieć odpowie po 15 s”.
	const dolnyProgMs = limitSieciMs - 500;
	const gornyProgMs = limitSieciMs + 5000;
	expect(czas, `Strona pojawiła się po ${czas} ms — worker nie czekał na sieć (kopia z pamięci od razu zamiast najpierw sieć)`).toBeGreaterThanOrEqual(dolnyProgMs);
	expect(czas, `Strona pojawiła się po ${czas} ms — worker czekał na zawieszoną sieć zamiast po limicie (LIMIT_SIECI_MS w sw.js) oddać kopię`).toBeLessThanOrEqual(gornyProgMs);
});

test('service worker: sieć wolna, a strony nie ma w pamięci — czeka na sieć, zamiast pokazywać „Jesteś offline”', async ({ page, context }) => {
	test.setTimeout(60_000);
	await uruchomPodWorkerem(page);

	// STRONA_POZA_PAMIECIA (strona tylko z buildu testowego) nie ma w sw.js, więc nie jest w pamięci — ten test nie może
	// jej wcześniej odwiedzić.
	await context.route(`**${STRONA_POZA_PAMIECIA}`, async (route) => {
		await odczekaj(context, 6_000);
		await route.continue().catch(() => {});
	});

	await page.goto(STRONA_POZA_PAMIECIA);
	await expect(page.getByRole('heading', { level: 1, name: 'Strona spoza pamięci' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Jesteś offline' })).toHaveCount(0);
});

// Link „Zapytaj o podobny retusz” prowadzi na /kontakt/?zdjecie=<opis>. Worker zapisuje i szuka kopii strony pod adresem
// bez części po „?” (obsluzNawigacje w sw.js), a skrypt formularza czyta parametr z paska adresu — więc pole „Wiadomość”
// ma tekst z parametru także bez sieci, a w pamięci nie ląduje osobna kopia dla każdego zdjęcia.
test('offline: /kontakt/ z parametrem ?zdjecie= otwiera się z pamięci, a pole wiadomości ma tekst z parametru', async ({ page, context }) => {
	await podstawAtrapeTurnstile(page);
	await uruchomPodWorkerem(page);

	// Wizyta online pod adresem z parametrem: worker zapisuje stronę i jej skrypty (kopia bez „?”).
	await page.goto('/kontakt/?zdjecie=Online');
	await expect(page.getByTestId('contact-message')).toHaveValue('Interesuje mnie retusz podobny do: Online\n\n');
	const zapisaneAdresy = await page.evaluate(async () => {
		const adresy: string[] = [];
		for (const nazwa of await caches.keys()) {
			for (const zapytanie of await (await caches.open(nazwa)).keys()) adresy.push(zapytanie.url);
		}
		return adresy;
	});
	expect(
		zapisaneAdresy.filter((adres) => adres.includes('zdjecie')),
		'Worker zapisał kopię strony pod adresem z ?zdjecie= (sw.js, obsluzNawigacje: klucz bez „?”)'
	).toEqual([]);
	expect(zapisaneAdresy.some((adres) => new URL(adres).pathname === '/kontakt/'), 'Strony /kontakt/ nie ma w pamięci workera').toBe(true);

	await context.route('**/*', (route) => route.abort('internetdisconnected'));

	// Inny parametr niż online: strona kontaktu jest w pamięci, więc nie może wyjść „Jesteś offline”.
	await page.goto('/kontakt/?zdjecie=Test');
	await expect(page.getByRole('heading', { name: 'Kontakt', level: 1 })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Jesteś offline' })).toHaveCount(0);
	// Skrypt formularza też jest z pamięci i czyta parametr z paska adresu.
	await expect(page.getByTestId('contact-message')).toHaveValue('Interesuje mnie retusz podobny do: Test\n\n');
});

// Online produkcja przekierowuje /galeria na /galeria/ (kod 308), ale offline nie ma kogo zapytać o przekierowanie:
// worker sam szuka kopii pod adresem z ukośnikiem na końcu (obsluzNawigacje w sw.js).
test('offline: adres /galeria bez ukośnika na końcu otwiera zapisaną kopię /galeria/, a nie stronę „Jesteś offline”', async ({ page, context }) => {
	await uruchomPodWorkerem(page);
	// /galeria/ jest na liście POZOSTALE w sw.js, więc worker zapisał ją przy instalacji — tej wizyty test nie powtarza.

	await context.route('**/*', (route) => route.abort('internetdisconnected'));

	await page.goto('/galeria');
	await expect(
		page.getByRole('heading', { name: 'Galeria', level: 1 }),
		'Adres /galeria (bez ukośnika) offline nie korzysta z kopii /galeria/ — sw.js, obsluzNawigacje szuka kopii tylko pod dokładnym adresem'
	).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Jesteś offline' })).toHaveCount(0);
});

// Serwer odpowiada błędem (5xx), choć sieć działa: gdy strona jest w pamięci, worker oddaje kopię; gdy jej nie ma,
// oddaje odpowiedź serwera (nie „Jesteś offline” — sieć przecież jest). 404 i inne statusy idą z sieci bez zmian.
test('service worker: serwer odpowiada błędem 5xx — strona z pamięci pokazuje kopię, a strona spoza pamięci odpowiedź serwera', async ({ page, context }) => {
	await uruchomPodWorkerem(page);

	const awaria = '<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>Awaria serwera</title></head><body><h1>Awaria serwera</h1></body></html>';
	// STRONA_POZA_PAMIECIA nie ma na liście w sw.js i ten test nie może jej wcześniej odwiedzić — inaczej byłaby w pamięci.
	for (const wzorzec of ['**/faq/', `**${STRONA_POZA_PAMIECIA}`]) {
		await context.route(wzorzec, (route) => route.fulfill({ status: 503, contentType: 'text/html; charset=utf-8', body: awaria }));
	}

	// /faq/ jest w pamięci (zapisana przy instalacji workera): przy 503 ma być kopia, a nie strona błędu.
	await page.goto('/faq/');
	await expect(
		page.getByRole('heading', { level: 1, name: 'Najczęstsze pytania' }),
		'Serwer odpowiedział 503, a worker oddał stronę błędu zamiast zapisanej kopii /faq/ (sw.js, obsluzNawigacje)'
	).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Awaria serwera' })).toHaveCount(0);

	// Bez kopii w pamięci przeglądarka dostaje odpowiedź serwera: sieć działa, więc „Jesteś offline” byłoby nieprawdą.
	await page.goto(STRONA_POZA_PAMIECIA);
	await expect(
		page.getByRole('heading', { level: 1, name: 'Awaria serwera' }),
		'Serwer odpowiedział 503, a strony nie ma w pamięci — worker ma oddać odpowiedź serwera, nie stronę „Jesteś offline” (sw.js, obsluzNawigacje)'
	).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Jesteś offline' })).toHaveCount(0);
});
