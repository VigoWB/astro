import type { Page } from '@playwright/test';
import { navLinks } from '../src/data/nav.ts';
import { test, expect, STRONA_404 } from './pomocnicze';

// Nagłówek ma dwa układy (Header.astro): na telefonie i tablecie pasek u góry, który
// zwija się przy przewijaniu (96 → 60 px), a na komputerze (od 1024 px) pasek boczny.

// Klasa `hidden` na menu mobilnym i na przyciemnionym tle. Wyrażenie z granicami (początek/spacja) jest celowe:
// oba elementy mają na stałe też klasę `md:hidden`, więc samo /hidden/ pasowałoby zawsze — także do otwartego menu.
const MA_KLASE_HIDDEN = /(^|\s)hidden(\s|$)/;

const wysokoscPaska = (page: Page) =>
	page.locator('#pasek-naglowka').evaluate((el) => el.getBoundingClientRect().height);

// Górna krawędź treści liczona od początku strony (nie od okna) — przy zwijaniu paska nie może się zmienić.
const poczatekTresci = (page: Page) =>
	page.locator('#glowna-tresc').evaluate((el) => el.getBoundingClientRect().top + window.scrollY);

test.describe('nagłówek na telefonie', () => {
	test.beforeEach(async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 667 });
		await page.goto('/galeria/');
	});

	test('na górze strony pasek ma 96 px, po przewinięciu zwija się do 60 px, a treść się nie przesuwa', async ({ page }) => {
		await expect.poll(() => wysokoscPaska(page)).toBe(96);
		const przed = await poczatekTresci(page);

		await page.evaluate(() => window.scrollTo(0, 400));
		await expect.poll(() => wysokoscPaska(page)).toBe(60);
		expect(await poczatekTresci(page)).toBe(przed);

		await page.evaluate(() => window.scrollTo(0, 0));
		await expect.poll(() => wysokoscPaska(page)).toBe(96);
	});

	test('menu otwiera się tuż pod paskiem — i dużym, i zwiniętym', async ({ page }) => {
		const przycisk = page.getByRole('button', { name: 'Menu', exact: true });
		const menu = page.locator('#menu-mobilne');
		const gornaKrawedzMenu = () => menu.evaluate((el) => el.getBoundingClientRect().top);

		await przycisk.click();
		await expect(menu).toBeVisible();
		await expect.poll(gornaKrawedzMenu).toBe(96);
		await przycisk.click();

		await page.evaluate(() => window.scrollTo(0, 400));
		await expect.poll(() => wysokoscPaska(page)).toBe(60);
		await przycisk.click();
		await expect(menu).toBeVisible();
		await expect.poll(gornaKrawedzMenu).toBe(60);
	});

	// Telefon w poziomie i powiększenie 400% (okno 320×256): menu jest wyższe niż miejsce pod paskiem. Leży w przyklejonym
	// pasku, więc przewinięcie strony go nie przesuwa — musi kończyć się na dole okna i przewijać się w środku.
	// Samo click() na ostatnim linku by tego nie sprawdziło: Playwright klika w środek, a ten bywa w oknie mimo ucięcia.
	test('w niskim oknie (320×256) menu kończy się na dole okna, a każdy link da się zobaczyć w całości', async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 256 });
		const przycisk = page.getByRole('button', { name: 'Menu', exact: true });
		const menu = page.locator('#menu-mobilne');
		const ostatniLink = menu.getByRole('link').last();

		// Ile miejsca zostaje na obwódkę fokusu przy bliższej krawędzi menu (ujemne = przycięta).
		// 4 px to obwódka (ring-2 + ring-offset-2), 1 px to dolna kreska menu.
		const zapasNaObwodke = () =>
			page.evaluate(() => {
				const link = document.activeElement!.getBoundingClientRect();
				const ramka = document.getElementById('menu-mobilne')!.getBoundingClientRect();
				return Math.min(link.top - 4 - ramka.top, ramka.bottom - 1 - (link.bottom + 4));
			});

		const sprawdzMenu = async (stan: string, pasek: number) => {
			await przycisk.click();
			await expect(menu).toBeVisible();

			// Tab w dół do ostatniego linku i Shift+Tab z powrotem: menu przy żadnej krawędzi nie obcina obwódki.
			const ile = await menu.getByRole('link').count();
			for (const klawisz of [...Array(ile - 1).fill('Tab'), ...Array(ile - 1).fill('Shift+Tab')]) {
				await page.keyboard.press(klawisz);
				expect(await zapasNaObwodke(), `${stan}, ${klawisz}: obwódka fokusu przycięta przez menu`).toBeGreaterThanOrEqual(0);
			}
			await expect(menu.getByRole('link').first()).toBeFocused();

			const przewiniecie = await page.evaluate(() => window.scrollY);
			await ostatniLink.scrollIntoViewIfNeeded();

			const wymiary = await ostatniLink.evaluate((link) => {
				const ramkaMenu = link.closest('#menu-mobilne')!.getBoundingClientRect();
				const ramkaLinku = link.getBoundingClientRect();
				return {
					goraMenu: ramkaMenu.top,
					dolMenu: ramkaMenu.bottom,
					goraLinku: ramkaLinku.top,
					dolLinku: ramkaLinku.bottom,
					dolOkna: window.innerHeight,
				};
			});

			expect(await page.evaluate(() => window.scrollY), `${stan}: ma się przewinąć samo menu, a nie strona`).toBe(przewiniecie);
			expect(await wysokoscPaska(page), `${stan}: pasek ma mieć ${pasek} px`).toBe(pasek);
			// Równość, nie „najwyżej”: w tak niskim oknie menu zajmuje całe miejsce pod paskiem, przy obu jego wysokościach.
			expect(wymiary.dolMenu, `${stan}: menu ma się kończyć dokładnie na dole okna`).toBe(wymiary.dolOkna);
			expect(wymiary.goraLinku, `${stan}: ostatni link ucięty u góry menu`).toBeGreaterThanOrEqual(wymiary.goraMenu);
			expect(wymiary.dolLinku, `${stan}: ostatni link ucięty u dołu menu`).toBeLessThanOrEqual(wymiary.dolMenu);
			expect(wymiary.dolLinku, `${stan}: ostatni link poza oknem`).toBeLessThanOrEqual(wymiary.dolOkna);

			await przycisk.click();
			await expect(menu).toBeHidden();
		};

		await expect.poll(() => wysokoscPaska(page)).toBe(96);
		await sprawdzMenu('duży pasek', 96);

		await page.evaluate(() => window.scrollTo(0, 400));
		await expect.poll(() => wysokoscPaska(page)).toBe(60);
		await sprawdzMenu('zwinięty pasek', 60);
	});

	test('stuknięcie obok menu zamyka je, a przyciemnione tło znika', async ({ page }) => {
		const przycisk = page.getByRole('button', { name: 'Menu', exact: true });
		const menu = page.locator('#menu-mobilne');
		const tlo = page.locator('#tlo-menu');

		await expect(tlo).toBeHidden();
		await przycisk.click();
		await expect(menu).toBeVisible();
		await expect(tlo).toBeVisible();

		// Dół ekranu — pod menu, w przyciemnione tło.
		await tlo.click({ position: { x: 187, y: 600 } });
		await expect(menu).toBeHidden();
		await expect(tlo).toBeHidden();
		await expect(przycisk).toHaveAttribute('aria-expanded', 'false');
	});

	test('poszerzenie okna do szerokości komputera zamyka otwarte menu', async ({ page }) => {
		// Po poszerzeniu okna hamburger jest schowany (md:hidden), a getByRole pomija schowane elementy — stąd #przycisk-menu.
		const przycisk = page.locator('#przycisk-menu');
		const menu = page.locator('#menu-mobilne');
		const tlo = page.locator('#tlo-menu');

		await przycisk.click();
		await expect(przycisk).toHaveAttribute('aria-expanded', 'true');
		await expect(menu).toBeVisible();
		await expect(tlo).toBeVisible();

		// Od 768 px (breakpoint `(min-width: 48rem)` w Header.astro) hamburger znika. Menu musi się wtedy zamknąć samo —
		// inaczej po powrocie do wąskiego okna (np. obrót tabletu) byłoby od razu otwarte.
		await page.setViewportSize({ width: 1280, height: 720 });
		await expect(przycisk).toHaveAttribute('aria-expanded', 'false');
		await expect(menu).toHaveClass(MA_KLASE_HIDDEN);
		await expect(tlo).toHaveClass(MA_KLASE_HIDDEN);
	});

	// Po poszerzeniu okna hamburger znika (md:hidden), a razem z nim menu. Fokus nie może wtedy zostać na żadnym z tych
	// elementów, a skrypt nie może przenosić go na przycisk, którego nie widać: ma być na <body> albo na elemencie widocznym.
	// Przeglądarka sama potrafi zdjąć fokus z ukrytego elementu, ale kiedy — zależy od chwili (czasem dopiero po obsłudze
	// zdarzenia, czasem w jej trakcie), więc stan fokusu sprawdzamy dwa razy: tuż po obsłudze zmiany szerokości (nasz
	// nasłuchiwacz stoi w kolejce za nagłówkowym) i po jej ustaniu. Chwila jest niepewna, więc dodatkowo pilnujemy samej
	// przyczyny: skrypt nie woła focus() na przycisku menu.
	const fokusWPorzadku = (page: Page) =>
		page.evaluate(() => {
			const aktywny = document.activeElement;
			return aktywny === document.body || (aktywny instanceof HTMLElement && aktywny.checkVisibility());
		});

	const PRZYPADKI_FOKUSU = [
		{
			nazwa: 'na przycisku menu',
			ustawFokus: async (page: Page) => {
				// Po otwarciu klawiaturą fokus jest na pierwszym linku, a Shift+Tab odsyła go na hamburger.
				await page.keyboard.press('Shift+Tab');
				await expect(page.locator('#przycisk-menu')).toBeFocused();
			},
		},
		{
			nazwa: 'na linku w menu',
			ustawFokus: async (page: Page) => {
				// Fokus na pierwszym linku (tak ustawia go otwarcie menu), Tab przenosi na drugi.
				await page.keyboard.press('Tab');
				await expect(page.locator('#menu-mobilne a').nth(1)).toBeFocused();
			},
		},
	];

	for (const { nazwa, ustawFokus } of PRZYPADKI_FOKUSU) {
		test(`poszerzenie okna z otwartym menu nie zostawia fokusu na niewidocznym elemencie (fokus ${nazwa})`, async ({ page }) => {
			const przycisk = page.locator('#przycisk-menu');
			const menu = page.locator('#menu-mobilne');

			// Otwarcie klawiaturą (a nie myszką), żeby fokus był na elemencie, a nie tylko „kliknięty”.
			await przycisk.focus();
			await page.keyboard.press('Enter');
			await expect(przycisk).toHaveAttribute('aria-expanded', 'true');
			await expect(menu).toBeVisible();
			await expect(menu.getByRole('link').first()).toBeFocused();

			await ustawFokus(page);

			await page.evaluate(() => {
				// Licznik wywołań focus() na przycisku menu od tej chwili (samo otwarcie menu już minęło).
				const przyciskMenu = document.getElementById('przycisk-menu')!;
				przyciskMenu.focus = () => {
					document.documentElement.dataset.focusNaPrzycisku = 'wywolany';
				};
				// Nasłuchiwacz dopisany po tym z Header.astro: zapisuje, czy fokus jest w porządku zaraz po jego obsłudze.
				window.matchMedia('(min-width: 48rem)').addEventListener('change', () => {
					const aktywny = document.activeElement;
					document.documentElement.dataset.fokusZaraz = String(
						aktywny === document.body || (aktywny instanceof HTMLElement && aktywny.checkVisibility())
					);
				});
			});

			await page.setViewportSize({ width: 1280, height: 720 });
			await expect(przycisk).toHaveAttribute('aria-expanded', 'false');
			await expect(menu).toHaveClass(MA_KLASE_HIDDEN);

			const html = page.locator('html');
			await expect(html, 'Skrypt przeniósł fokus na przycisk menu, który po poszerzeniu okna jest schowany').not.toHaveAttribute(
				'data-focus-na-przycisku',
				'wywolany'
			);
			await expect(html, 'Tuż po poszerzeniu okna fokus został na niewidocznym elemencie').toHaveAttribute('data-fokus-zaraz', 'true');
			expect(await fokusWPorzadku(page), 'Po poszerzeniu okna fokus został na niewidocznym elemencie').toBe(true);
		});
	}

	test('kliknięcie linku w menu zamyka je (żeby po powrocie przyciskiem „wstecz” nie było otwarte)', async ({ page }) => {
		const przycisk = page.getByRole('button', { name: 'Menu', exact: true });
		const menu = page.locator('#menu-mobilne');
		const tlo = page.locator('#tlo-menu');
		const adresPrzedKliknieciem = page.url();

		// Kliknięcie linku normalnie przenosi na inną stronę, a nowa strona ma menu zamknięte zawsze — samo przejście
		// niczego by więc nie sprawdziło. Dlatego na dokumencie dokładamy nasłuchiwanie `click` w fazie przechwytywania
		// (capture), które dla linków menu mobilnego woła preventDefault(): nawigacja się nie odbywa, a obsługa
		// z Header.astro (na samym linku) dalej się uruchamia, bo nie przerywamy propagacji zdarzenia.
		await page.evaluate(() => {
			document.addEventListener(
				'click',
				(zdarzenie) => {
					if ((zdarzenie.target as Element).closest('#menu-mobilne a')) zdarzenie.preventDefault();
				},
				true
			);
		});

		await przycisk.click();
		await expect(przycisk).toHaveAttribute('aria-expanded', 'true');
		await expect(menu).toBeVisible();

		await menu.getByRole('link', { name: 'Kontakt', exact: true }).click();

		await expect(przycisk).toHaveAttribute('aria-expanded', 'false');
		await expect(menu).toHaveClass(MA_KLASE_HIDDEN);
		await expect(tlo).toHaveClass(MA_KLASE_HIDDEN);
		expect(page.url(), 'Nawigacja miała być wstrzymana — test nie sprawdza wtedy zamykania menu').toBe(adresPrzedKliknieciem);
	});
});

