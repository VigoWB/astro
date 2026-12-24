import type { Page } from '@playwright/test';
import {
	test,
	expect,
	ADRES_STATYSTYK,
	STRONY,
	podstawAtrapeTurnstile,
	poczekajNaTokenTurnstile,
	sprawdzIdFormspree,
	wypelnijFormularz,
} from './pomocnicze';
import { czyNaglowekCsp, wczytajNaglowki } from './naglowki';

// Test Content-Security-Policy (CSP).
//
// Serwer podglądu (`astro preview`) nie czyta public/_headers — robi to dopiero
// Cloudflare Pages. Dlatego test sam dokleja do każdej naszej strony HTML nagłówek
// CSP przepisany z public/_headers (pod tą samą nazwą: tryb próbny "-Report-Only"
// albo docelowy, także oba naraz) i zbiera zdarzenia "securitypolicyviolation", które
// przeglądarka wysyła przy każdym naruszeniu — w obu trybach.
//
// Usług Cloudflare test nie woła naprawdę — działa bez sieci. Skrypt i ramkę Turnstile oraz skrypt statystyk
// (Web Analytics) i jego zapytanie podstawiają atrapy z tests/pomocnicze.ts, ale każda idzie spod adresu
// prawdziwej usługi, więc polityka sprawdza script-src, frame-src i connect-src tak, jak na produkcji:
// build testowy ma token statystyk (scripts/build-testowy.mjs), więc skrypt statystyk jest w HTML każdej strony.
// Zasada dla tras w tym pliku: zapytania, których nie podmieniamy, przepuszczamy przez route.fallback(),
// a nie route.continue() — continue() idzie prosto do sieci i omija atrapy z context.route (w tym atrapę statystyk).

declare global {
	interface Window {
		naruszeniaCsp: string[];
		kontrolaCsp: boolean;
	}
}

// Nagłówki CSP z public/_headers, np. { 'Content-Security-Policy': "default-src 'self'; …" }.
// Bierzemy je tylko z reguły /* (cała witryna): CSP pod inną ścieżką dotyczyłoby tylko jej, a test
// nakładający je na każdą stronę uznałby polityki za działającą wszędzie (tests/naglowki.ts czyta plik regułami).
function wczytajPolityki(): Record<string, string> {
	const polityki: Record<string, string> = {};
	for (const regula of wczytajNaglowki()) {
		for (const { nazwa, wartosc } of regula.naglowki) {
			if (!czyNaglowekCsp(nazwa)) continue;
			if (regula.sciezka !== '/*') {
				throw new Error(
					`W public/_headers nagłówek ${nazwa} stoi pod regułą ${regula.sciezka}, a nie pod /* — dotyczyłby tylko tych ścieżek, a reszta witryny zostałaby bez polityki. Przenieś go pod /*.`
				);
			}
			if (nazwa in polityki) {
				throw new Error(`W public/_headers jest więcej niż jedna linijka ${nazwa} — test sprawdza tylko jedną. Rozbuduj tests/csp.spec.ts.`);
			}
			polityki[nazwa] = wartosc;
		}
	}
	if (Object.keys(polityki).length === 0) {
		throw new Error('W public/_headers nie ma nagłówka Content-Security-Policy pod regułą /*.');
	}
	return polityki;
}

const polityki = wczytajPolityki();

// Service worker podawałby strony z pominięciem naszej podmiany nagłówków
// (sam service worker ma osobny test na dole pliku).
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page, baseURL }) => {
	await page.route('**/*', async (route) => {
		const zapytanie = route.request();
		const naszaStrona =
			zapytanie.resourceType() === 'document' && !!baseURL && zapytanie.url().startsWith(baseURL);
		if (!naszaStrona) {
			// fallback(), nie continue(): continue() wysyła zapytanie prosto do sieci, z pominięciem atrap
			// z context.route (statystyki Cloudflare) — a prawdziwej analityki testy nie wołają.
			await route.fallback();
			return;
		}
		const odpowiedz = await route.fetch();
		await route.fulfill({
			response: odpowiedz,
			headers: { ...odpowiedz.headers(), ...polityki },
		});
	});

	await page.addInitScript(() => {
		window.naruszeniaCsp = [];
		window.kontrolaCsp = false;
		document.addEventListener('securitypolicyviolation', (e) => {
			// Zgłoszenie od skryptu kontrolnego (patrz sprawdzBrakNaruszen) — to nie jest prawdziwe naruszenie.
			if (e.target instanceof Element && e.target.hasAttribute('data-kontrola-csp')) {
				window.kontrolaCsp = true;
				return;
			}
			const skad = e.sourceFile ? ` (${e.sourceFile}:${e.lineNumber})` : '';
			window.naruszeniaCsp.push(`${e.effectiveDirective}: ${e.blockedURI || 'kod wklejony w HTML'}${skad} ${e.sample}`.trim());
		});
	});
});

