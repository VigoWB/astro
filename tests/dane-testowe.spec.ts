import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PORCJA_GALERII } from '../src/lib/kolejnoscGalerii.ts';
import { test, expect, kolejnoscNaStronieTestowej, podstawAtrapeTurnstile, OPISY_ZE_ZNAKAMI_DO_ZAKODOWANIA } from './pomocnicze';

// Testy idą na stronie zbudowanej z danych testowych (`npm test` → scripts/build-testowy.mjs →
// dist-testy/), a nie z prawdziwych zdjęć. Ten plik pilnuje dwóch rzeczy:
// 1. że to naprawdę ta strona (a nie np. prawdziwa, z innego podglądu na tym samym porcie),
// 2. że tests/dane/galeria.json dalej ma przypadki, których potrzebują inne testy —
//    bez nich testy galerii i suwaka padałyby z mniej jasnym komunikatem, a ten plik mówi wprost,
//    czego brakuje w danych.

interface ZdjecieTestowe {
	opis: string;
	kategorie: string[];
	kluczPrzed: string | null;
	wyroznione?: boolean;
	paraSuwaka?: boolean;
	najlepsze?: boolean;
	exif?: Record<string, unknown> | null;
}

const dane = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'dane', 'galeria.json'), 'utf8')) as ZdjecieTestowe[];

// Wartości pól EXIF zdjęcia (brak obiektu exif = brak danych).
const wartosciExif = (zdjecie: ZdjecieTestowe) => Object.values(zdjecie.exif ?? {});

