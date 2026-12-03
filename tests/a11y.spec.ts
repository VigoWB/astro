import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { test, expect, STRONY, podstawAtrapeTurnstile } from './pomocnicze';

// Testy dostępności sprawdzają stan końcowy strony: przy ograniczonym ruchu kafelki galerii są widoczne
// od razu, bez półprzezroczystej animacji wejścia (w jej trakcie axe liczył za słaby kontrast podpisów).
// Samą animację sprawdza galeria.spec.ts.
test.use({ reducedMotion: 'reduce' });

// Pełny zestaw reguł WCAG 2.0, 2.1 i 2.2 na poziomach A i AA + dobre praktyki axe.
// Uwaga: sam tag "wcag2aa" NIE obejmuje reguł poziomu A (tekst alternatywny obrazka,
// nazwa przycisku i linku, etykieta pola, język strony…) — każdy poziom trzeba wymienić.
const TAGI_WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

// Uruchamia axe i zwraca naruszenia jako krótkie opisy (reguła, opis, elementy) —
// w raporcie od razu widać, co i gdzie poprawić. Wyłączenie reguły tylko jawnie, z powodem.
// Pomijamy okienko Turnstile: to ramka z kodem Cloudflare, na który nie mamy wpływu.
// "pominiete" — dodatkowe fragmenty strony do pominięcia (selektory CSS), też tylko jawnie, z powodem.
async function naruszeniaAxe(page: Page, wylaczoneReguly: string[] = [], pominiete: string[] = []): Promise<string[]> {
	const axe = new AxeBuilder({ page })
		.withTags(TAGI_WCAG)
		.exclude('[data-testid="contact-turnstile"]')
		.disableRules(wylaczoneReguly);
	for (const selektor of pominiete) axe.exclude(selektor);
	const wynik = await axe.analyze();
	return wynik.violations.map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

for (const sciezka of STRONY) {
	test(`a11y: ${sciezka} – brak naruszeń WCAG A/AA`, async ({ page }) => {
		// Atrapa zamiast prawdziwego Turnstile na /kontakt/ (wynik nie zależy od sieci); gdzie indziej niczego nie zmienia.
		await podstawAtrapeTurnstile(page);
		await page.goto(sciezka);
		expect(await naruszeniaAxe(page)).toEqual([]);
	});
}

test('a11y: Skip link pozwala pominąć nawigację klawiaturą', async ({ page }) => {
	await page.goto('/');

	// Pierwszy Tab na stronie ma trafić w link "Przejdź do treści"
	await page.keyboard.press('Tab');
	const skipLink = page.getByRole('link', { name: 'Przejdź do treści' });
	await expect(skipLink).toBeFocused();

	// Aktywacja linku przenosi focus na główną treść
	await page.keyboard.press('Enter');
	await expect(page.locator('#glowna-tresc')).toBeFocused();
});

// Dane testowe (tests/dane/galeria.json) mają parę do suwaka, więc na stronie głównej zawsze jest suwak.
// Tryb przełącznika sprawdza tests/integracyjne/porownanie-suwak.test.ts (HTML), a przełączanie
// w przeglądarce — lightbox w galerii.
test('a11y: Strona główna – porównanie przed/po działa klawiaturą i naprawdę zmienia obraz', async ({ page }) => {
	await page.goto('/');

	const przed = page.locator('[data-porownanie-przed]');
	const suwak = page.locator('[data-porownanie-suwak]');
	await expect(suwak, 'Dane testowe (tests/dane/galeria.json) mają parę do suwaka — bez niej porównanie na stronie głównej nie jest sprawdzane').toHaveCount(1);

	await suwak.focus();
	await expect(suwak).toBeFocused();
	await expect(suwak).toHaveValue('50');
	await page.keyboard.press('ArrowRight');
	await expect(suwak).toHaveValue('51');
	// Wartość suwaka zmienia sama przeglądarka — sprawdzamy, że nasz skrypt przesunął
	// też odsłonięcie zdjęcia "przed" (clip-path) i linię podziału.
	await expect(przed).toHaveAttribute('style', /49%/);
	await expect(page.locator('[data-porownanie-linia]')).toHaveAttribute('style', /left: 51%/);
});

test('a11y: Galeria – filtry działają klawiaturą (Tab, Enter, Spacja)', async ({ page }) => {
	await page.goto('/galeria/');

	const przyciski = page.getByTestId('gallery-filters').getByRole('button');
	expect(await przyciski.count(), 'Pasek filtrów bez kategorii (powinien mieć „Wszystkie” i co najmniej jedną kategorię) — dane testowe je mają, więc zgubiła je strona').toBeGreaterThanOrEqual(2);
	const wszystkie = przyciski.first();
	const kategoria = przyciski.nth(1);

	await wszystkie.focus();
	await page.keyboard.press('Tab');
	await expect(kategoria).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(kategoria).toHaveAttribute('aria-pressed', 'true');
	await expect(wszystkie).toHaveAttribute('aria-pressed', 'false');

	await page.keyboard.press('Shift+Tab');
	await expect(wszystkie).toBeFocused();
	await page.keyboard.press('Space');
	await expect(wszystkie).toHaveAttribute('aria-pressed', 'true');
	await expect(kategoria).toHaveAttribute('aria-pressed', 'false');
});

test('a11y: Lightbox – Tab krąży tylko po lightboksie, Escape zamyka i oddaje fokus karcie', async ({ page }) => {
	await page.goto('/galeria/');

	const karta = page.getByTestId('gallery-item').first();
	const lightbox = page.getByRole('dialog', { name: 'Podgląd zdjęcia' });
	const zamknij = page.getByRole('button', { name: 'Zamknij podgląd' });
	const fokusWLightboksie = () => lightbox.evaluate((el) => el.contains(document.activeElement));

	await karta.focus();
	await page.keyboard.press('Enter');
	await expect(lightbox).toBeVisible();
	await expect(zamknij).toBeFocused();

	// Tab przechodzi po elementach lightboxa i z ostatniego wraca na "Zamknij" — nigdy na stronę pod spodem.
	let wrocilNaZamknij = false;
	for (let i = 0; i < 10 && !wrocilNaZamknij; i++) {
		await page.keyboard.press('Tab');
		expect(await fokusWLightboksie(), 'Tab wyprowadził fokus poza lightbox').toBe(true);
		wrocilNaZamknij = await zamknij.evaluate((el) => el === document.activeElement);
	}
	expect(wrocilNaZamknij, 'Tab z ostatniego elementu nie wrócił na "Zamknij"').toBe(true);

	// Shift+Tab z pierwszego elementu idzie na ostatni element lightboxa, a nie na stronę.
	await page.keyboard.press('Shift+Tab');
	expect(await fokusWLightboksie(), 'Shift+Tab wyprowadził fokus poza lightbox').toBe(true);
	await expect(zamknij).not.toBeFocused();

	// Escape zamyka i oddaje fokus karcie, z której otwarto podgląd.
	await page.keyboard.press('Escape');
	await expect(lightbox).toBeHidden();
	await expect(karta).toBeFocused();
});

test('a11y: Lightbox – opis zdjęcia (przystanek Tab) ma widoczną obwódkę fokusu', async ({ page }) => {
	await page.goto('/galeria/');

	const karta = page.getByTestId('gallery-item').first();
	const opis = page.locator('#lightbox-opis');
	await karta.focus();
	await page.keyboard.press('Enter');
	await expect(page.getByRole('dialog', { name: 'Podgląd zdjęcia' })).toBeVisible();

	// Dojście Tabem (a nie focus()), żeby zadziałało :focus-visible, od którego zależy obwódka.
	for (let i = 0; i < 10 && !(await opis.evaluate((el) => el === document.activeElement)); i++) {
		await page.keyboard.press('Tab');
	}
	await expect(opis, 'Tab nie doszedł do opisu zdjęcia w podglądzie').toBeFocused();

	// Obwódka to box-shadow (ring-2 Tailwinda); bez klas fokusu zostaje tylko domyślny obrys przeglądarki,
	// a box-shadow ma wartość „none”.
	const cien = await opis.evaluate((el) => getComputedStyle(el).boxShadow);
	expect(cien, 'Opis zdjęcia w podglądzie nie ma widocznej obwódki fokusu').not.toBe('none');
});

test('a11y: Lightbox otwarty – brak naruszeń WCAG A/AA', async ({ page }) => {
	await page.goto('/galeria/');
	await page.getByTestId('gallery-item').first().click();
	await expect(page.getByRole('dialog', { name: 'Podgląd zdjęcia' })).toBeVisible();

	// Kafelki galerii leżą pod ciemnym tłem podglądu. Chromium z Playwrighta liczy wtedy kontrast
	// ich podpisów (widocznych na ekranach dotykowych) na tym ciemnym tle i zgłasza błąd, choć pod
	// otwartym podglądem nikt ich nie czyta. Same kafelki sprawdza test strony /galeria/ wyżej.
	expect(await naruszeniaAxe(page, [], ['#galeria-grid'])).toEqual([]);
});

test('a11y: Menu mobilne – otwiera się klawiaturą, Tab krąży po menu, Escape zamyka', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await page.goto('/');

	const przycisk = page.getByRole('button', { name: 'Menu', exact: true });
	const menu = page.locator('#menu-mobilne');
	const linki = menu.getByRole('link');

	await expect(menu).toBeHidden();
	await przycisk.focus();
	await page.keyboard.press('Enter');
	await expect(menu).toBeVisible();
	await expect(przycisk).toHaveAttribute('aria-expanded', 'true');
	await expect(linki.first()).toBeFocused();

	// Tab idzie po kolei po wszystkich linkach (ile ich jest — test nie zakłada liczby),
	// a po ostatnim wraca na przycisk menu (pułapka fokusu).
	const ileLinkow = await linki.count();
	for (let i = 1; i < ileLinkow; i++) {
		await page.keyboard.press('Tab');
		await expect(linki.nth(i)).toBeFocused();
	}
	await page.keyboard.press('Tab');
	await expect(przycisk).toBeFocused();

	// Shift+Tab z przycisku wraca na ostatni link
	await page.keyboard.press('Shift+Tab');
	await expect(linki.last()).toBeFocused();

	// Escape zamyka menu (naprawdę znika) i oddaje fokus przyciskowi.
	await page.keyboard.press('Escape');
	await expect(menu).toBeHidden();
	await expect(przycisk).toHaveAttribute('aria-expanded', 'false');
	await expect(przycisk).toBeFocused();
});

test('a11y: Menu mobilne otwarte – brak naruszeń WCAG A/AA', async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await page.goto('/');
	await page.getByRole('button', { name: 'Menu', exact: true }).click();
	await expect(page.locator('#menu-mobilne')).toBeVisible();

	expect(await naruszeniaAxe(page)).toEqual([]);
});

test('a11y: Formularz z komunikatami błędów – brak naruszeń WCAG A/AA', async ({ page }) => {
	// Komunikaty błędów (czerwony tekst) pojawiają się dopiero po próbie wysyłki —
	// zwykły skan /kontakt/ ich nie widzi, więc ich kontrast sprawdzamy tutaj.
	await podstawAtrapeTurnstile(page);
	await page.goto('/kontakt/');
	await page.getByTestId('contact-submit').click();
	await expect(page.locator('#kontakt-name-blad')).not.toBeEmpty();

	expect(await naruszeniaAxe(page)).toEqual([]);
});
