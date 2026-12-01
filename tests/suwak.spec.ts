import type { Page } from '@playwright/test';
import { test, expect } from './pomocnicze';

// Suwak przed/po na stronie głównej (PorownanieSuwak.astro): przeciąganie myszą i palcem oraz opis wartości
// dla czytnika ekranu. Sprawdzamy skutek: gdzie stoi linia i które zdjęcie widać po obu jej stronach.
// Klawiaturę sprawdza a11y.spec.ts. Dane testowe mają parę do suwaka (pilnuje tego dane-testowe.spec.ts), więc brak suwaka na stronie to błąd testu.

/** Środek linii jako procent szerokości zdjęcia (0 = lewa krawędź). */
function pozycjaLinii(page: Page): Promise<number> {
	return page.evaluate(() => {
		const ramka = document.querySelector('[data-porownanie]')!.getBoundingClientRect();
		const linia = document.querySelector('[data-porownanie-linia]')!.getBoundingClientRect();
		return ((linia.left + linia.width / 2 - ramka.left) / ramka.width) * 100;
	});
}

/** Czy w tym punkcie ekranu widać zdjęcie „przed” (clip-path odsłania je tylko po lewej stronie linii). */
function widacPrzed(page: Page, x: number, y: number): Promise<boolean> {
	return page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.hasAttribute('data-porownanie-przed') ?? false, [x, y]);
}

async function otworzSuwak(page: Page) {
	await page.goto('/');
	await expect(page.locator('[data-porownanie-suwak]'), 'Brak suwaka — dane testowe mają parę do suwaka, a strona pokazuje przełącznik „Pokaż przed” (sprawdź index.astro i PorownanieSuwak.astro)').toHaveCount(1);
	const ramka = (await page.locator('[data-porownanie]').boundingBox())!;
	return { y: ramka.y + ramka.height / 2, x: (procent: number) => ramka.x + (ramka.width * procent) / 100 };
}

test('suwak: przeciąganie myszą przesuwa linię i odsłania „przed” po lewej', async ({ page }) => {
	const { x, y } = await otworzSuwak(page);

	await page.mouse.move(x(50), y);
	await page.mouse.down();
	await page.mouse.move(x(25), y, { steps: 5 });
	await page.mouse.up();

	expect(await pozycjaLinii(page)).toBeCloseTo(25, 0);
	expect(await widacPrzed(page, x(10), y)).toBe(true);
	expect(await widacPrzed(page, x(40), y)).toBe(false);

	// Po puszczeniu przycisku samo najechanie myszą nie rusza linii.
	await page.mouse.move(x(80), y, { steps: 5 });
	expect(await pozycjaLinii(page)).toBeCloseTo(25, 0);
});

test('suwak: palcem — stuknięcie i ruch w poziomie przesuwają linię, przewijanie w pionie nie', async ({ page, browserName }, testInfo) => {
	test.skip(browserName !== 'chromium' || !testInfo.project.use.hasTouch, 'Dotyk sprawdzamy w Chromium z ekranem dotykowym (mobile-chrome)');
	const { x, y } = await otworzSuwak(page);
	// Playwright ma tylko stuknięcie (tap) — przeciąganie palcem wysyłamy przez protokół Chrome (CDP).
	const cdp = await page.context().newCDPSession(page);
	const dotyk = (type: 'touchStart' | 'touchMove' | 'touchEnd', punkt?: { x: number; y: number }) =>
		cdp.send('Input.dispatchTouchEvent', { type, touchPoints: punkt ? [punkt] : [] });

	// Stuknięcie: linia skacze w stuknięte miejsce.
	await page.touchscreen.tap(x(75), y);
	expect(await pozycjaLinii(page)).toBeCloseTo(75, 0);

	// Ruch palcem w poziomie: linia idzie za palcem, po lewej widać „przed”.
	await dotyk('touchStart', { x: x(75), y });
	for (let krok = 1; krok <= 10; krok++) await dotyk('touchMove', { x: x(75 - 4.5 * krok), y });
	await dotyk('touchEnd');
	expect(await pozycjaLinii(page)).toBeCloseTo(30, 0);
	expect(await widacPrzed(page, x(15), y)).toBe(true);
	expect(await widacPrzed(page, x(45), y)).toBe(false);

	// Przewijanie w pionie zaczęte na zdjęciu: strona jedzie w dół, linia zostaje na 30%.
	await dotyk('touchStart', { x: x(80), y });
	for (let krok = 1; krok <= 10; krok++) await dotyk('touchMove', { x: x(80), y: y - 20 * krok });
	await dotyk('touchEnd');
	await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
	expect(await pozycjaLinii(page)).toBeCloseTo(30, 0);
});