test.describe('nagłówek na komputerze', () => {
	test('pasek boczny z menu stoi w miejscu, a treść zaczyna się obok niego', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.goto('/galeria/');

		const naglowek = page.locator('#naglowek');
		await expect(page.getByRole('navigation', { name: 'Główna nawigacja' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeHidden();

		const prawaKrawedzPaska = await naglowek.evaluate((el) => el.getBoundingClientRect().right);
		const lewaKrawedzTresci = await page.locator('#glowna-tresc').evaluate((el) => el.getBoundingClientRect().left);
		expect(lewaKrawedzTresci).toBeGreaterThanOrEqual(prawaKrawedzPaska);

		await page.evaluate(() => window.scrollTo(0, 400));
		await expect.poll(() => naglowek.evaluate((el) => el.getBoundingClientRect().top)).toBe(0);
	});

	test('link do bieżącej strony w menu przyjmuje kliknięcia', async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.goto('/galeria/');

		const aktywny = page.getByRole('navigation', { name: 'Główna nawigacja' }).locator('a[aria-current="page"]');
		// trial: sprawdza, czy kliknięcie doszłoby do linku (np. nie blokuje go pointer-events), ale go nie wykonuje.
		await aktywny.click({ trial: true, timeout: 5_000 });
	});
});

// Bez JavaScriptu hamburger nic by nie otworzył, więc jest schowany (noscript:hidden w Header.astro);
// na telefonie nawigację daje wtedy stopka z tymi samymi linkami.
test.describe('nagłówek na telefonie bez JavaScriptu', () => {
	test.use({ javaScriptEnabled: false });

	test('hamburger jest schowany, a link „Galeria” w stopce widoczny', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/');

		// toBeHidden przechodzi też dla elementu, którego nie ma — dlatego najpierw sprawdzamy, że jest w HTML-u.
		await expect(page.locator('#przycisk-menu'), 'Hamburger ma być w HTML-u (schowany, nie usunięty)').toHaveCount(1);
		await expect(page.locator('#przycisk-menu')).toBeHidden();
		await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Galeria', exact: true })).toBeVisible();
	});
});

