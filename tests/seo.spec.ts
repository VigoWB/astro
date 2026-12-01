import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect, STRONY, STRONA_OFFLINE } from './pomocnicze';

// Każda zbudowana strona ma <html lang="pl">, własny tytuł i własny opis. „Własny” znaczy: inny niż wartości domyślne
// z Layout.astro. Strona, która zapomni przekazać title albo description, dostaje domyślne — i w wynikach Google
// wygląda tak samo jak każda inna. Domyślne wartości czytamy z Layout.astro, więc ich zmiana nie rozjedzie testu.

function wczytajDomyslne(): { tytul: string; opis: string } {
	const layout = readFileSync(join(process.cwd(), 'src', 'layouts', 'Layout.astro'), 'utf8');
	const tytul = layout.match(/\btitle\s*\?\?\s*(["'])(.+?)\1/);
	const opis = layout.match(/\bdescription\s*\?\?\s*(["'])(.+?)\1/);
	if (!tytul || !opis) {
		throw new Error(
			'Nie znalazłem domyślnego tytułu albo opisu w src/layouts/Layout.astro (oczekuję zapisów `title ?? "…"` i `description ?? "…"`). Czy ktoś przeredagował Layout? Popraw wczytajDomyslne() w tests/seo.spec.ts.'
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