// Pierwszy ekran na komputerze (PorownanieSuwak.astro, klasa lg:max-w-…): zdjęcie dopasowuje się do wysokości
// okna, żeby na laptopach (1366×768, 1536×864) cały suwak i przycisk „Zapytaj o wycenę” były widoczne bez
// przewijania. Na dużym monitorze zdjęcie ma dalej pełną szerokość kolumny. Działa też z przełącznikiem
// „Pokaż przed” (ten sam kontener); brak zdjęcia na pierwszym ekranie to błąd testu.
async function otworzPierwszyEkran(page: Page, szerokosc: number, wysokosc: number) {
	await page.setViewportSize({ width: szerokosc, height: wysokosc });
	await page.goto('/');
	await expect(page.locator('[data-porownanie]'), 'Brak zdjęcia na pierwszym ekranie — dane testowe mają zdjęcia, więc zgubiła je strona (sprawdź index.astro)').toHaveCount(1);
}

test('pierwszy ekran: na laptopie całe zdjęcie i przycisk „Zapytaj o wycenę” mieszczą się w oknie', async ({ page }, testInfo) => {
	test.skip(Boolean(testInfo.project.use.hasTouch), 'Rozmiary okna komputera sprawdzamy w projekcie chromium');
	for (const [szerokosc, wysokosc] of [
		[1366, 768],
		[1536, 864],
		[1024, 768],
	]) {
		await otworzPierwszyEkran(page, szerokosc, wysokosc);
		const zdjecie = (await page.locator('[data-porownanie]').boundingBox())!;
		const przycisk = (await page.getByRole('link', { name: 'Zapytaj o wycenę' }).boundingBox())!;
		expect(zdjecie.y + zdjecie.height, `${szerokosc}×${wysokosc}: dół zdjęcia`).toBeLessThanOrEqual(wysokosc);
		expect(przycisk.y, `${szerokosc}×${wysokosc}: przycisk pod zdjęciem`).toBeGreaterThan(zdjecie.y + zdjecie.height);
		expect(przycisk.y + przycisk.height, `${szerokosc}×${wysokosc}: dół przycisku`).toBeLessThanOrEqual(wysokosc);
	}
});

test('pierwszy ekran: na dużym monitorze zdjęcie ma pełną szerokość kolumny', async ({ page }, testInfo) => {
	test.skip(Boolean(testInfo.project.use.hasTouch), 'Rozmiary okna komputera sprawdzamy w projekcie chromium');
	await otworzPierwszyEkran(page, 1920, 1080);
	const szerokosci = await page.evaluate(() => {
		const zdjecie = document.querySelector('[data-porownanie]')!;
		return { zdjecie: zdjecie.getBoundingClientRect().width, kolumna: zdjecie.closest('section')!.getBoundingClientRect().width };
	});
	expect(szerokosci.zdjecie).toBeCloseTo(szerokosci.kolumna, 0);
});

// Bez JavaScriptu (noscript:hidden i noscript:cursor-auto w PorownanieSuwak.astro) znikają elementy, które nic by nie robiły:
// podpowiedź, uchwyt i ukryty suwak, a kursor wraca do zwykłego. Zostaje nieruchomy podział pół na pół z linią
// i etykietami „Przed” / „Po” — to dalej jest porównanie. Build testowy ma tryb suwaka (pilnuje tego otworzSuwak wyżej).
test.describe('suwak bez JavaScriptu', () => {
	test.use({ javaScriptEnabled: false });

	test('podpowiedź, uchwyt i ukryty suwak są schowane, a podział pół na pół z linią i etykietami zostaje', async ({ page }) => {
		await page.goto('/');
		const porownanie = page.locator('[data-porownanie]');
		await expect(page.locator('[data-porownanie-suwak]'), 'Brak suwaka — dane testowe mają parę do suwaka, a strona pokazuje przełącznik „Pokaż przed” (sprawdź index.astro i PorownanieSuwak.astro)').toHaveCount(1);

		// toBeHidden przechodzi też dla elementu, którego nie ma — dlatego najpierw sprawdzamy, że jest w HTML-u.
		for (const atrybut of ['data-porownanie-podpowiedz', 'data-porownanie-uchwyt', 'data-porownanie-suwak']) {
			await expect(page.locator(`[${atrybut}]`), `${atrybut} ma być w HTML-u (schowany, nie usunięty)`).toHaveCount(1);
			await expect(page.locator(`[${atrybut}]`), `${atrybut} ma być schowany bez JavaScriptu`).toBeHidden();
		}
		await expect(porownanie).toHaveCSS('cursor', 'auto');

		await expect(porownanie.getByText('Przed', { exact: true })).toBeVisible();
		await expect(porownanie.getByText('Po', { exact: true })).toBeVisible();
		await expect(page.locator('[data-porownanie-linia]')).toBeVisible();
		await expect(page.locator('[data-porownanie-przed]')).toBeVisible();
		await expect(page.locator('[data-porownanie-przed]')).toHaveCSS('clip-path', 'inset(0px 50% 0px 0px)');
	});
});

test('suwak: czytnik ekranu dostaje opis wartości, a nie samą liczbę', async ({ page }) => {
	await otworzSuwak(page);
	const suwak = page.locator('[data-porownanie-suwak]');

	await expect(suwak).toHaveAttribute('aria-valuetext', '50% zdjęcia przed retuszem, 50% po retuszu');
	await suwak.focus();
	await page.keyboard.press('ArrowRight');
	await expect(suwak).toHaveAttribute('aria-valuetext', '51% zdjęcia przed retuszem, 49% po retuszu');
});