// Przyklejony pasek u góry (telefon, tablet) nie może zasłaniać elementu, który dostaje fokus z klawiatury
// (WCAG 2.4.11 „Focus Not Obscured”) — zwłaszcza przy Shift+Tab w górę strony, gdy przeglądarka dosuwa
// element do górnej krawędzi okna.
test.describe('fokus a przyklejony pasek na telefonie', () => {
	test('Shift+Tab w górę po galerii nie chowa elementu z fokusem pod paskiem', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/galeria/');

		const karty = page.getByTestId('gallery-item');
		const widoczne = karty.filter({ visible: true });
		const ile = await widoczne.count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi').toBeGreaterThanOrEqual(4);

		// Start na dole strony, na ostatniej widocznej karcie (fokus z klawiatury: najpierw filtr, potem Tab).
		await page.getByTestId('gallery-filters').getByRole('button').last().focus();
		await page.keyboard.press('Tab');
		await expect(widoczne.first()).toBeFocused();
		for (let i = 1; i < ile; i++) await page.keyboard.press('Tab');
		await expect(widoczne.last()).toBeFocused();
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		await expect.poll(() => wysokoscPaska(page)).toBe(60);

		// Wracamy Shift+Tabem karta po karcie aż do filtrów — po każdym kroku element z fokusem leży pod paskiem, a nie za nim.
		for (let krok = 0; krok < ile + 2; krok++) {
			await page.keyboard.press('Shift+Tab');
			const odstep = await page.evaluate(() => {
				const pasek = document.getElementById('pasek-naglowka')!.getBoundingClientRect();
				const aktywny = document.activeElement!.getBoundingClientRect();
				return aktywny.top - pasek.bottom;
			});
			expect(odstep, `Krok ${krok + 1}: element z fokusem schowany pod paskiem (jego górna krawędź jest ${-odstep} px nad dolną krawędzią paska)`).toBeGreaterThanOrEqual(0);
		}
	});
});