// Sprawdza, że na stronie nie było naruszeń — i że polityka w ogóle na niej działa.
// Najpierw czekamy, aż ucichnie sieć (skrypty ładowane asynchronicznie: Turnstile, statystyki) —
// najwyżej 10 s; gdyby jakaś usługa łączyła się bez przerwy, test idzie dalej zamiast stać.
// Potem wklejamy skrypt kontrolny, który polityka MUSI zgłosić. Zgłoszenia przychodzą po kolei,
// więc gdy dotrze kontrolne, wszystkie wcześniejsze naruszenia są już na liście. Gdyby kontrolne
// nie dotarło, polityka nie została nałożona i pusta lista niczego by nie dowodziła.
async function sprawdzBrakNaruszen(page: Page, gdzie: string) {
	await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
	await page.evaluate(() => {
		const skrypt = document.createElement('script');
		skrypt.setAttribute('data-kontrola-csp', '');
		skrypt.textContent = 'void 0;';
		document.head.append(skrypt);
	});
	await expect
		.poll(() => page.evaluate(() => window.kontrolaCsp), {
			message: `Polityka CSP nie działa na: ${gdzie} — nagłówek z _headers nie został nałożony, test niczego by nie sprawdził`,
		})
		.toBe(true);
	expect(await page.evaluate(() => window.naruszeniaCsp), `Naruszenia CSP: ${gdzie} — patrz public/_headers`).toEqual([]);
}

for (const sciezka of STRONY) {
	test(`CSP: ${sciezka} – brak naruszeń`, async ({ page }) => {
		// Na stronach bez formularza atrapa Turnstile niczego nie zmienia; na /kontakt/ zastępuje prawdziwy
		// widżet (wynik nie zależy od sieci), a jej ramka z domeny Cloudflare sprawdza frame-src.
		await podstawAtrapeTurnstile(page);
		await page.goto(sciezka, { waitUntil: 'load' });
		if (sciezka === '/kontakt/') {
			await expect(
				page.locator('iframe[title="Atrapa Turnstile"]'),
				'Na /kontakt/ nie ma ramki Turnstile (formularz renderuje widżet w #kontakt-turnstile, a atrapa z tests/pomocnicze.ts dokłada tam ramkę) — bez niej test nie sprawdzi frame-src'
			).toHaveCount(1);
		}
		await sprawdzBrakNaruszen(page, sciezka);
	});
}

test('CSP: statystyki Cloudflare (atrapa beacona) – skrypt i wysyłka nie są blokowane', async ({ page }) => {
	// Skrypt statystyk (script-src) i jego zapytanie (connect-src) podstawia atrapa z tests/pomocnicze.ts;
	// zapytanie musi faktycznie wyjść — gdyby polityka zablokowała skrypt, nic by nie wysłał,
	// a pusta lista naruszeń niczego by nie dowodziła.
	const zapytania: string[] = [];
	page.on('request', (zapytanie) => {
		if (zapytanie.url().startsWith(ADRES_STATYSTYK)) zapytania.push(zapytanie.url());
	});

	await page.goto('/', { waitUntil: 'load' });
	await expect
		.poll(() => zapytania, {
			message: `Skrypt statystyk nie wysłał zapytania pod ${ADRES_STATYSTYK} — zablokowała go polityka (script-src: static.cloudflareinsights.com w public/_headers) albo strona nie ma go w HTML (PUBLIC_CF_BEACON_TOKEN w scripts/build-testowy.mjs)`,
			timeout: 10_000,
		})
		.toContain(ADRES_STATYSTYK);

	await sprawdzBrakNaruszen(page, 'statystyki Cloudflare');
});

test('CSP: strona główna – suwak przed-po i lightbox wybranych prac – brak naruszeń', async ({ page }) => {
	await page.goto('/', { waitUntil: 'load' });

	// Pozycję suwaka ustawia skrypt przez element.style.* (AGENTS.md pułapka 7) —
	// to jest tu właśnie sprawdzane.
	const suwak = page.locator('[data-porownanie-suwak]');
	await expect(suwak, 'Dane testowe (tests/dane/galeria.json) mają parę do suwaka — bez niej porównanie na stronie głównej nie jest sprawdzane').toHaveCount(1);
	await suwak.fill('80');

	const karty = page.getByTestId('gallery-item');
	expect(
		await karty.count(),
		'Brak kart zdjęć na stronie głównej — dane testowe (tests/dane/galeria.json) mają zdjęcia wyróżnione, więc sekcja „Wybrane prace” musi je pokazać; bez nich lightbox nie jest sprawdzany'
	).toBeGreaterThan(0);
	await karty.first().click();
	await expect(page.locator('#lightbox-img')).toBeVisible();

	await sprawdzBrakNaruszen(page, 'strona główna z porównaniem i lightboksem');
});

