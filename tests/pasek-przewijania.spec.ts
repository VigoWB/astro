import { test, expect } from './pomocnicze';

// Playwright uruchamia Chromium z --hide-scrollbars: pasek przewijania ma wtedy 0 px i nie widać, że strona pod podglądem
// przeskakuje, gdy pasek znika. Ten przełącznik usuwamy. launchOptions działa tylko na najwyższym poziomie pliku
// (nie wewnątrz test.describe), dlatego test ma osobny plik.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('otwarcie i zamknięcie podglądu nie przesuwa strony pod spodem, a ciemne tło sięga do końca okna', async ({ page, isMobile }) => {
	await page.goto('/galeria/');

	const pasek = await page.evaluate(() => window.innerWidth - document.documentElement.clientWidth);
	if (isMobile) {
		expect(pasek, 'Na telefonie pasek przewijania nie zajmuje miejsca — inaczej test sprawdza co innego, niż mówi').toBe(0);
	} else {
		expect(pasek, 'Pasek przewijania ma 0 px, więc test niczego nie sprawdza — sprawdź launchOptions na górze pliku').toBeGreaterThan(0);
	}

	const polozenieSiatki = () =>
		page.locator('#galeria-grid').evaluate((el) => {
			const { left, width } = el.getBoundingClientRect();
			return { lewa: left, szerokosc: width };
		});
	const przedOtwarciem = await polozenieSiatki();

	const podglad = page.locator('#lightbox');
	await page.getByTestId('gallery-item').first().click();
	await expect(podglad).toBeVisible();
	expect(await polozenieSiatki(), 'Otwarcie podglądu przesunęło albo poszerzyło stronę pod spodem').toEqual(przedOtwarciem);

	const przyOtwartym = await page.evaluate(() => ({
		odstep: getComputedStyle(document.documentElement).paddingRight,
		prawaKrawedzTla: document.getElementById('lightbox')!.getBoundingClientRect().right,
		szerokoscOkna: window.innerWidth,
	}));
	expect(przyOtwartym.odstep, 'Odstęp po pasku przewijania ma mieć jego szerokość').toBe(`${pasek}px`);
	expect(przyOtwartym.prawaKrawedzTla, 'Ciemne tło podglądu nie sięga do końca okna').toBe(przyOtwartym.szerokoscOkna);

	await page.keyboard.press('Escape');
	await expect(podglad).toBeHidden();
	expect(await polozenieSiatki(), 'Zamknięcie podglądu przesunęło albo poszerzyło stronę pod spodem').toEqual(przedOtwarciem);
	await expect(page.locator('html')).toHaveCSS('padding-right', '0px');
});