// Menu nagłówka: link do bieżącej strony ma aria-current="page", reszta linków nie ma tego atrybutu wcale.
// Menu są dwa („Główna nawigacja” od md i „Nawigacja mobilna” w hamburgerze), a zależnie od szerokości okna jedno jest zawsze
// schowane — dlatego sprawdzamy atrybut w HTML-u (includeHidden), a nie widoczność linku.
test.describe('nagłówek: aria-current', () => {
	const MENU_NAGLOWKA = ['Główna nawigacja', 'Nawigacja mobilna'];

	for (const link of navLinks) {
		test(`${link.href}: w obu menu nagłówka tylko „${link.label}” jest aktualną stroną`, async ({ page }) => {
			await page.goto(link.href);
			for (const nazwaMenu of MENU_NAGLOWKA) {
				const menu = page.locator(`nav[aria-label="${nazwaMenu}"]`);
				await expect(menu, `Brak menu „${nazwaMenu}” w nagłówku`).toHaveCount(1);
				await expect(menu.locator('[aria-current]'), `„${nazwaMenu}”: ma być dokładnie jeden link z aria-current`).toHaveCount(1);
				await expect(
					menu.getByRole('link', { name: link.label, exact: true, includeHidden: true }),
					`„${nazwaMenu}”: aria-current="page" ma mieć link „${link.label}”`
				).toHaveAttribute('aria-current', 'page');
			}
		});
	}

	test('strona 404 nie ma w nagłówku żadnego aria-current', async ({ page }) => {
		await page.goto(STRONA_404);
		for (const nazwaMenu of MENU_NAGLOWKA) {
			const menu = page.locator(`nav[aria-label="${nazwaMenu}"]`);
			await expect(menu, `Brak menu „${nazwaMenu}” w nagłówku`).toHaveCount(1);
			await expect(menu.locator('[aria-current]'), `„${nazwaMenu}”: na stronie 404 żaden link nie jest aktualną stroną`).toHaveCount(0);
		}
	});
});

