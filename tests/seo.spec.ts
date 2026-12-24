import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, STRONY, STRONA_OFFLINE, podstawAtrapeTurnstile } from './pomocnicze';

// Każda zbudowana strona ma <html lang="pl">, własny tytuł i własny opis. „Własny” znaczy: inny niż wartości domyślne
// z Layout.astro. Strona, która zapomni przekazać title albo description, dostaje domyślne — i w wynikach Google
// wygląda tak samo jak każda inna. Domyślne wartości czytamy z Layout.astro, więc ich zmiana nie rozjedzie testu.

function wczytajDomyslne(): { tytul: string; opis: string } {
	const layout = readFileSync(join(process.cwd(), 'src', 'layouts', 'Layout.astro'), 'utf8');
	// Zapis z destrukturyzacji `const { title = "…", description = "…", … } = Astro.props`: nazwa na początku linii
	// (flaga m), żeby wyrażenie nie złapało innego `title` w pliku, np. `apple-mobile-web-app-title`.
	const tytul = layout.match(/^\s*title\s*=\s*(["'])(.+?)\1\s*,/m);
	const opis = layout.match(/^\s*description\s*=\s*(["'])(.+?)\1\s*,/m);
	if (!tytul || !opis) {
		throw new Error(
			'Nie znalazłem domyślnego tytułu albo opisu w src/layouts/Layout.astro (oczekuję zapisów `title = "…",` i `description = "…",` w destrukturyzacji `Astro.props`, każdy w osobnej linii). Czy ktoś przeredagował Layout? Popraw wczytajDomyslne() w tests/seo.spec.ts.'
		);
	}
	return { tytul: tytul[2], opis: opis[2] };
}

const DOMYSLNE = wczytajDomyslne();

/** Opis strony z <meta name="description"> — pusty tekst, gdy znacznika nie ma (bez czekania na jego pojawienie się). */
const opisStrony = (page: Page) =>
	page.evaluate(() => document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '');

for (const adres of STRONY) {
	test(`SEO: ${adres} – lang="pl", własny tytuł i opis`, async ({ page }) => {
		await podstawAtrapeTurnstile(page);
		await page.goto(adres);

		await expect(page.locator('html'), `${adres}: <html> ma mieć lang="pl"`).toHaveAttribute('lang', 'pl');

		const tytul = (await page.title()).trim();
		expect(tytul, `${adres}: pusty <title>`).not.toBe('');
		expect(tytul, `${adres}: <title> to domyślny tytuł z Layout.astro — strona nie przekazała własnego`).not.toBe(DOMYSLNE.tytul);

		// Strona offline to statyczny plik z public/ (nie przechodzi przez Layout.astro): ma noindex i nie ma meta description,
		// bo Google jej nie pokazuje w wynikach. Dlatego dla niej sprawdzamy tylko lang i tytuł.
		if (adres !== STRONA_OFFLINE) {
			await expect(page.locator('meta[name="description"]'), `${adres}: ma być dokładnie jeden <meta name="description">`).toHaveCount(1);
			const opis = (await opisStrony(page)).trim();
			expect(opis, `${adres}: pusty opis (meta description)`).not.toBe('');
			expect(opis, `${adres}: opis to domyślny opis z Layout.astro — strona nie przekazała własnego`).not.toBe(DOMYSLNE.opis);
		}
	});
}

test('SEO: tytuły i opisy stron są unikalne', async ({ page }) => {
	const tytuly = new Map<string, string[]>();
	const opisy = new Map<string, string[]>();
	const dopisz = (mapa: Map<string, string[]>, wartosc: string, adres: string) => mapa.set(wartosc, [...(mapa.get(wartosc) ?? []), adres]);

	await podstawAtrapeTurnstile(page);
	for (const adres of STRONY.filter((a) => a !== STRONA_OFFLINE)) {
		await page.goto(adres);
		dopisz(tytuly, (await page.title()).trim(), adres);
		dopisz(opisy, (await opisStrony(page)).trim(), adres);
	}

	const powtorzone = (mapa: Map<string, string[]>) =>
		[...mapa].filter(([, adresy]) => adresy.length > 1).map(([wartosc, adresy]) => `„${wartosc}” — ${adresy.join(', ')}`);

	// expect.soft: gdy powtarzają się i tytuły, i opisy, test pokazuje oba błędy naraz.
	expect.soft(powtorzone(tytuly), 'Te strony mają ten sam tytuł — w Google wyglądałyby tak samo (błąd SEO)').toEqual([]);
	expect.soft(powtorzone(opisy), 'Te strony mają ten sam opis — w Google wyglądałyby tak samo (błąd SEO)').toEqual([]);
});

// Google wymaga w BreadcrumbList co najmniej dwóch pozycji (Schema.astro pomija krótszą listę). Strona główna
// nie przekazuje ścieżki wcale, a strona offline (statyczny plik z public/) i 404 mogą jej nie mieć.
// Lista prowadzi od strony głównej do strony, na której stoi. /polityka-prywatnosci/ to jedyna strona z ArticleLayout.astro,
// który składa ścieżkę sam, więc ona musi ją mieć — inaczej zgubiona lista przeszłaby po cichu.
const DOMENA = 'https://balansbieli.pl';

test('SEO: BreadcrumbList — na „/” go nie ma, a gdzie jest, ma co najmniej 2 pozycje: od strony głównej do tej strony', async ({ page }) => {
	// Dla każdej strony: jej listy BreadcrumbList, a w każdej adresy (`item`) kolejnych pozycji.
	const listyStron: Record<string, string[][]> = {};

	await podstawAtrapeTurnstile(page);
	for (const adres of STRONY) {
		await page.goto(adres);
		listyStron[adres] = await page.evaluate(() =>
			[...document.querySelectorAll('script[type="application/ld+json"]')]
				.map((znacznik) => JSON.parse(znacznik.textContent ?? 'null'))
				.filter((dane) => dane?.['@type'] === 'BreadcrumbList')
				.map((dane) => (Array.isArray(dane.itemListElement) ? dane.itemListElement.map((pozycja: { item: string }) => pozycja.item) : []))
		);
	}

	expect.soft(listyStron['/'], '„/”: strona główna nie ma mieć BreadcrumbList (jedna pozycja to dla Google błąd)').toEqual([]);
	expect.soft(
		listyStron['/polityka-prywatnosci/']?.map((pozycje) => pozycje.length),
		'„/polityka-prywatnosci/”: ma mieć BreadcrumbList z dokładnie 2 pozycjami — sprawdź ArticleLayout.astro i breadcrumbLabel w pliku .md'
	).toEqual([2]);
	for (const [adres, listy] of Object.entries(listyStron)) {
		expect.soft(listy.length, `${adres}: ma być co najwyżej jeden BreadcrumbList`).toBeLessThanOrEqual(1);
		for (const pozycje of listy) {
			expect.soft(pozycje.length, `${adres}: BreadcrumbList ma mieć co najmniej 2 pozycje`).toBeGreaterThanOrEqual(2);
			expect.soft(pozycje[0], `${adres}: pierwsza pozycja BreadcrumbList to strona główna`).toBe(`${DOMENA}/`);
			expect.soft(pozycje.at(-1), `${adres}: ostatnia pozycja BreadcrumbList to adres tej strony`).toBe(`${DOMENA}${adres}`);
		}
	}
	// Bez tego test przeszedłby też wtedy, gdyby BreadcrumbList zniknął z całego serwisu.
	expect(
		Object.values(listyStron).some((listy) => listy.length > 0),
		'Żadna strona nie ma BreadcrumbList — test niczego by nie sprawdził'
	).toBe(true);
});