test('CSP: galeria – filtr, "Załaduj więcej", lightbox z "Pokaż przed" i przejściem dalej – brak naruszeń', async ({ page }) => {
	await page.goto('/galeria/', { waitUntil: 'load' });

	const kategoria = page.getByTestId('gallery-filters').getByRole('button').nth(1);
	await expect(
		kategoria,
		'Brak drugiego przycisku filtra w galerii — dane testowe mają więcej niż jedną kategorię, a bez niej filtr nie jest sprawdzany'
	).toHaveCount(1);
	await kategoria.click();
	await page.locator('[data-filter="Wszystkie"]').click();
	// Zmiana filtra idzie płynnym przejściem — nowy stan (i przycisk niżej) jest chwilę po kliknięciu.
	await expect(page.locator('[data-filter="Wszystkie"]')).toHaveAttribute('aria-pressed', 'true');

	const zaladujWiecej = page.getByTestId('load-more-btn');
	await expect(
		zaladujWiecej,
		'Brak widocznego przycisku „Załaduj więcej” — dane testowe mają ponad 8 zdjęć, więc po filtrze „Wszystkie” musi być widoczny; bez niego jego obsługa nie jest sprawdzana'
	).toBeVisible();
	await zaladujWiecej.click();

	const karta = page.getByTestId('gallery-item').first();
	await karta.click();
	await expect(page.locator('#lightbox-img')).toBeVisible();
	await expect(
		karta,
		'Pierwsza karta galerii nie ma wersji „przed” (puste data-przed) — dane testowe mają pierwsze zdjęcie z „przed”; bez niej przełącznik w lightboksie nie jest sprawdzany'
	).toHaveAttribute('data-przed', /.+/);
	const przelacznik = page.getByTestId('lightbox-przelacznik');
	await przelacznik.click();
	await expect(przelacznik).toHaveAttribute('aria-pressed', 'true');
	// Następne zdjęcie (i wczytanie kolejnego z wyprzedzeniem).
	await page.keyboard.press('ArrowRight');

	await sprawdzBrakNaruszen(page, 'galeria z lightboksem');
});

test('CSP: link „Zapytaj o podobny retusz” z lightboxa i strona kontaktu z ?zdjecie= – brak naruszeń', async ({ page }) => {
	// Atrapa Turnstile: strona kontaktu nie woła Cloudflare, a jej ramka sprawdza frame-src.
	await podstawAtrapeTurnstile(page);
	await page.goto('/galeria/', { waitUntil: 'load' });
	const karta = page.getByTestId('gallery-item').first();
	const opis = (await karta.getAttribute('data-opis')) ?? '';
	await karta.click();
	const link = page.getByTestId('lightbox-zapytaj');
	await expect(link).toBeVisible();
	await sprawdzBrakNaruszen(page, 'galeria z lightboksem i linkiem „Zapytaj o podobny retusz”');

	// Przejście linkiem: zwykła nawigacja na nową stronę (lista naruszeń zaczyna się od nowa, więc sprawdzamy ją znowu).
	await link.click();
	await expect(page).toHaveURL(/\/kontakt\/\?zdjecie=/);
	await expect(page.getByTestId('contact-message')).toHaveValue(`Interesuje mnie retusz podobny do: ${opis}\n\n`);
	await expect(page.locator('iframe[title="Atrapa Turnstile"]')).toHaveCount(1);
	await sprawdzBrakNaruszen(page, '/kontakt/ po przejściu linkiem z lightboxa');

	// Parametr z kodem HTML trafia do pola jako tekst: gdyby trafił do HTML-a, <img onerror> złamałby CSP (script-src-attr, img-src).
	await page.goto(`/kontakt/?zdjecie=${encodeURIComponent('<img src=x onerror=alert(1)>')}`, { waitUntil: 'load' });
	await expect(page.getByTestId('contact-message')).toHaveValue('Interesuje mnie retusz podobny do: <img src=x onerror=alert(1)>\n\n');
	await sprawdzBrakNaruszen(page, '/kontakt/ z kodem HTML w ?zdjecie=');
});

test('CSP: wysyłka formularza kontaktowego do Formspree – brak naruszeń', async ({ page }) => {
	// Odpowiedź Formspree jest podstawiona (nic nie wychodzi do internetu), ale polityka
	// i tak sprawdza sam adres: bez https://formspree.io w connect-src przeglądarka
	// zablokuje wysyłkę, zanim zapytanie w ogóle wyjdzie.
	await page.route('**/formspree.io/**', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
	);
	// Atrapa Turnstile ładuje się spod adresu prawdziwego skryptu, więc script-src też jest sprawdzane.
	await podstawAtrapeTurnstile(page);
	await page.goto('/kontakt/', { waitUntil: 'load' });
	await sprawdzIdFormspree(page);

	await wypelnijFormularz(page);
	await poczekajNaTokenTurnstile(page);
	await page.getByTestId('contact-submit').click();
	await expect(page.getByTestId('contact-status')).toContainText('Dziękuję! Wiadomość została wysłana');

	await sprawdzBrakNaruszen(page, 'wysyłka formularza');
});