// Stopka: link do bieżącej strony ma aria-current="page", tak jak w nagłówku — reszta linków nie.
// Ten sam link jest też podkreślony (widać, gdzie się jest), a pozostałe nie.
test.describe('stopka: aria-current', () => {
	for (const [adres, nazwa] of [
		['/galeria/', 'Galeria'],
		['/o-mnie/', 'O mnie'],
		['/faq/', 'Najczęstsze pytania'],
		['/polityka-prywatnosci/', 'Polityka prywatności'],
	]) {
		test(`${adres}: w stopce tylko „${nazwa}” jest aktualną stroną`, async ({ page }) => {
			await page.goto(adres);
			const stopka = page.getByRole('contentinfo');
			await expect(stopka.getByRole('link', { name: nazwa, exact: true })).toHaveAttribute('aria-current', 'page');
			await expect(stopka.locator('a[aria-current="page"]')).toHaveCount(1);
			await expect(stopka.getByRole('link', { name: nazwa, exact: true })).toHaveCSS('text-decoration-line', 'underline');

			const pozostale = await stopka.locator('a:not([aria-current])').all();
			expect(pozostale.length, 'W stopce mają być też linki do innych stron').toBeGreaterThan(0);
			for (const link of pozostale) await expect(link).toHaveCSS('text-decoration-line', 'none');
		});
	}

	test('strona bez linku w stopce (404) nie ma w niej aria-current', async ({ page }) => {
		await page.goto('/ta-strona-na-pewno-nie-istnieje');
		await expect(page.getByRole('contentinfo').locator('[aria-current]')).toHaveCount(0);
	});
});