// Podpowiedź „Przesuń linię, żeby porównać” (data-porownanie-podpowiedz) znika przy pierwszym użyciu suwaka: skrypt dodaje jej
// klasę opacity-0. Sprawdzamy klasę, a nie widoczność — przejście CSS trwa 300 ms (a przy ograniczonym ruchu go nie ma).
// Wyrażenie z granicami jest celowe: klasa `motion-safe:transition-opacity` zawiera „opacity”, ale nie jest „opacity-0”.
const MA_KLASE_OPACITY_0 = /(^|\s)opacity-0(\s|$)/;

async function otworzSuwakZPodpowiedzia(page: Page) {
	const pomiary = await otworzSuwak(page);
	const podpowiedz = page.locator('[data-porownanie-podpowiedz]');
	await expect(podpowiedz, 'Brak podpowiedzi w HTML-u — test niczego by nie sprawdził (PorownanieSuwak.astro)').toHaveCount(1);
	await expect(podpowiedz, 'Podpowiedź ma być widoczna na starcie, zanim ktoś użyje suwaka').not.toHaveClass(MA_KLASE_OPACITY_0);
	return { ...pomiary, podpowiedz };
}

test('suwak: podpowiedź znika po pierwszym użyciu suwaka klawiaturą', async ({ page }) => {
	const { podpowiedz } = await otworzSuwakZPodpowiedzia(page);

	await page.locator('[data-porownanie-suwak]').focus();
	await page.keyboard.press('ArrowRight');

	await expect(podpowiedz).toHaveClass(MA_KLASE_OPACITY_0);
});

test('suwak: podpowiedź znika po pierwszym użyciu suwaka myszą', async ({ page }) => {
	// Podpowiedź znika już przy samym wciśnięciu przycisku (pointerdown ustawia linię w miejscu kursora), a ruch z wciśniętym
	// przyciskiem robi to samo — dlatego sprawdzamy całe użycie myszą (wciśnięcie, ruch, puszczenie), a nie sam ruch.
	const { x, y, podpowiedz } = await otworzSuwakZPodpowiedzia(page);

	await page.mouse.move(x(50), y);
	await page.mouse.down();
	await page.mouse.move(x(35), y, { steps: 5 });
	await page.mouse.up();

	await expect(podpowiedz).toHaveClass(MA_KLASE_OPACITY_0);
});

declare global {
	interface Window {
		idWskaznikaSuwaka?: number;
	}
}

test('suwak: przerwany gest (pointercancel) kończy przeciąganie — linia nie jedzie dalej za myszą', async ({ page }) => {
	// Gdy palec zaczyna przewijać stronę, przeglądarka przejmuje gest: wysyła pointercancel, a wskaźnik przestaje należeć do skryptu.
	// Suwak ma wtedy zakończyć przeciąganie — inaczej linia jechałaby dalej za palcem, choć strona się przewija.
	// Odtwarzamy to myszą: pointercancel wysyłamy na kontener ręcznie, a potem ruszamy myszą z wciśniętym przyciskiem.
	const { x, y } = await otworzSuwak(page);
	const suwak = page.locator('[data-porownanie-suwak]');

	// Identyfikator wskaźnika odczytujemy z pointerdown (w Chromium mysz zwykle ma 1, ale nie zakładamy tego).
	await page.evaluate(() => {
		document.querySelector<HTMLElement>('[data-porownanie]')!.addEventListener('pointerdown', (zdarzenie) => {
			window.idWskaznikaSuwaka = zdarzenie.pointerId;
		});
	});

	// Wciśnięcie na zdjęciu (poza środkiem, żeby ruch było widać): linia skacze do kursora.
	await page.mouse.move(x(30), y);
	await page.mouse.down();
	expect(await pozycjaLinii(page)).toBeCloseTo(30, 0);
	await expect(suwak).toHaveValue('30');

	const idWskaznika = await page.evaluate(() => window.idWskaznikaSuwaka);
	expect(idWskaznika, 'Nie odczytałem pointerId z pointerdown — suwak nie dostał wciśnięcia myszą').toBeDefined();
	await page.evaluate((pointerId) => {
		document
			.querySelector('[data-porownanie]')!
			.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType: 'mouse', bubbles: true }));
	}, idWskaznika);

	// Przycisk myszy dalej wciśnięty, ale przeciąganie jest już zakończone: linia i wartość suwaka zostają.
	await page.mouse.move(x(70), y, { steps: 5 });
	expect(await pozycjaLinii(page), 'Po pointercancel linia dalej jedzie za myszą').toBeCloseTo(30, 0);
	await expect(suwak).toHaveValue('30');

	await page.mouse.up();
	expect(await pozycjaLinii(page), 'Puszczenie przycisku po pointercancel przesunęło linię').toBeCloseTo(30, 0);
});