// Zwykle formularz wysyła fetch (pilnuje go connect-src, test wyżej), a form-action działa tylko przy wysyłce zwykłym
// POST-em: przeglądarka idzie wtedy pod adres z action formularza (https://formspree.io/f/…). Zdarza się to, gdy JavaScript
// jest włączony, ale plik skryptu formularza się nie wczytał (offline, bloker, przerwane pobieranie): formularz jest
// wtedy widoczny, a nikt nie przejmuje wysyłki. Bez JavaScriptu formularza nie widać (noscript:hidden), więc tego
// przypadku nie da się sprawdzić z wyłączonym JS-em. Polityka z public/_headers jest nałożona w test.beforeEach,
// jak w pozostałych testach pliku.
test.describe('skrypt formularza się nie wczytał', () => {
	test('CSP: wysyłka formularza kontaktowego zwykłym POST-em do Formspree – form-action nie blokuje', async ({ page }) => {
		// Blokujemy tylko plik skryptu formularza (ContactForm…js w /_astro/); JavaScript strony działa dalej.
		let zablokowane = 0;
		await page.route('**/_astro/ContactForm*.js', async (route) => {
			zablokowane++;
			await route.abort();
		});
		// Formspree jest podstawione (nic nie wychodzi do internetu), ale zapytanie musi wyjść: gdyby form-action
		// nie miał https://formspree.io, przeglądarka zablokowałaby wysyłkę, zanim zapytanie w ogóle powstanie.
		await page.route('**/formspree.io/**', (route) =>
			route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Formspree (atrapa)</title>' })
		);
		// Skrypt Turnstile (api.js) ładuje Layout.astro także wtedy — atrapa trzyma test z dala od sieci Cloudflare.
		await podstawAtrapeTurnstile(page);
		await page.goto('/kontakt/', { waitUntil: 'load' });
		expect(zablokowane, 'Nie zablokowano żadnego pliku — sprawdź nazwę skryptu formularza w dist-testy/_astro/').toBeGreaterThan(0);
		await sprawdzIdFormspree(page);

		const formularz = page.getByTestId('contact-form');
		await expect(formularz, 'Z włączonym JavaScriptem formularz ma być widoczny, także gdy jego skrypt się nie wczytał').toBeVisible();
		// Skrypt formularza wyłącza natywną walidację (noValidate) przy starcie — przy false wiadomo, że nie działał.
		expect(
			await formularz.evaluate((el) => (el as HTMLFormElement).noValidate),
			'Skrypt formularza się wykonał mimo blokady — test niczego by nie sprawdzał'
		).toBe(false);

		// Pola wypełnia się przez fill po data-testid; walidacja jest natywna (required).
		await wypelnijFormularz(page);

		const zapytanie = page.waitForRequest((r) => r.method() === 'POST' && r.url().startsWith('https://formspree.io/f/'), { timeout: 5_000 });
		await page.getByTestId('contact-submit').click();
		await zapytanie.catch(() => {
			throw new Error('form-action w public/_headers blokuje wysyłkę formularza zwykłym POST-em — zapytanie POST do https://formspree.io/f/ nie wyszło');
		});
	});
});

test('CSP: kontrola — wykrywany jest też zasób spoza listy (obrazek z innej domeny)', async ({ page }) => {
	await page.goto('/', { waitUntil: 'load' });

	// Celowo pobieramy obrazek z domeny spoza img-src — polityka musi to zgłosić.
	await page.evaluate(() => {
		const obrazek = new Image();
		obrazek.src = 'https://example.com/obrazek-spoza-listy.png';
	});

	await expect.poll(() => page.evaluate(() => window.naruszeniaCsp.join('\n'))).toContain('img-src');
});

test.describe('z service workerem', () => {
	test.use({ serviceWorkers: 'allow' });

	test('CSP: rejestracja service workera (tryb offline) nie jest blokowana', async ({ page }) => {
		await page.goto('/', { waitUntil: 'load' });
		await sprawdzBrakNaruszen(page, 'rejestracja service workera');
		// Rejestrację uruchamia Layout.astro po "load"; błąd rejestracji strona po cichu połyka,
		// więc sprawdzamy wprost, że worker jest zarejestrowany.
		await expect
			.poll(() => page.evaluate(async () => Boolean(await navigator.serviceWorker.getRegistration())), {
				message: 'Service worker się nie zarejestrował — tryb offline nie zadziała',
			})
			.toBe(true);
	});
});