test.describe('Dane testowe', () => {
	// Kolejność kart to stała kolejność buildu testowego (najlepsze z pliku, potem reszta z pliku), a nie kolejność samego pliku.
	test('galeria pokazuje zdjęcia z tests/dane/galeria.json, w kolejności: najlepsze, potem reszta', async ({ page }) => {
		await page.goto('/galeria/');
		const opisy = await page.getByTestId('gallery-item').evaluateAll((karty) => karty.map((karta) => karta.getAttribute('data-opis')));
		expect(opisy, 'Strona nie powstała z tests/dane/galeria.json — uruchom testy przez `npm test` (najpierw build testowy)').toEqual(
			kolejnoscNaStronieTestowej(dane).map((zdjecie) => zdjecie.opis)
		);
	});

	test('dane mają wszystkie przypadki potrzebne testom galerii i strony głównej', async ({ page }) => {
		await podstawAtrapeTurnstile(page);
		await page.goto('/galeria/');
		const porcja = Number(await page.locator('#galeria-grid').getAttribute('data-na-strone'));
		const ileWKategorii = (kategoria: string) => dane.filter((zdjecie) => zdjecie.kategorie.includes(kategoria)).length;
		const kategorie = [...new Set(dane.flatMap((zdjecie) => zdjecie.kategorie))];

		expect(dane.length, `więcej zdjęć niż jedna porcja (${porcja}) — „Załaduj więcej”`).toBeGreaterThan(porcja);
		expect(kategorie.some((k) => ileWKategorii(k) > porcja), `kategoria z więcej niż ${porcja} zdjęciami`).toBe(true);
		expect(kategorie.some((k) => ileWKategorii(k) >= 2 && ileWKategorii(k) <= porcja), 'kategoria mieszcząca się w jednej porcji, z min. 2 zdjęciami').toBe(true);
		expect(kategorie.some((k) => ileWKategorii(k) === 1), 'kategoria z dokładnie jednym zdjęciem').toBe(true);
		expect(dane[0].kluczPrzed, 'pierwsze zdjęcie z wersją „przed”').toBeTruthy();
		expect(dane[1].kluczPrzed, 'drugie zdjęcie z wersją „przed” (reset przełącznika po przejściu dalej)').toBeTruthy();
		expect(dane.some((zdjecie) => !zdjecie.kluczPrzed), 'zdjęcie bez wersji „przed”').toBe(true);
		expect(dane.filter((zdjecie) => zdjecie.paraSuwaka), 'dokładnie jedna para do suwaka').toHaveLength(1);
		expect(
			dane.find((zdjecie) => zdjecie.paraSuwaka)?.wyroznione,
			'para do suwaka jest też wyróżniona — inaczej test nie zobaczy, że strona główna sama pomija ją w „Wybranych pracach”'
		).toBe(true);
		// „Wybrane prace” na stronie głównej: test w tests/galeria.spec.ts porównuje je z wyróżnionymi w danych.
		expect(
			dane.filter((zdjecie) => zdjecie.wyroznione && !zdjecie.paraSuwaka).length,
			'co najmniej 2 zdjęcia z `wyroznione` poza parą do suwaka (ta nie trafia do „Wybranych prac”) — przy jednym test „Wybrane prace” nie sprawdziłby kolejności'
		).toBeGreaterThanOrEqual(2);
		expect(
			dane.some((zdjecie) => !zdjecie.wyroznione),
			'co najmniej 1 zdjęcie bez `wyroznione` — inaczej test „Wybrane prace” nie odróżni wyróżnionych od pierwszych z brzegu'
		).toBe(true);
		// „Najlepsze” (góra strony Galeria, tests/galeria.spec.ts): jedno zdjęcie ze znacznikiem i jedno bez.
		expect(
			dane.some((zdjecie) => zdjecie.najlepsze),
			'co najmniej 1 zdjęcie z `najlepsze` — inaczej test kolejności galerii nie ma czego stawiać na górze'
		).toBe(true);
		expect(
			dane.some((zdjecie) => !zdjecie.najlepsze),
			'co najmniej 1 zdjęcie bez `najlepsze` — inaczej test kolejności galerii nie odróżni najlepszych od reszty galerii'
		).toBe(true);
		// Najlepsze zdjęcie stojące w pliku ZA zdjęciem bez znacznika: bez niego kolejność „najlepsze na górze” byłaby taka sama jak
		// kolejność z pliku i test kolejności niczego by nie odróżnił.
		const pierwszeBezNajlepszych = dane.findIndex((zdjecie) => !zdjecie.najlepsze);
		expect(
			pierwszeBezNajlepszych !== -1 && dane.slice(pierwszeBezNajlepszych + 1).some((zdjecie) => zdjecie.najlepsze),
			'co najmniej 1 zdjęcie z `najlepsze` stoi w pliku za zdjęciem bez `najlepsze` — inaczej test kolejności galerii nie odróżni „najlepsze na górze” od zwykłej kolejności z pliku'
		).toBe(true);
		// Mniej najlepszych niż PORCJA_GALERII: wtedy wszystkie stoją na górze, a build testowy ma stałą kolejność
		// (przypadek „więcej najlepszych niż porcja” sprawdzają testy jednostkowe src/lib/kolejnoscGalerii.ts).
		expect(
			dane.filter((zdjecie) => zdjecie.najlepsze).length,
			`mniej najlepszych niż PORCJA_GALERII (${PORCJA_GALERII}) — przy tylu albo więcej na górze stoi tylko część z nich i kolejność na stronie testowej nie wynika wprost z pliku`
		).toBeLessThan(PORCJA_GALERII);
		// Podpis z danych aparatu w podglądzie (tests/galeria.spec.ts): jedno zdjęcie z pełnym EXIF-em, jedno bez żadnego.
		expect(
			dane.some((zdjecie) => wartosciExif(zdjecie).length > 0 && wartosciExif(zdjecie).every((wartosc) => wartosc !== null)),
			'zdjęcie z pełnym EXIF-em (wszystkie pola `exif` wypełnione) — podpis z danych aparatu w podglądzie'
		).toBe(true);
		expect(
			dane.some((zdjecie) => wartosciExif(zdjecie).every((wartosc) => wartosc === null)),
			'zdjęcie bez EXIF-u (wszystkie pola `exif` null) — przy nim podpis z danych aparatu ma być ukryty'
		).toBe(true);
		// Link „Zapytaj o podobny retusz” (tests/galeria.spec.ts): opisy ze znakami, które w adresie trzeba zakodować („&”, cudzysłów „ ”).
		for (const opis of OPISY_ZE_ZNAKAMI_DO_ZAKODOWANIA) {
			expect(dane.map((zdjecie) => zdjecie.opis), `zdjęcie z opisem „${opis}” (link „Zapytaj o podobny retusz” — kodowanie adresu)`).toContain(opis);
		}

		await page.goto('/');
		await expect(page.locator('[data-porownanie-suwak]'), 'suwak przed/po na stronie głównej (para w tych samych proporcjach)').toHaveCount(1);

		// Build testowy ustawia testowy klucz Turnstile. Bez niego poczekajNaTokenTurnstile() (pomocnicze.ts)
		// i asercje w kontakt.spec.ts oraz csp.spec.ts po cichu pomijałyby token.
		await page.goto('/kontakt/');
		await expect(
			page.getByTestId('contact-form'),
			'Formularz bez włączonego Turnstile — build testowy powinien ustawić testowy PUBLIC_TURNSTILE_SITE_KEY (scripts/build-testowy.mjs)'
		).toHaveAttribute('data-turnstile-enabled', 'true');
	});
});
