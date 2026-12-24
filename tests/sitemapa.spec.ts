import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import { test, expect, STRONY, STRONA_404, STRONA_OFFLINE, wczytajStronyPozaSitemapa } from './pomocnicze';

// Sitemapa (/sitemap-0.xml, robi ją @astrojs/sitemap przy buildzie) ma zawierać dokładnie „strony do pokazania”:
// wszystkie z listy STRONY (tests/strony.ts) poza stroną offline, stroną 404 i szkicami ukrytymi przed Google
// (STRONY_POZA_SITEMAPA w astro.config.mjs, np. /oferta/). Listy w public/sw.js i lighthouserc.json sprawdza
// tests/jednostkowe/strony.test.ts.

const DOMENA = 'https://balansbieli.pl';

const pozaSitemapa = wczytajStronyPozaSitemapa();
const stronyDoPokazania = STRONY.filter((strona) => strona !== STRONA_OFFLINE && strona !== STRONA_404 && !pozaSitemapa.includes(strona));

async function trescSitemapy(request: APIRequestContext): Promise<string> {
	const odpowiedz = await request.get('/sitemap-0.xml');
	expect(odpowiedz.status(), 'Brak /sitemap-0.xml w buildzie testowym').toBe(200);
	return odpowiedz.text();
}

// Same <loc> stron. Zdjęcia galerii są w <image:loc> (osobny znacznik), więc ten wzorzec ich nie łapie.
async function adresyStronZSitemapy(request: APIRequestContext): Promise<string[]> {
	const xml = await trescSitemapy(request);
	return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, adres]) => adres);
}

test.describe('Sitemapa', () => {
	test('zawiera wszystkie strony do pokazania i nic ponadto', async ({ request }) => {
		const adresy = await adresyStronZSitemapy(request);
		const oczekiwane = stronyDoPokazania.map((strona) => `${DOMENA}${strona}`);

		const brakuje = oczekiwane.filter((adres) => !adresy.includes(adres));
		const nadmiarowe = adresy.filter((adres) => !oczekiwane.includes(adres));
		expect(
			{ brakuje, nadmiarowe },
			'Sitemapa nie zgadza się z listą stron do pokazania (tests/strony.ts bez strony offline, 404 i STRONY_POZA_SITEMAPA)'
		).toEqual({ brakuje: [], nadmiarowe: [] });
	});

	// Lista STRONY_POZA_SITEMAPA i sitemapa powstają z tego samego pliku, więc same nie wykryją błędnego wpisu
	// (strona gotowa, a wypisana z sitemapy: Google przestaje o niej wiedzieć). Niezależny dowód, że wpis jest
	// celowy: to szkic, a szkice mają noindex (astro.config.mjs, .claude/rules/przepisy.md, „Ukryta podstrona”).
	test('strony z STRONY_POZA_SITEMAPA to szkice z noindex', async ({ page }) => {
		for (const strona of pozaSitemapa) {
			await page.goto(strona);
			await expect(
				page.locator('meta[name="robots"]'),
				`${strona} jest w STRONY_POZA_SITEMAPA (astro.config.mjs), ale nie ma noindex — gotowa strona wypadłaby z sitemapy. Szkic ma mieć prop bezIndeksowania; gotową usuń z tej listy`
			).toHaveAttribute('content', 'noindex');
		}
	});

	// Adres mapy strony, który reklamujemy wyszukiwarkom w robots.txt (public/robots.txt), ma działać: odpowiadać 200
	// i wskazywać plik z adresami stron (sitemap-0.xml). Pliki powstają przy buildzie (@astrojs/sitemap), więc literówka
	// w robots.txt albo zmiana nazwy pliku przez integrację przeszłaby bez żadnego błędu.
	test('robots.txt wskazuje działającą mapę strony (sitemap-index.xml → sitemap-0.xml)', async ({ request }) => {
		const adresIndeksu = `${DOMENA}/sitemap-index.xml`;

		const robots = await request.get('/robots.txt');
		expect(robots.status(), 'Brak /robots.txt w buildzie testowym').toBe(200);
		const adresy = [...(await robots.text()).matchAll(/^Sitemap:[ \t]*(\S+)[ \t]*$/gim)].map(([, adres]) => adres);
		expect(adresy, 'robots.txt ma mieć linijkę „Sitemap:” z adresem indeksu mapy strony').toContain(adresIndeksu);

		// Domena w robots.txt to produkcyjna, a podgląd stoi na localhost — pytamy o ścieżkę z tego adresu.
		const indeks = await request.get(new URL(adresIndeksu).pathname);
		expect(indeks.status(), `Adres z robots.txt (${adresIndeksu}) nie odpowiada 200 w buildzie testowym`).toBe(200);
		expect(await indeks.text(), 'Indeks mapy strony nie wskazuje pliku sitemap-0.xml').toContain(`<loc>${DOMENA}/sitemap-0.xml</loc>`);
	});

	// Zdjęcia w sitemapie (image:image, dla Google Grafika) to te same pliki co w danych ImageGallery na /galeria/.
	// astro.config.mjs czyta je z gotowej strony i przy ich braku tylko ostrzega w logu builda — dlatego pilnuje ich ten test.
	test('zdjęcia w sitemapie to te same pliki z /_astro/ co w ImageGallery na /galeria/', async ({ page, request }) => {
		const zdjecia = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'dane', 'galeria.json'), 'utf8')) as unknown[];

		await page.goto('/galeria/');
		const contentUrl = await page.evaluate(() =>
			[...document.querySelectorAll('script[type="application/ld+json"]')]
				.map((znacznik) => JSON.parse(znacznik.textContent ?? 'null'))
				.filter((dane) => dane?.['@type'] === 'ImageGallery')
				.flatMap((dane) => (dane.image as { contentUrl: string }[]).map((obraz) => obraz.contentUrl))
		);
		expect(contentUrl, 'ImageGallery na /galeria/ ma inną liczbę zdjęć niż tests/dane/galeria.json').toHaveLength(zdjecia.length);
		expect(
			contentUrl.filter((adres) => !adres.startsWith(`${DOMENA}/_astro/`)),
			`contentUrl w ImageGallery ma wskazywać pliki z ${DOMENA}/_astro/ (nigdy oryginały z R2)`
		).toEqual([]);

		const wpisy = [...(await trescSitemapy(request)).matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, wpis]) => wpis);
		const wpisGalerii = wpisy.find((wpis) => wpis.includes(`<loc>${DOMENA}/galeria/</loc>`));
		expect(wpisGalerii, 'Sitemapa nie ma wpisu <url> strony /galeria/').toBeDefined();
		const obrazy = [...wpisGalerii!.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)].map(([, adres]) => adres);
		expect(
			obrazy,
			'Zdjęcia przy /galeria/ w sitemapie to nie te same pliki (w tej samej kolejności) co w ImageGallery — sprawdź serialize i obrazyGaleriiDlaSitemapy() w astro.config.mjs'
		).toEqual(contentUrl);
	});

	test('nie ma w niej stron z STRONY_POZA_SITEMAPA', async ({ request }) => {
		const adresy = await adresyStronZSitemapy(request);
		for (const strona of pozaSitemapa) {
			expect(adresy, `${strona} jest w STRONY_POZA_SITEMAPA (astro.config.mjs), a trafiła do sitemapy`).not.toContain(`${DOMENA}${strona}`);
		}
	});
});
