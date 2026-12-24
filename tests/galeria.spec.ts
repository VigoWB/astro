import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { formatujExif } from '../src/lib/exif.ts';
import { odmienZdjecia } from '../src/lib/odmiana.ts';
import { LIMIT_WYROZNIONYCH } from '../src/lib/stronaGlowna.ts';
import { PORCJA_GALERII } from '../src/lib/kolejnoscGalerii.ts';
import { adresZapytania } from '../src/lib/zapytanie.ts';
import { test, expect, kolejnoscNaStronieTestowej, poczekajNaZdjecie, pokazanyPlik, plikiWersji, podstawAtrapeTurnstile, OPISY_ZE_ZNAKAMI_DO_ZAKODOWANIA } from './pomocnicze';

// Oczekiwane liczby test liczy sam — z atrybutów kart (data-kategoria) i z data-na-strone —
// zamiast wpisywać dzisiejsze dane na sztywno. Przypadki potrzebne testom (kategorie, wersje „przed”,
// więcej zdjęć niż jedna porcja) gwarantują dane testowe (tests/dane/galeria.json, pilnuje ich
// tests/dane-testowe.spec.ts). Brak takiego przypadku na stronie to błąd testu, nie pominięcie.

// Dane testowe, z których powstaje strona (tests/dane/galeria.json, patrz scripts/build-testowy.mjs). Oczekiwane liczby
// w testach „Załaduj więcej” wynikają z nich, a nie ze strony: gdyby strona zgubiła zdjęcie, test by to zauważył.
interface ZdjecieTestowe {
	opis: string;
	kategorie: string[];
	wyroznione?: boolean;
	paraSuwaka?: boolean;
	najlepsze?: boolean;
	exif?: Parameters<typeof formatujExif>[0];
}
const daneTestowe = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'dane', 'galeria.json'), 'utf8')) as ZdjecieTestowe[];
// Kolejność kart na stronie /galeria/ (build testowy ma stałą kolejność: najlepsze z pliku, potem reszta z pliku — patrz
// kolejnoscNaStronieTestowej w pomocnicze.ts). Testy zależne od miejsca karty biorą je stąd, a nie z kolejności samego pliku.
const kolejnoscNaStronie = kolejnoscNaStronieTestowej(daneTestowe);
const ileWDanychWKategorii = (kategoria: string) => daneTestowe.filter((zdjecie) => zdjecie.kategorie.includes(kategoria)).length;

const karty = (page: Page) => page.getByTestId('gallery-item');
// Karty, które są w układzie strony (bez ukrycia przez filtr albo "Załaduj więcej").
// Playwright liczy jako widoczne także karty z opacity 0 — to, czy naprawdę się
// pokazały, sprawdza osobny test "karty i miniatury naprawdę się pokazują".
const widoczneKarty = (page: Page) => karty(page).filter({ visible: true });
const przyciskFiltra = (page: Page, nazwa: string) =>
	page.getByTestId('gallery-filters').getByRole('button', { name: nazwa, exact: true });
const zdjecieLightboxa = (page: Page) => page.locator('#lightbox-img');
const linkZapytaj = (page: Page) => page.getByTestId('lightbox-zapytaj');
const NAPIS_LINKU_ZAPYTAJ = 'Zapytaj o podobny retusz';

async function naStrone(page: Page): Promise<number> {
	return Number(await page.locator('#galeria-grid').getAttribute('data-na-strone'));
}

// Nazwy kategorii z paska filtrów (bez "Wszystkie").
async function nazwyKategorii(page: Page): Promise<string[]> {
	const nazwy = await page
		.getByTestId('gallery-filters')
		.getByRole('button')
		.evaluateAll((przyciski) => przyciski.map((p) => (p as HTMLElement).dataset.filter ?? ''));
	return nazwy.filter((nazwa) => nazwa && nazwa !== 'Wszystkie');
}

// Ile kart ma daną kategorię (data-kategoria to lista zapisana jako JSON).
async function liczbaWKategorii(page: Page, kategoria: string): Promise<number> {
	const listy = await karty(page).evaluateAll((el) =>
		el.map((karta) => JSON.parse((karta as HTMLElement).dataset.kategoria || '[]') as string[])
	);
	return listy.filter((lista) => lista.includes(kategoria)).length;
}

// Pierwsza kategoria, której liczba zdjęć spełnia warunek (albo "", gdy żadna).
async function kategoriaGdzie(page: Page, warunek: (ile: number) => boolean): Promise<string> {
	for (const nazwa of await nazwyKategorii(page)) {
		if (warunek(await liczbaWKategorii(page, nazwa))) return nazwa;
	}
	return '';
}

// Kategorie widocznej karty na danej pozycji (liczonej od zera).
async function kategorieKarty(page: Page, indeks: number): Promise<string[]> {
	return JSON.parse((await widoczneKarty(page).nth(indeks).getAttribute('data-kategoria')) ?? '[]');
}

// Karty i miniatury w pełni widoczne: opacity 1, bez przesunięcia i rozmycia. Playwright liczy kartę z opacity 0
// jako widoczną, więc przezroczystość sprawdzamy przez toHaveCSS, a nie przez toBeVisible.
async function sprawdzKartyWidoczne(lista: Locator[]) {
	// Pętla po pustej liście przechodzi bez sprawdzenia czegokolwiek, więc pusta lista to błąd testu.
	expect(lista.length, 'Lista kart do sprawdzenia jest pusta — pętla niczego by nie sprawdziła (dane testowe mają zdjęcia, więc strona ich nie pokazuje)').toBeGreaterThan(0);
	for (const karta of lista) {
		await expect(karta).toBeVisible();
		await expect(karta).toHaveCSS('opacity', '1');
		await expect(karta).toHaveCSS('translate', /^(none|0px( 0px)*)$/);
		await expect(karta.locator('img')).toHaveCSS('opacity', '1');
		await expect(karta.locator('img')).toHaveCSS('filter', 'none');
	}
}

test.describe('Galeria', () => {
	test.beforeEach(async ({ page }) => {
		// goto czeka na zdarzenie "load" — skrypt galerii jest już wtedy uruchomiony.
		await page.goto('/galeria/');
	});

	// Kolejność kart: najlepsze na górze, potem reszta. Oczekiwane opisy liczymy z danych (kolejnoscNaStronie — filtr po `najlepsze`),
	// a nie przez ulozGalerie(): inaczej kod sprawdzałby sam siebie. DSC_0012 jest najlepsze, choć w pliku stoi na końcu — dlatego
	// ten test odróżnia „najlepsze na górze” od zwykłej kolejności z pliku.
	test('kolejność kart: najlepsze zdjęcia na górze, potem reszta (obie grupy w kolejności z danych)', async ({ page }) => {
		const opisy = await karty(page).evaluateAll((el) => el.map((karta) => karta.getAttribute('data-opis')));
		expect(opisy, 'Kolejność kart na /galeria/ nie jest taka: najlepsze (z `najlepsze` w danych), potem reszta — sprawdź ulozGalerie() w galeria.astro i podmianę losowania w scripts/build-testowy.mjs').toEqual(
			kolejnoscNaStronie.map((zdjecie) => zdjecie.opis)
		);
	});

	test('pierwsza porcja (przed „Załaduj więcej”) ma PORCJA_GALERII kart i zawiera wszystkie najlepsze zdjęcia', async ({ page }) => {
		expect(await naStrone(page), 'Porcja galerii (data-na-strone) to nie PORCJA_GALERII z src/lib/kolejnoscGalerii.ts — sprawdź Galeria.astro').toBe(PORCJA_GALERII);
		await expect(widoczneKarty(page), `Na start ma być widocznych ${PORCJA_GALERII} kart`).toHaveCount(PORCJA_GALERII);
		const najlepsze = daneTestowe.filter((zdjecie) => zdjecie.najlepsze).map((zdjecie) => zdjecie.opis);
		expect(najlepsze.length, 'Dane testowe nie mają zdjęć z `najlepsze` — pilnuje tego dane-testowe.spec.ts').toBeGreaterThan(0);
		const opisyNaStart = await widoczneKarty(page).evaluateAll((el) => el.map((karta) => karta.getAttribute('data-opis')));
		expect(opisyNaStart, 'Nie wszystkie najlepsze zdjęcia są w pierwszej porcji galerii').toEqual(expect.arrayContaining(najlepsze));
	});

	test('filtr kategorii: każdy przycisk pokazuje wszystkie zdjęcia ze swojej kategorii i tylko je', async ({ page }) => {
		const kategorie = await nazwyKategorii(page);
		expect(kategorie.length, 'Pasek filtrów bez kategorii — dane testowe je mają, więc zgubiła je strona (sprawdź Galeria.astro i kategorie.ts)').toBeGreaterThan(0);
		const porcja = await naStrone(page);

		for (const kategoria of kategorie) {
			const przycisk = przyciskFiltra(page, kategoria);
			await przycisk.click();
			await expect(przycisk).toHaveAttribute('aria-pressed', 'true');
			await expect(przyciskFiltra(page, 'Wszystkie')).toHaveAttribute('aria-pressed', 'false');

			const pasujace = await liczbaWKategorii(page, kategoria);
			expect(pasujace, `Przycisk "${kategoria}" nie ma w galerii żadnego zdjęcia`).toBeGreaterThan(0);
			// Widać WSZYSTKIE zdjęcia z kategorii (do wielkości porcji), a nie np. tylko pierwsze.
			await expect(widoczneKarty(page)).toHaveCount(Math.min(pasujace, porcja));
			for (let i = 0; i < Math.min(pasujace, porcja); i++) {
				expect(await kategorieKarty(page, i), `Karta spoza kategorii "${kategoria}"`).toContain(kategoria);
			}
		}
	});

	test('filtr "Wszystkie" przywraca pierwszą porcję zdjęć i licznik "Załaduj więcej"', async ({ page }) => {
		const [kategoria] = await nazwyKategorii(page);
		expect(kategoria, 'Pasek filtrów bez kategorii — dane testowe je mają, więc zgubiła je strona (sprawdź Galeria.astro i kategorie.ts)').toBeTruthy();
		const porcja = await naStrone(page);
		const wszystkie = await karty(page).count();

		await przyciskFiltra(page, kategoria).click();
		await przyciskFiltra(page, 'Wszystkie').click();

		await expect(przyciskFiltra(page, 'Wszystkie')).toHaveAttribute('aria-pressed', 'true');
		await expect(przyciskFiltra(page, kategoria)).toHaveAttribute('aria-pressed', 'false');
		await expect(widoczneKarty(page)).toHaveCount(Math.min(wszystkie, porcja));
		await expect(page.getByTestId('load-more-count')).toHaveText(String(Math.max(wszystkie - porcja, 0)));
	});

	// Liczy wywołania document.startViewTransition w atrybucie data-przejscia na <html>.
	async function liczPrzejscia(page: Page) {
		await page.evaluate(() => {
			if (!('startViewTransition' in document)) return;
			const oryginal = document.startViewTransition.bind(document);
			document.startViewTransition = (...argumenty: Parameters<Document['startViewTransition']>) => {
				const html = document.documentElement;
				html.dataset.przejscia = String(Number(html.dataset.przejscia ?? '0') + 1);
				return oryginal(...argumenty);
			};
		});
	}

	// Czeka, aż po View Transitions znikną nazwy przejść (view-transition-name) — są potrzebne tylko w trakcie przejścia.
	async function poczekajNaKoniecPrzejscia(page: Page) {
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						Array.from(document.querySelectorAll<HTMLElement>('[style]')).filter((el) =>
							el.style.getPropertyValue('view-transition-name')
						).length
				)
			)
			.toBe(0);
	}

	test('zmiana filtra idzie płynnym przejściem (View Transitions), a po nim nic nie ma nazwy przejścia', async ({ page }) => {
		const [kategoria] = await nazwyKategorii(page);
		expect(kategoria, 'Pasek filtrów bez kategorii — dane testowe je mają, więc zgubiła je strona (sprawdź Galeria.astro i kategorie.ts)').toBeTruthy();
		test.skip(!(await page.evaluate(() => 'startViewTransition' in document)), 'Przeglądarka bez View Transitions');
		await liczPrzejscia(page);

		await przyciskFiltra(page, kategoria).click();
		await expect(przyciskFiltra(page, kategoria)).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('html')).toHaveAttribute('data-przejscia', '1');
		await poczekajNaKoniecPrzejscia(page);
	});

	// Każde kolejne kliknięcie pomija trwające przejście. Bez przejscie.ready.catch() w Galeria.astro w konsoli zostaje wtedy
	// czerwony błąd (AbortError). Wszystkie kliknięcia w jednym kroku skryptu — z przerwami przejścia zdążyłyby się skończyć.
	test('szybkie kliknięcia w filtry nie zostawiają błędów w konsoli', async ({ page }) => {
		test.skip(!(await page.evaluate(() => 'startViewTransition' in document)), 'Przeglądarka bez View Transitions');
		const bledy: string[] = [];
		page.on('pageerror', (blad) => bledy.push(blad.message));
		await liczPrzejscia(page);
		const przyciski = page.getByTestId('gallery-filters').getByRole('button');
		const ile = await przyciski.count();
		expect(ile, 'Za mało przycisków filtrów, żeby jedno przejście przerwało drugie — dane testowe mają więcej kategorii').toBeGreaterThan(1);

		await przyciski.evaluateAll((lista) => lista.forEach((przycisk) => (przycisk as HTMLElement).click()));

		await expect(przyciski.last()).toHaveAttribute('aria-pressed', 'true');
		await expect(page.locator('html'), 'Nie każde kliknięcie zaczęło przejście — test niczego by nie sprawdził').toHaveAttribute('data-przejscia', String(ile));
		await poczekajNaKoniecPrzejscia(page);
		expect(bledy, 'Błędy na stronie po szybkiej zmianie filtrów').toEqual([]);
	});

	test('przy ograniczonym ruchu filtr zmienia się od razu, bez przejścia', async ({ page }) => {
		const [kategoria] = await nazwyKategorii(page);
		expect(kategoria, 'Pasek filtrów bez kategorii — dane testowe je mają, więc zgubiła je strona (sprawdź Galeria.astro i kategorie.ts)').toBeTruthy();
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.reload();
		await liczPrzejscia(page);

		await przyciskFiltra(page, kategoria).click();
		await expect(przyciskFiltra(page, kategoria)).toHaveAttribute('aria-pressed', 'true');
		expect(await page.locator('html').getAttribute('data-przejscia')).toBeNull();
	});

	test('"Załaduj więcej": pokazuje kolejną porcję zdjęć, a licznik zgadza się z rzeczywistością', async ({ page }) => {
		const porcja = await naStrone(page);
		// Liczby wynikają z tests/dane/galeria.json (12 zdjęć) i z porcji (8): po jednym kliknięciu widać wszystkie zdjęcia,
		// licznik pokazuje 0, a przycisk znika. Zmieniasz dane albo porcję — popraw oczekiwania poniżej, a nie chowaj ich w warunku.
		const wszystkie = daneTestowe.length;
		expect(wszystkie, 'Dane testowe (tests/dane/galeria.json) mają mniej zdjęć niż jedna porcja — test „Załaduj więcej” nie ma czego doładować').toBeGreaterThan(porcja);
		expect(wszystkie, 'Dane testowe (tests/dane/galeria.json) nie mieszczą się w dwóch porcjach — po jednym kliknięciu zostałoby jeszcze coś do doładowania; ten test zakłada, że nie, więc rozbuduj go').toBeLessThanOrEqual(porcja * 2);
		await expect(karty(page), 'Strona ma inną liczbę kart niż tests/dane/galeria.json — sprawdź Galeria.astro i galeria.ts').toHaveCount(wszystkie);

		const licznik = page.getByTestId('load-more-count');

		// Na start widać dokładnie jedną porcję, a licznik pokazuje, ile zostało.
		await expect(widoczneKarty(page)).toHaveCount(porcja);
		await expect(licznik).toHaveText(String(wszystkie - porcja));

		await page.getByTestId('load-more-btn').click();

		// Doszły wszystkie pozostałe zdjęcia, licznik zszedł do zera, a przycisk zniknął — nie ma już czego doładowywać.
		await expect(widoczneKarty(page)).toHaveCount(wszystkie);
		await expect(licznik).toHaveText('0');
		await expect(page.getByTestId('load-more-container')).toBeHidden();
	});

	test('zmiana filtra po "Załaduj więcej" zaczyna od pierwszej porcji, a licznik się zgadza', async ({ page }) => {
		const porcja = await naStrone(page);
		const wszystkie = daneTestowe.length;
		expect(wszystkie, 'Dane testowe (tests/dane/galeria.json) mają mniej zdjęć niż jedna porcja — test „Załaduj więcej” nie ma czego doładować').toBeGreaterThan(porcja);
		expect(wszystkie, 'Dane testowe (tests/dane/galeria.json) nie mieszczą się w dwóch porcjach — ten test zakłada, że po jednym kliknięciu widać wszystkie zdjęcia').toBeLessThanOrEqual(porcja * 2);

		// Filtrujemy po kategorii, która ma więcej zdjęć niż jedna porcja (w danych: „Zegarki”, 9 przy porcji 8). Pierwsza kategoria
		// z paska („Pióra”, 1 zdjęcie) nie odróżniałaby „od pierwszej porcji” od „z rozwiniętej listy” — w obu przypadkach widać 1 zdjęcie.
		const duza = await kategoriaGdzie(page, (ile) => ile > porcja);
		expect(duza, `Żadna kategoria nie ma więcej niż ${porcja} zdjęć — tests/dane/galeria.json ma taką, więc strona gubi zdjęcia lub kategorie`).toBeTruthy();
		// I kategorię, która mieści się w jednej porcji (w danych: „Spinki”, 3) — przy niej przycisk „Załaduj więcej” znika.
		const mala = await kategoriaGdzie(page, (ile) => ile >= 2 && ile <= porcja);
		expect(mala, `Żadna kategoria nie ma od 2 do ${porcja} zdjęć — tests/dane/galeria.json ma taką, więc strona gubi zdjęcia lub kategorie`).toBeTruthy();
		const wDuzej = ileWDanychWKategorii(duza);
		const wMalej = ileWDanychWKategorii(mala);

		const licznik = page.getByTestId('load-more-count');
		const kontener = page.getByTestId('load-more-container');

		await page.getByTestId('load-more-btn').click();
		await expect(widoczneKarty(page)).toHaveCount(wszystkie);

		// Filtr po dużej kategorii: liczone od pierwszej porcji (8 zdjęć), a nie od rozwiniętej listy (wtedy byłoby 9 i bez przycisku).
		await przyciskFiltra(page, duza).click();
		await expect(widoczneKarty(page)).toHaveCount(porcja);
		await expect(licznik).toHaveText(String(wDuzej - porcja));
		await expect(kontener).toBeVisible();

		// Filtr po małej kategorii: wszystkie jej zdjęcia mieszczą się w jednej porcji, więc przycisk znika.
		await przyciskFiltra(page, mala).click();
		await expect(widoczneKarty(page)).toHaveCount(wMalej);
		await expect(licznik).toHaveText('0');
		await expect(kontener).toBeHidden();

		// Powrót do "Wszystkie": znowu jedna porcja i przycisk z poprawnym licznikiem.
		await przyciskFiltra(page, 'Wszystkie').click();
		await expect(widoczneKarty(page)).toHaveCount(porcja);
		await expect(licznik).toHaveText(String(wszystkie - porcja));
		await expect(kontener).toBeVisible();
	});

	test('"Załaduj więcej" przy włączonym filtrze dokłada tylko zdjęcia z tej kategorii', async ({ page }) => {
		const porcja = await naStrone(page);
		const kategoria = await kategoriaGdzie(page, (ile) => ile > porcja);
		expect(kategoria, `Żadna kategoria nie ma więcej niż ${porcja} zdjęć — dane testowe mają taką, więc strona gubi zdjęcia lub kategorie`).toBeTruthy();
		const pasujace = await liczbaWKategorii(page, kategoria);

		await przyciskFiltra(page, kategoria).click();
		await expect(widoczneKarty(page)).toHaveCount(porcja);
		await expect(page.getByTestId('load-more-count')).toHaveText(String(pasujace - porcja));

		await page.getByTestId('load-more-btn').click();
		await expect(widoczneKarty(page)).toHaveCount(Math.min(pasujace, porcja * 2));
		for (let i = 0; i < Math.min(pasujace, porcja * 2); i++) {
			expect(await kategorieKarty(page, i), `Karta spoza kategorii "${kategoria}"`).toContain(kategoria);
		}
	});

	// Odstęp (w px) między najniżej położoną widoczną kartą a stopką.
	// Zwraca null, gdy nie ma żadnej widocznej karty (nie ma czego mierzyć).
	async function odstepOdStopki(page: Page): Promise<number | null> {
		return page.evaluate(() => {
			const doly = Array.from(document.querySelectorAll<HTMLElement>('[data-gallery-item]'))
				.filter((karta) => karta.getClientRects().length > 0)
				.map((karta) => karta.getBoundingClientRect().bottom);
			if (doly.length === 0) return null;
			return document.querySelector('footer')!.getBoundingClientRect().top - Math.max(...doly);
		});
	}

	// Odstęp nad stopką dawał kiedyś tylko margines przycisku "Załaduj więcej" — znikał razem z nim.
	// Ograniczony ruch: karty stoją od razu na swoim miejscu (bez wjeżdżania z dołu), więc pomiar jest dokładny.
	test('odstęp nad stopką zostaje, gdy po "Załaduj więcej" znika przycisk', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.reload();
		const zaladujWiecej = page.getByTestId('load-more-btn');
		await expect(zaladujWiecej, 'Przycisk "Załaduj więcej" się nie pokazał — dane testowe mają więcej zdjęć niż jedna porcja, więc zgubiła go strona').toBeVisible();

		// Kliknięć jest tyle, ile porcji w danych (plus jedno zapasowe), a nie „do skutku” — przycisk, który nigdy nie znika, nie zawiesi testu.
		const maksKlikniec = Math.ceil(daneTestowe.length / (await naStrone(page))) + 1;
		for (let klikniec = 0; klikniec < maksKlikniec && (await zaladujWiecej.isVisible()); klikniec++) {
			await zaladujWiecej.click();
		}
		await expect(
			zaladujWiecej,
			`Przycisk "Załaduj więcej" dalej jest widoczny po ${maksKlikniec} kliknięciach — dane testowe (${daneTestowe.length} zdjęć) mieszczą się w mniejszej liczbie porcji, więc strona nie chowa przycisku`
		).toBeHidden();
		const odstep = await odstepOdStopki(page);
		expect(odstep, 'Brak widocznych kart — pomiaru odstępu nie da się zrobić').not.toBeNull();
		expect(odstep!).toBeGreaterThanOrEqual(40);
	});

	test('odstęp nad stopką zostaje po wybraniu filtra, w którym zdjęcia mieszczą się w jednej porcji', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.reload();
		const porcja = await naStrone(page);
		const kategoria = await kategoriaGdzie(page, (ile) => ile <= porcja);
		expect(kategoria, `Każda kategoria ma więcej niż ${porcja} zdjęć — dane testowe mają kategorię mieszczącą się w jednej porcji`).toBeTruthy();

		await przyciskFiltra(page, kategoria).click();
		await expect(page.getByTestId('load-more-container')).toBeHidden();
		const odstep = await odstepOdStopki(page);
		expect(odstep, 'Brak widocznych kart — pomiaru odstępu nie da się zrobić').not.toBeNull();
		expect(odstep!).toBeGreaterThanOrEqual(40);
	});

	test('karty i miniatury naprawdę się pokazują po przewinięciu (animacja wejścia i wczytanie)', async ({ page }) => {
		const wszystkieWidoczne = await widoczneKarty(page).all();
		expect(wszystkieWidoczne.length, 'Brak widocznych kart — pętla niczego by nie sprawdziła (dane testowe mają zdjęcia, więc strona ich nie pokazuje)').toBeGreaterThan(0);
		for (const karta of wszystkieWidoczne) {
			await karta.evaluate((el) => el.scrollIntoView({ block: 'center' }));
			await expect(karta).toHaveCSS('opacity', '1');
			await expect(karta.locator('img')).toHaveCSS('opacity', '1');
		}
	});

	test('przy ograniczonym ruchu (prefers-reduced-motion) karty widać od razu, bez przewijania', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.setViewportSize({ width: 375, height: 400 });
		await page.reload();

		const ostatnia = widoczneKarty(page).last();
		// Sens testu: ostatnia karta jest poza ekranem — z animacją czekałaby na przewinięcie.
		const pozaEkranem = await ostatnia.evaluate((el) => el.getBoundingClientRect().top > window.innerHeight);
		expect(pozaEkranem, 'Wszystkie karty mieszczą się na ekranie 375×400 — dane testowe mają ich więcej, więc strona pokazuje za mało zdjęć').toBeTruthy();
		await expect(ostatnia).toHaveCSS('opacity', '1');
	});

	test('z działającym skryptem karty pod ekranem dalej wjeżdżają, a te na ekranie widać od razu', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'no-preference' });
		await page.setViewportSize({ width: 375, height: 400 });
		await page.reload();

		const widoczne = widoczneKarty(page);
		const ostatnia = widoczne.last();
		const maKlaseWejscia = /(^|\s)opacity-0(\s|$)/;
		// Sens testu: ostatnia karta jest poza ekranem — to ona ma czekać na przewinięcie.
		const pozaEkranem = await ostatnia.evaluate((el) => el.getBoundingClientRect().top > window.innerHeight);
		expect(pozaEkranem, 'Wszystkie karty mieszczą się na ekranie 375×400 — dane testowe mają ich więcej, więc strona pokazuje za mało zdjęć').toBeTruthy();
		// Klasa i przezroczystość to też znak, że skrypt galerii już ruszył (bez niego karta byłaby widoczna).
		await expect(ostatnia).toHaveClass(maKlaseWejscia);
		await expect(ostatnia).toHaveCSS('opacity', '0');

		// Karty, które są na ekranie, pokazują się od razu: bez klasy wejścia i w pełni widoczne.
		const naEkranie = await widoczne.evaluateAll((el) =>
			el.flatMap((karta, indeks) => (karta.getBoundingClientRect().top < window.innerHeight ? [indeks] : []))
		);
		expect(naEkranie.length, 'Żadna karta nie jest na ekranie 375×400 — strona nie pokazuje zdjęć na starcie').toBeGreaterThan(0);
		for (const indeks of naEkranie) {
			const karta = widoczne.nth(indeks);
			await expect(karta, `Karta ${indeks + 1} jest na ekranie, a ma klasę wejścia`).not.toHaveClass(maKlaseWejscia);
			await expect(karta).toHaveCSS('opacity', '1');
		}

		// Po przewinięciu karta spod ekranu wjeżdża i staje się w pełni widoczna.
		await ostatnia.evaluate((el) => el.scrollIntoView({ block: 'center' }));
		await expect(ostatnia).toHaveCSS('opacity', '1');
	});

	test('lightbox: pokazuje zmniejszone zdjęcie z naszej domeny, a nie oryginał z R2', async ({ page, baseURL }) => {
		const karta = karty(page).first();
		await karta.click();

		const zdjecie = zdjecieLightboxa(page);
		await expect(zdjecie).toBeVisible();

		// Poczekaj, aż przeglądarka wybierze i wczyta plik z srcset.
		await poczekajNaZdjecie(zdjecie);
		const { adres, szerokosc } = await zdjecie.evaluate((img: HTMLImageElement) => ({
			adres: img.currentSrc,
			szerokosc: img.naturalWidth,
		}));

		expect(adres.startsWith(`${baseURL}/_astro/`)).toBe(true);
		expect(adres).toMatch(/\.webp$/);
		expect(szerokosc).toBeLessThanOrEqual(1920);

		// Wersja "przed" (jeśli jest) też pochodzi z /_astro/, a nie z R2.
		for (const plik of await plikiWersji(karta, 'przed')) {
			expect(plik).toMatch(/^\/_astro\/.+\.webp$/);
		}
	});

	test('lightbox: przełącznik "Pokaż przed" działa klawiaturą i pokazuje wersję "przed" tego zdjęcia', async ({ page }) => {
		const karta = karty(page).first();
		expect(await karta.getAttribute('data-przed'), 'Pierwsze zdjęcie bez wersji "przed" — dane testowe ją mają, więc zgubiła ją strona (sprawdź Karta.astro)').toBeTruthy();

		await karta.click();

		const zdjecie = zdjecieLightboxa(page);
		const przelacznik = page.getByTestId('lightbox-przelacznik');

		await expect(przelacznik).toBeVisible();
		await expect(przelacznik).toHaveAttribute('aria-pressed', 'false');
		await poczekajNaZdjecie(zdjecie);
		const plikiPo = await plikiWersji(karta, 'po');
		const plikiPrzed = await plikiWersji(karta, 'przed');
		expect(plikiPo).toContain(await pokazanyPlik(zdjecie));

		// Klawiatura: dojście do przełącznika samym Tabem (jak ktoś bez myszki) i Enter.
		await expect(page.locator('#lightbox-close')).toBeFocused();
		for (let i = 0; i < 6 && !(await przelacznik.evaluate((el) => el === document.activeElement)); i++) {
			await page.keyboard.press('Tab');
		}
		await expect(przelacznik).toBeFocused();
		await page.keyboard.press('Enter');

		// Lightbox pokazuje wersję "przed" TEGO zdjęcia (a nie po prostu jakiś inny plik).
		await expect(przelacznik).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(async () => plikiPrzed.includes(await pokazanyPlik(zdjecie))).toBe(true);

		// Powrót do "po" tym samym przełącznikiem.
		await przelacznik.click();
		await expect(przelacznik).toHaveAttribute('aria-pressed', 'false');
		await expect.poll(async () => plikiPo.includes(await pokazanyPlik(zdjecie))).toBe(true);
	});

	test('lightbox: zdjęcie bez wersji "przed" nie ma przełącznika, a fokus z niego nie ginie', async ({ page }) => {
		const lista = widoczneKarty(page);
		const ile = await lista.count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);
		expect(await lista.first().getAttribute('data-przed'), 'Pierwsze zdjęcie bez wersji "przed" — dane testowe ją mają, więc zgubiła ją strona (sprawdź Karta.astro)').toBeTruthy();

		// W danych każde zdjęcie może mieć parę — drugiemu "zabieramy" ją na czas testu
		// (lightbox czyta te atrybuty karty dopiero przy pokazaniu zdjęcia).
		await lista.nth(1).evaluate((el) => {
			el.setAttribute('data-przed', '');
			el.setAttribute('data-przed-srcset', '');
			el.setAttribute('data-przed-sizes', '');
		});

		await lista.first().click();
		const przelacznik = page.getByTestId('lightbox-przelacznik');
		await expect(page.locator('#lightbox-close')).toBeFocused();
		await expect(przelacznik).toBeVisible();
		await przelacznik.focus();

		// Strzałka w prawo przy fokusie na przełączniku: następne zdjęcie nie ma "przed".
		await page.keyboard.press('ArrowRight');
		await expect(page.getByTestId('lightbox-licznik')).toHaveText(`2 / ${ile}`);
		await expect(przelacznik).toBeHidden();
		// Fokus przechodzi na zdjęcie, a nie spada na <body> (wtedy Tab wyszedłby na stronę pod spodem).
		await expect(zdjecieLightboxa(page)).toBeFocused();

		// Powrót do zdjęcia z parą: przełącznik wraca, ustawiony na "po".
		await page.keyboard.press('ArrowLeft');
		await expect(przelacznik).toBeVisible();
		await expect(przelacznik).toHaveAttribute('aria-pressed', 'false');
	});

	test('lightbox: poprzednie/następne, strzałki i licznik prowadzą po kolejnych widocznych zdjęciach', async ({ page }) => {
		// Nawigacja liczy tylko zdjęcia aktualnie widoczne (filtr, "Załaduj więcej") —
		// przy więcej niż jednej porcji to mniej niż wszystkie karty w HTML.
		const lista = widoczneKarty(page);
		const ile = await lista.count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);

		await lista.first().click();

		const licznik = page.getByTestId('lightbox-licznik');
		const poprzednie = page.getByTestId('lightbox-poprzednie');
		const nastepne = page.getByTestId('lightbox-nastepne');
		const opis = page.locator('#lightbox-opis');

		// Pierwsze zdjęcie: licznik "1 / N", "poprzednie" wyłączone.
		await expect(licznik).toHaveText(`1 / ${ile}`);
		await expect(poprzednie).toBeDisabled();
		await expect(nastepne).toBeEnabled();

		await nastepne.click();
		await expect(licznik).toHaveText(`2 / ${ile}`);
		await expect(poprzednie).toBeEnabled();
		// Lightbox pokazuje właśnie DRUGIE zdjęcie (jego plik i podpis), a nie jakiekolwiek inne.
		const plikiDrugiego = await plikiWersji(lista.nth(1), 'po');
		await expect.poll(async () => plikiDrugiego.includes(await pokazanyPlik(zdjecieLightboxa(page)))).toBe(true);
		await expect(opis).toHaveText((await lista.nth(1).getAttribute('data-opis')) ?? '');

		// Powrót strzałką klawiatury.
		await page.keyboard.press('ArrowLeft');
		await expect(licznik).toHaveText(`1 / ${ile}`);
		await expect(poprzednie).toBeDisabled();

		// Przejście na sam koniec listy (klawiaturą) — "następne" ma się wyłączyć.
		for (let i = 1; i < ile; i++) {
			await page.keyboard.press('ArrowRight');
		}
		await expect(licznik).toHaveText(`${ile} / ${ile}`);
		await expect(opis).toHaveText((await lista.last().getAttribute('data-opis')) ?? '');
		await expect(nastepne).toBeDisabled();
		await expect(poprzednie).toBeEnabled();

		// Na ostatnim zdjęciu strzałka w prawo nic nie robi (bez zawijania w kółko).
		await page.keyboard.press('ArrowRight');
		await expect(licznik).toHaveText(`${ile} / ${ile}`);
	});

	test('lightbox przy włączonym filtrze przegląda tylko zdjęcia z tej kategorii', async ({ page }) => {
		const kategoria = await kategoriaGdzie(page, (ile) => ile >= 2);
		expect(kategoria, 'Żadna kategoria nie ma co najmniej 2 zdjęć — dane testowe mają taką, więc strona gubi zdjęcia lub kategorie').toBeTruthy();
		const ile = Math.min(await liczbaWKategorii(page, kategoria), await naStrone(page));

		await przyciskFiltra(page, kategoria).click();
		const lista = widoczneKarty(page);
		await expect(lista).toHaveCount(ile);

		await lista.first().click();
		await expect(page.getByTestId('lightbox-licznik')).toHaveText(`1 / ${ile}`);
		for (let i = 1; i < ile; i++) {
			await page.keyboard.press('ArrowRight');
			await expect(page.locator('#lightbox-opis')).toHaveText((await lista.nth(i).getAttribute('data-opis')) ?? '');
		}
		await expect(page.getByTestId('lightbox-nastepne')).toBeDisabled();
	});

	test('lightbox: przy jednym widocznym zdjęciu nie ma strzałek ani licznika', async ({ page }) => {
		const kategoria = await kategoriaGdzie(page, (ile) => ile === 1);
		expect(kategoria, 'Żadna kategoria nie ma dokładnie jednego zdjęcia — dane testowe mają taką, więc strona gubi zdjęcia lub kategorie').toBeTruthy();

		await przyciskFiltra(page, kategoria).click();
		await expect(widoczneKarty(page)).toHaveCount(1);
		await widoczneKarty(page).first().click();

		await expect(page.getByRole('dialog', { name: 'Podgląd zdjęcia' })).toBeVisible();
		await expect(page.getByTestId('lightbox-poprzednie')).toBeHidden();
		await expect(page.getByTestId('lightbox-nastepne')).toBeHidden();
		await expect(page.getByTestId('lightbox-licznik')).toBeHidden();
	});

	test('lightbox: przełącznik "Pokaż przed" resetuje się po przejściu do kolejnego zdjęcia', async ({ page }) => {
		const lista = widoczneKarty(page);
		expect(await lista.count(), 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);
		expect(await lista.first().getAttribute('data-przed'), 'Pierwsze zdjęcie bez wersji "przed" — dane testowe ją mają, więc zgubiła ją strona (sprawdź Karta.astro)').toBeTruthy();

		await lista.first().click();

		const przelacznik = page.getByTestId('lightbox-przelacznik');
		await przelacznik.click();
		await expect(przelacznik).toHaveAttribute('aria-pressed', 'true');

		await page.getByTestId('lightbox-nastepne').click();
		// Następne zdjęcie startuje od wersji "po" — i przycisk, i samo zdjęcie.
		await expect(przelacznik).toHaveAttribute('aria-pressed', 'false');
		const plikiPo = await plikiWersji(lista.nth(1), 'po');
		await expect.poll(async () => plikiPo.includes(await pokazanyPlik(zdjecieLightboxa(page)))).toBe(true);
	});

	test('lightbox: przesunięcie palcem zmienia zdjęcie, a ruch w pionie i krótkie muśnięcie nie', async ({ page }) => {
		const ile = await widoczneKarty(page).count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);

		await widoczneKarty(page).first().click();

		const zdjecie = zdjecieLightboxa(page);
		const licznik = page.getByTestId('lightbox-licznik');
		await expect(licznik).toHaveText(`1 / ${ile}`);

		// Symulacja przesunięcia palcem bez potrzeby kontekstu z prawdziwym dotykiem —
		// odpalamy te same zdarzenia, które łapie skrypt galerii (touchstart/touchend
		// z changedTouches[0]). "identifier" jest wymagane przez konstruktor Touch.
		const przesun = async (odX: number, doX: number, odY = 200, doY = 200) => {
			await zdjecie.dispatchEvent('touchstart', { changedTouches: [{ identifier: 0, clientX: odX, clientY: odY }] });
			await zdjecie.dispatchEvent('touchend', { changedTouches: [{ identifier: 0, clientX: doX, clientY: doY }] });
		};

		await przesun(300, 200); // w lewo → następne
		await expect(licznik).toHaveText(`2 / ${ile}`);
		await przesun(200, 300); // w prawo → poprzednie
		await expect(licznik).toHaveText(`1 / ${ile}`);

		await przesun(300, 280); // za krótko (poniżej progu 50 px) → bez zmiany
		await przesun(300, 220, 100, 400); // bardziej w pionie niż w poziomie (np. przewijanie) → bez zmiany
		await expect(licznik).toHaveText(`1 / ${ile}`);
	});

	test('lightbox: zamyka się przyciskiem × i kliknięciem w tło, a strona pod spodem znów się przewija', async ({ page }) => {
		const lightbox = page.getByRole('dialog', { name: 'Podgląd zdjęcia' });
		const strona = page.locator('html');

		await karty(page).first().click();
		await expect(lightbox).toBeVisible();
		// Pod otwartym lightboksem strona się nie przewija.
		await expect(strona).toHaveCSS('overflow', 'hidden');

		await page.getByRole('button', { name: 'Zamknij podgląd' }).click();
		await expect(lightbox).toBeHidden();
		await expect(strona).not.toHaveCSS('overflow', 'hidden');

		await karty(page).first().click();
		await expect(lightbox).toBeVisible();
		await lightbox.click({ position: { x: 5, y: 5 } }); // róg czarnego tła, poza zdjęciem i przyciskami
		await expect(lightbox).toBeHidden();
	});
	// Otwiera podgląd tak, jak w Safari i z VoiceOverem na iPhonie: kliknięcie nie daje karcie fokusu,
	// więc w chwili otwarcia aktywny element to <body>.
	async function otworzBezFokusu(karta: Locator) {
		const fokusNaBody = await karta.evaluate((el) => {
			(document.activeElement as HTMLElement | null)?.blur();
			(el as HTMLElement).click();
			return document.activeElement === document.body;
		});
		expect(fokusNaBody, 'Sens testu: w chwili otwarcia podglądu fokus ma być na <body>, jak w Safari').toBe(true);
	}

	const lightbox = (page: Page) => page.getByRole('dialog', { name: 'Podgląd zdjęcia' });

	const SPOSOBY_ZAMKNIECIA: [string, (page: Page) => Promise<void>][] = [
		['Esc', (page) => page.keyboard.press('Escape')],
		['przycisk „Zamknij podgląd”', (page) => page.getByRole('button', { name: 'Zamknij podgląd' }).click()],
		['kliknięcie w tło', (page) => lightbox(page).click({ position: { x: 5, y: 5 } })],
	];

	for (const [nazwa, zamknij] of SPOSOBY_ZAMKNIECIA) {
		test(`lightbox: po zamknięciu (${nazwa}) fokus wraca na kartę ostatnio oglądanego zdjęcia, nawet gdy otwarto bez fokusu`, async ({ page }) => {
			const lista = widoczneKarty(page);
			const ile = await lista.count();
			expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(3);

			await otworzBezFokusu(lista.first());
			await expect(page.locator('#lightbox-close')).toBeFocused();
			await page.keyboard.press('ArrowRight');
			await expect(page.getByTestId('lightbox-licznik')).toHaveText(`2 / ${ile}`);

			await zamknij(page);
			await expect(lightbox(page)).toBeHidden();
			// Fokus na drugiej karcie (tej, którą było widać na końcu), a nie na pierwszej ani na <body>.
			await expect(lista.nth(1)).toBeFocused();
		});
	}

	test('lightbox: gdy karta ostatniego zdjęcia jest niewidoczna, fokus idzie na kartę otwarcia, a potem na pierwszą widoczną', async ({ page }) => {
		expect(await widoczneKarty(page).count(), 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(4);
		// Karty wybieramy z pełnej listy (nie z widocznych) — po schowaniu karty numeracja widocznych by się przesunęła.
		const [pierwsza, , otwarcia, ostatnia] = [0, 1, 2, 3].map((i) => karty(page).nth(i));
		const ukryj = (...lista: Locator[]) => Promise.all(lista.map((karta) => karta.evaluate((el) => el.classList.add('hidden'))));

		// Podgląd otwarty z 3. karty, przejście na 4.; karta 4. znika (np. filtr zmieniony w innej karcie) → fokus na 3.
		await otworzBezFokusu(otwarcia);
		await page.keyboard.press('ArrowRight');
		await ukryj(ostatnia);
		await page.keyboard.press('Escape');
		await expect(lightbox(page)).toBeHidden();
		await expect(otwarcia).toBeFocused();

		// Znikają obie karty (otwarcia i ostatnia) → fokus na pierwszej widocznej.
		await ostatnia.evaluate((el) => el.classList.remove('hidden'));
		await otworzBezFokusu(otwarcia);
		await page.keyboard.press('ArrowRight');
		await ukryj(otwarcia, ostatnia);
		await page.keyboard.press('Escape');
		await expect(lightbox(page)).toBeHidden();
		await expect(pierwsza).toBeFocused();
	});

	test('lightbox: strzałki z Alt, Ctrl, Meta albo Shift nie zmieniają zdjęcia i zostają przeglądarce (bez preventDefault)', async ({ page }) => {
		const ile = await widoczneKarty(page).count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(3);
		await widoczneKarty(page).first().click();
		const licznik = page.getByTestId('lightbox-licznik');
		await page.keyboard.press('ArrowRight');
		await expect(licznik).toHaveText(`2 / ${ile}`);

		// Nasłuch na window działa po tym z document (bąbelkowanie), więc widzi, czy galeria zrobiła preventDefault.
		await page.evaluate(() => {
			window.addEventListener('keydown', (e) => {
				document.documentElement.dataset.keydownAnulowany = String(e.defaultPrevented);
			});
		});
		for (const modyfikator of ['Alt', 'Control', 'Meta', 'Shift']) {
			for (const strzalka of ['ArrowLeft', 'ArrowRight']) {
				await page.keyboard.press(`${modyfikator}+${strzalka}`);
				await expect(licznik, `${modyfikator}+${strzalka} zmieniło zdjęcie`).toHaveText(`2 / ${ile}`);
				await expect(page.locator('html'), `${modyfikator}+${strzalka}: galeria wywołała preventDefault`).toHaveAttribute('data-keydown-anulowany', 'false');
			}
		}

		// Zwykłe strzałki dalej działają.
		await page.keyboard.press('ArrowLeft');
		await expect(licznik).toHaveText(`1 / ${ile}`);
	});

	test('komunikat dla czytnika ekranu: pusty na starcie, po filtrze i po "Załaduj więcej" mówi, ile jest zdjęć', async ({ page }) => {
		const komunikat = page.locator('#galeria-komunikat');
		await expect(komunikat).toHaveAttribute('role', 'status');
		await expect(komunikat).toBeEmpty();

		const porcja = await naStrone(page);
		const wszystkie = await karty(page).count();
		const kategorie = await nazwyKategorii(page);
		expect(kategorie.length, 'Pasek filtrów bez kategorii — dane testowe je mają, więc zgubiła je strona (sprawdź Galeria.astro i kategorie.ts)').toBeGreaterThan(0);

		// Filtr: liczba wszystkich zdjęć z kategorii, a nie tylko widocznych w pierwszej porcji.
		for (const kategoria of [...kategorie, 'Wszystkie']) {
			const przycisk = przyciskFiltra(page, kategoria);
			await przycisk.click();
			await expect(przycisk).toHaveAttribute('aria-pressed', 'true');
			const pasujace = kategoria === 'Wszystkie' ? wszystkie : await liczbaWKategorii(page, kategoria);
			await expect(komunikat).toHaveText(`Filtr „${kategoria}”: ${pasujace} ${odmienZdjecia(pasujace)}.`);
		}

		// „Załaduj więcej”: ile doszło i ile jest teraz widocznych z ilu pasujących.
		expect(wszystkie, 'Dane testowe mają więcej zdjęć niż jedna porcja, a strona pokazuje ich mniej — sprawdź Galeria.astro i galeria.ts').toBeGreaterThan(porcja);
		await page.getByTestId('load-more-btn').click();
		const widocznych = Math.min(wszystkie, porcja * 2);
		const doszlo = widocznych - porcja;
		await expect(komunikat).toHaveText(
			`Wczytano ${doszlo} ${odmienZdjecia(doszlo)} więcej, razem ${widocznych} z ${wszystkie}.`
		);
	});

	// Dwuklik w kartę: pierwsze kliknięcie otwiera podgląd, a drugie trafia już w tło świeżo otwartego podglądu. Galeria.astro
	// zamyka podgląd po kliknięciu w tło tylko przy e.detail < 2 — bez tego warunku dwuklik otwierałby i od razu zamykał.
	// Zwykłe kliknięcie w tło (zamyka podgląd) sprawdza już test „zamyka się przyciskiem × i kliknięciem w tło” wyżej.
	test('lightbox: dwuklik w kartę otwiera podgląd i go nie zamyka', async ({ page }) => {
		// Okno komputera także w projekcie telefonu: dwuklik myszą to scenariusz komputera, a w oknie telefonu (393 px) zdjęcie
		// w podglądzie przykrywa całą pierwszą kartę, więc drugie kliknięcie nigdy nie trafiłoby w tło.
		await page.setViewportSize({ width: 1280, height: 720 });
		const karta = karty(page).first();

		// Drugie kliknięcie dwukliku trafia w to samo miejsce ekranu co pierwsze — ma więc trafić w tło podglądu, a nie w jego
		// zdjęcie czy przycisk (wtedy test przechodziłby także bez warunku e.detail < 2). Środek karty zwykle wypada na zdjęciu
		// podglądu, więc szukamy punktu karty, który po otwarciu podglądu jest jego tłem: otwieramy podgląd zwykłym kliknięciem,
		// sprawdzamy kilka punktów karty (elementFromPoint) i zamykamy.
		await karta.click();
		await expect(lightbox(page)).toBeVisible();
		const ramka = (await karta.boundingBox())!;
		const punktNaTle = await page.evaluate((r) => {
			const tlo = document.getElementById('lightbox');
			for (const wspolrzednaY of [0.1, 0.25, 0.5, 0.75, 0.9]) {
				for (const wspolrzednaX of [0.1, 0.25, 0.5, 0.75, 0.9]) {
					if (document.elementFromPoint(r.x + r.width * wspolrzednaX, r.y + r.height * wspolrzednaY) === tlo) {
						return { x: r.width * wspolrzednaX, y: r.height * wspolrzednaY };
					}
				}
			}
			return null;
		}, ramka);
		expect(punktNaTle, 'Żaden punkt pierwszej karty nie jest tłem otwartego podglądu (zdjęcie i przyciski przykrywają całą kartę) — test dwukliku nie ma gdzie kliknąć').not.toBeNull();
		await page.keyboard.press('Escape');
		await expect(lightbox(page)).toBeHidden();

		// Zapis kliknięć: sprawdzamy, że drugie kliknięcie (detail 2) naprawdę trafiło w tło podglądu.
		await page.evaluate(() => {
			document.documentElement.dataset.klikniecia = '[]';
			document.addEventListener(
				'click',
				(e) => {
					const zapis = JSON.parse(document.documentElement.dataset.klikniecia ?? '[]') as { detail: number; wTle: boolean }[];
					zapis.push({ detail: e.detail, wTle: e.target === document.getElementById('lightbox') });
					document.documentElement.dataset.klikniecia = JSON.stringify(zapis);
				},
				true
			);
		});

		await karta.dblclick({ position: punktNaTle! });

		await expect(lightbox(page), 'Dwuklik w kartę zamknął podgląd — drugie kliknięcie (w tło podglądu) nie może go zamykać (e.detail < 2 w Galeria.astro)').toBeVisible();
		const zapis = JSON.parse((await page.locator('html').getAttribute('data-klikniecia')) ?? '[]') as { detail: number; wTle: boolean }[];
		expect(
			zapis.some((klikniecie) => klikniecie.detail === 2 && klikniecie.wTle),
			`Drugie kliknięcie dwukliku nie trafiło w tło podglądu (${JSON.stringify(zapis)}) — test nie sprawdza warunku e.detail < 2`
		).toBe(true);
	});

	// Ogłoszenie dla czytnika ekranu: po każdej zmianie zdjęcia czytnik mówi „Zdjęcie 2 z N: opis” (aria-live), bo sam licznik
	// i podpis nie są ogłaszane. Format jest w Galeria.astro (oglosZdjecie).
	test('lightbox: ogłoszenie dla czytnika ekranu mówi „Zdjęcie X z N: opis” i zmienia się razem ze zdjęciem', async ({ page }) => {
		const lista = widoczneKarty(page);
		const ile = await lista.count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);
		const opisPierwszego = (await lista.nth(0).getAttribute('data-opis')) ?? '';
		const opisDrugiego = (await lista.nth(1).getAttribute('data-opis')) ?? '';
		expect(opisPierwszego, 'Pierwsze zdjęcie bez opisu — dane testowe go mają').not.toBe('');
		expect(opisDrugiego, 'Drugie zdjęcie bez opisu — dane testowe go mają').not.toBe('');

		const ogloszenie = page.locator('#lightbox-ogloszenie');
		await expect(ogloszenie, 'Ogłoszenie dla czytnika ekranu bez aria-live="polite" — czytnik nie przeczyta zmiany zdjęcia').toHaveAttribute('aria-live', 'polite');

		await lista.first().click();
		await expect(ogloszenie).toHaveText(`Zdjęcie 1 z ${ile}: ${opisPierwszego}`);

		await page.keyboard.press('ArrowRight');
		await expect(ogloszenie).toHaveText(`Zdjęcie 2 z ${ile}: ${opisDrugiego}`);
	});

	// Czytnik ekranu czyta tylko zmiany w regionie, który już jest widoczny. Dlatego zaraz po kliknięciu w kartę (ten sam krok
	// skryptu, zanim minie opóźnienie z oglosZdjecie) region ma być widoczny i jeszcze pusty, a tekst ma dojść dopiero potem.
	test('lightbox: ogłoszenie o pierwszym zdjęciu trafia do regionu, który już jest widoczny, a zamknięcie go czyści', async ({ page }) => {
		const lista = widoczneKarty(page);
		const ile = await lista.count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);
		const opis = (await lista.first().getAttribute('data-opis')) ?? '';
		expect(opis, 'Pierwsze zdjęcie bez opisu — dane testowe go mają').not.toBe('');
		const ogloszenie = page.locator('#lightbox-ogloszenie');

		// Dwa razy: przy drugim otwarciu w regionie mógłby zostać tekst z pierwszego.
		for (const otwarcie of ['pierwsze', 'drugie']) {
			const zarazPoKliknieciu = await lista.first().evaluate((karta) => {
				(karta as HTMLElement).click();
				const region = document.getElementById('lightbox-ogloszenie')!;
				return { widoczny: region.getClientRects().length > 0, tekst: region.textContent };
			});
			expect(zarazPoKliknieciu, `${otwarcie} otwarcie: zaraz po kliknięciu region ma być widoczny i pusty`).toEqual({ widoczny: true, tekst: '' });
			await expect(ogloszenie).toHaveText(`Zdjęcie 1 z ${ile}: ${opis}`);

			await page.keyboard.press('Escape');
			await expect(ogloszenie).toHaveText('');
		}
	});

	// Podpis z danych aparatu (EXIF) w podglądzie: tekst składa formatujExif() (src/lib/exif.ts) z pola `exif` zdjęcia,
	// a Karta.astro daje go w data-exif. Oczekiwany tekst liczymy z danych testowych tą samą funkcją, a nie wpisujemy
	// na sztywno (dziś pierwsze zdjęcie daje „ISO 100 • f/11 • 50mm • 1/80s”). Zdjęcie bez EXIF-u (wszystkie pola null)
	// nie ma podpisu: element zostaje w HTML-u, ale jest ukryty.
	test('lightbox: podpis z danych aparatu (EXIF) jak w danych, a przy zdjęciu bez EXIF-u podpisu nie ma', async ({ page }) => {
		const lista = widoczneKarty(page);
		const ile = await lista.count();
		// Pierwsza karta i miejsce zdjęcia bez EXIF-u liczymy w kolejności kart na stronie (kolejnoscNaStronie), nie z kolejności pliku.
		const oczekiwany = formatujExif(kolejnoscNaStronie[0].exif);
		expect(oczekiwany, 'Pierwsze zdjęcie na stronie testowej nie ma EXIF-u — dane testowe mają go mieć (pilnuje tego dane-testowe.spec.ts)').not.toBe('');
		const indeksBezExif = kolejnoscNaStronie.findIndex((zdjecie) => Object.values(zdjecie.exif ?? {}).every((wartosc) => wartosc === null));
		expect(indeksBezExif, 'Dane testowe nie mają zdjęcia bez EXIF-u (wszystkie pola `exif` null) — pilnuje tego dane-testowe.spec.ts').toBeGreaterThan(0);
		expect(indeksBezExif, 'Zdjęcie bez EXIF-u jest poza pierwszą porcją — test przechodzi tylko po widocznych zdjęciach').toBeLessThan(ile);

		const exif = page.locator('#lightbox-exif');
		await lista.first().click();
		await expect(exif).toBeVisible();
		await expect(exif).toHaveText(oczekiwany);

		for (let i = 0; i < indeksBezExif; i++) await page.keyboard.press('ArrowRight');
		await expect(page.getByTestId('lightbox-licznik')).toHaveText(`${indeksBezExif + 1} / ${ile}`);
		// Sprawdzamy, że to na pewno zdjęcie bez EXIF-u z danych (a nie przypadkowe inne).
		await expect(page.locator('#lightbox-opis')).toHaveText(kolejnoscNaStronie[indeksBezExif].opis);
		await expect(exif, 'Podpis z EXIF-em ma zostać w HTML-u (ukryty), a nie zniknąć z podglądu').toHaveCount(1);
		await expect(exif, 'Zdjęcie bez EXIF-u ma ukryty podpis z danymi aparatu').toBeHidden();
	});

	test('karta: podpis pokazuje się też przy fokusie z klawiatury, na tle co najmniej cien/75', async ({ page }) => {
		// Klawiatura: z ostatniego filtra jeden Tab na pierwszą kartę.
		await page.getByTestId('gallery-filters').getByRole('button').last().focus();
		const podpis = karty(page).first().getByTestId('podpis-karty');
		const naklada = podpis.locator('xpath=..');
		const przezroczystoscTla = () =>
			naklada.evaluate((el) => {
				const kolor = getComputedStyle(el).backgroundColor;
				const alfa = kolor.match(/\/\s*([\d.]+)\s*\)/);
				return alfa ? Number(alfa[1]) : 1;
			});
		await expect(podpis).toHaveCSS('opacity', '0');

		await page.keyboard.press('Tab');
		await expect(karty(page).first()).toBeFocused();
		await expect(podpis).toHaveCSS('opacity', '1');
		await expect.poll(przezroczystoscTla).toBeGreaterThanOrEqual(0.75);
		await expect(podpis).toHaveText((await karty(page).first().getAttribute('data-opis')) ?? '');
	});

	test('lightbox: „Pokaż przed” ma co najmniej 44×44 px, a wersja „przed” dostaje własny alt', async ({ page }) => {
		const karta = karty(page).first();
		const opis = (await karta.getAttribute('data-opis')) ?? '';
		expect(await karta.getAttribute('data-przed'), 'Pierwsze zdjęcie bez wersji "przed" — dane testowe ją mają, więc zgubiła ją strona (sprawdź Karta.astro)').toBeTruthy();
		await karta.click();

		const przelacznik = page.getByTestId('lightbox-przelacznik');
		await expect(przelacznik).toBeVisible();
		const ramka = await przelacznik.boundingBox();
		expect(ramka!.height).toBeGreaterThanOrEqual(44);
		expect(ramka!.width).toBeGreaterThanOrEqual(44);

		await expect(zdjecieLightboxa(page)).toHaveAttribute('alt', opis);
		await przelacznik.click();
		await expect(zdjecieLightboxa(page)).toHaveAttribute('alt', `${opis} — przed retuszem`);
		await przelacznik.click();
		await expect(zdjecieLightboxa(page)).toHaveAttribute('alt', opis);
	});

	// --- Link „Zapytaj o podobny retusz” (src/lib/zapytanie.ts, ContactForm.astro) ---

	test('lightbox: link „Zapytaj o podobny retusz” prowadzi na /kontakt/ z opisem zdjęcia i zmienia się razem ze zdjęciem', async ({ page }) => {
		const lista = widoczneKarty(page);
		expect(await lista.count(), 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(3);
		const opisPierwszego = (await lista.nth(0).getAttribute('data-opis')) ?? '';
		const opisDrugiego = (await lista.nth(1).getAttribute('data-opis')) ?? '';
		expect(opisPierwszego, 'Pierwsze zdjęcie bez opisu — dane testowe go mają').not.toBe('');
		expect(adresZapytania(opisDrugiego), 'Dwa pierwsze zdjęcia mają ten sam opis — test nie odróżniłby zmiany linku').not.toBe(adresZapytania(opisPierwszego));
		// Trzeciemu zdjęciu „zabieramy” opis na czas testu (lightbox czyta atrybuty karty dopiero przy pokazaniu zdjęcia).
		await lista.nth(2).evaluate((el) => el.setAttribute('data-opis', ''));

		await lista.first().click();
		const link = linkZapytaj(page);
		await expect(link).toBeVisible();
		await expect(link).toHaveText(NAPIS_LINKU_ZAPYTAJ);
		// Porównujemy z opisem zapisanym w karcie (data-opis), a nie z tekstem wpisanym w teście.
		await expect(link).toHaveAttribute('href', adresZapytania(opisPierwszego));
		// Zwykła nawigacja w tej samej karcie: bez target, więc działa też środkowy klik i „otwórz w nowej karcie”.
		await expect(link).not.toHaveAttribute('target', /.+/);

		// Następne zdjęcie: adres z jego opisem.
		await page.getByTestId('lightbox-nastepne').click();
		await expect(link).toHaveAttribute('href', adresZapytania(opisDrugiego));

		// Zdjęcie bez opisu: link zostaje i prowadzi na samo /kontakt/.
		await page.keyboard.press('ArrowRight');
		await expect(page.getByTestId('lightbox-licznik')).toHaveText(/^3 \//);
		await expect(link).toBeVisible();
		await expect(link).toHaveAttribute('href', '/kontakt/');

		// Poprzednie: znowu adres drugiego zdjęcia.
		await page.getByTestId('lightbox-poprzednie').click();
		await expect(link).toHaveAttribute('href', adresZapytania(opisDrugiego));
	});

	// Opisy ze znakami, które w adresie trzeba zakodować („&”, cudzysłów „ ”): pełna droga od kliknięcia w kartę
	// do tekstu w polu „Wiadomość”. Opisy są w tests/pomocnicze.ts, a ich obecność w danych pilnuje też dane-testowe.spec.ts.
	for (const opis of OPISY_ZE_ZNAKAMI_DO_ZAKODOWANIA) {
		test(`lightbox: klik w link „Zapytaj o podobny retusz” przy zdjęciu „${opis}” otwiera formularz z tym opisem w wiadomości`, async ({ page }) => {
			await podstawAtrapeTurnstile(page);
			const karta = page.locator(`[data-gallery-item][data-opis=${JSON.stringify(opis)}]`);
			await expect(karta, `Na stronie nie ma karty z opisem „${opis}” — dane testowe go mają, więc strona gubi zdjęcie`).toHaveCount(1);
			// Zdjęcia poza pierwszą porcją czekają na „Załaduj więcej”.
			if (!(await karta.isVisible())) await page.getByTestId('load-more-btn').click();
			await expect(karta).toBeVisible();
			const opisKarty = (await karta.getAttribute('data-opis')) ?? '';
			expect(opisKarty).toBe(opis);

			await karta.click();
			const link = linkZapytaj(page);
			await expect(link).toHaveAttribute('href', adresZapytania(opisKarty));
			await link.click();

			await expect(page).toHaveURL(/\/kontakt\/\?zdjecie=/);
			// Parametr po odczytaniu to dokładnie opis zdjęcia (nic nie zginęło przy kodowaniu: „&” nie ucina parametru, „ ” zostają).
			expect(new URL(page.url()).searchParams.get('zdjecie')).toBe(opisKarty);
			await expect(page.getByTestId('contact-message')).toHaveValue(`Interesuje mnie retusz podobny do: ${opisKarty}\n\n`);
		});
	}

	test('lightbox: Tab krąży po lightboksie i trafia na link „Zapytaj o podobny retusz”, a Enter na linku przechodzi na /kontakt/', async ({ page }) => {
		await podstawAtrapeTurnstile(page);
		const karta = karty(page).first();
		expect(await karta.getAttribute('data-przed'), 'Pierwsze zdjęcie bez wersji "przed" — dane testowe ją mają, więc zgubiła ją strona (sprawdź Karta.astro)').toBeTruthy();
		const opis = (await karta.getAttribute('data-opis')) ?? '';
		await karta.click();
		await expect(page.locator('#lightbox-close')).toBeFocused();

		// Kolejność Tab z „Zamknij” (na pierwszym zdjęciu „Poprzednie” jest wyłączone i wypada z kolejności):
		// link jest ostatni, a po nim fokus wraca na „Zamknij” — nigdy na stronę pod spodem.
		const idFokusu = () => page.evaluate(() => document.activeElement?.id ?? '');
		const kolejnosc: string[] = [];
		for (let i = 0; i < 10 && kolejnosc.at(-1) !== 'lightbox-close'; i++) {
			await page.keyboard.press('Tab');
			kolejnosc.push(await idFokusu());
		}
		expect(kolejnosc, 'Tab nie dochodzi do linku „Zapytaj o podobny retusz” albo wychodzi poza lightbox (selektor w elementyFokusowalne, Galeria.astro)').toEqual([
			'lightbox-nastepne',
			'lightbox-img',
			'lightbox-opis',
			'lightbox-przelacznik',
			'lightbox-zapytaj',
			'lightbox-close',
		]);

		// Shift+Tab z pierwszego elementu idzie na ostatni — czyli na link.
		await page.keyboard.press('Shift+Tab');
		await expect(linkZapytaj(page)).toBeFocused();

		// Enter na linku to zwykła nawigacja.
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/kontakt\/\?zdjecie=/);
		await expect(page.getByTestId('contact-message')).toHaveValue(`Interesuje mnie retusz podobny do: ${opis}\n\n`);
	});

	// Wszystko w podglądzie (zdjęcie, opis, „Pokaż przed”, link, licznik, EXIF) ma się mieścić w oknie bez przewijania.
	// Telefon (projekt mobile-chrome): Pixel 5, iPhone SE (375×667) i Android 360×640 — w najwęższym oknie wiersz z linkiem
	// zawija się do trzech linii (opis, „Pokaż przed”, link osobno), czyli zajmuje najwięcej miejsca. Komputer: laptop 1366×768
	// i 1280×720 — tam wiersz mieści się w jednej linii. Sprawdzamy każde widoczne zdjęcie, także pionowe i z „przed” (najwyższe).
	// Zapas wysokości zdjęcia (max-h na #lightbox-img w Galeria.astro) jest dobrany do tych okien.
	test('lightbox: zdjęcie, wiersz z linkiem, licznik i EXIF mieszczą się w oknie bez przewijania', async ({ page, isMobile }) => {
		const rozmiaryOkien = isMobile
			? [page.viewportSize()!, { width: 375, height: 667 }, { width: 360, height: 640 }]
			: [{ width: 1366, height: 768 }, { width: 1280, height: 720 }];
		const lista = widoczneKarty(page);
		const ile = await lista.count();
		expect(ile, 'Za mało widocznych zdjęć — dane testowe mają ich więcej, więc strona je gubi (sprawdź Galeria.astro)').toBeGreaterThanOrEqual(2);
		const elementy = ['#lightbox-img', '#lightbox-opis', '#lightbox-przelacznik', '#lightbox-zapytaj', '#lightbox-licznik', '#lightbox-exif'];

		for (const rozmiar of rozmiaryOkien) {
			await page.setViewportSize(rozmiar);
			await lista.first().click();
			const okno = await page.evaluate(() => ({ szerokosc: window.innerWidth, wysokosc: window.innerHeight }));

			for (let i = 0; i < ile; i++) {
				if (i > 0) await page.keyboard.press('ArrowRight');
				await expect(page.getByTestId('lightbox-licznik')).toHaveText(`${i + 1} / ${ile}`);
				await poczekajNaZdjecie(zdjecieLightboxa(page));
				const opis = (await lista.nth(i).getAttribute('data-opis')) ?? '';

				// Które elementy mają być widoczne, wynika z atrybutów karty (a nie z tego, co akurat widać na stronie —
				// wtedy element, który strona zgubiła, byłby po cichu pomijany): zdjęcie, link i licznik zawsze;
				// opis, „Pokaż przed” i EXIF tylko wtedy, gdy karta ma opis (data-opis), wersję „przed” (data-przed) i EXIF (data-exif).
				const widoczne = ['#lightbox-img', '#lightbox-zapytaj', '#lightbox-licznik'];
				if (opis) widoczne.push('#lightbox-opis');
				if (await lista.nth(i).getAttribute('data-przed')) widoczne.push('#lightbox-przelacznik');
				if (await lista.nth(i).getAttribute('data-exif')) widoczne.push('#lightbox-exif');

				for (const selektor of elementy.filter((selektor) => !widoczne.includes(selektor))) {
					await expect(page.locator(selektor), `${selektor} ma być ukryty (karta nie ma tych danych) — zdjęcie ${i + 1}: ${opis}`).toBeHidden();
				}
				for (const selektor of widoczne) {
					const element = page.locator(selektor);
					await expect(element, `${selektor} ma być widoczny (karta ma te dane) — zdjęcie ${i + 1}: ${opis}`).toBeVisible();
					const ramka = await element.boundingBox();
					expect(ramka, `${selektor}: brak ramki (zdjęcie ${i + 1}: ${opis})`).not.toBeNull();
					const gdzie = `${selektor} (zdjęcie ${i + 1}: ${opis}, okno ${okno.szerokosc}×${okno.wysokosc}): ${JSON.stringify(ramka)}`;
					expect(ramka!.x, `Wychodzi poza lewą krawędź okna — ${gdzie}`).toBeGreaterThanOrEqual(0);
					expect(ramka!.y, `Wychodzi poza górną krawędź okna — ${gdzie}`).toBeGreaterThanOrEqual(0);
					expect(ramka!.x + ramka!.width, `Wychodzi poza prawą krawędź okna — ${gdzie}`).toBeLessThanOrEqual(okno.szerokosc);
					expect(ramka!.y + ramka!.height, `Wychodzi poza dolną krawędź okna — ${gdzie}`).toBeLessThanOrEqual(okno.wysokosc);
				}
			}

			// Link nie jest przykryty przez inny element (trial: sprawdza, że kliknięcie trafiłoby w link, ale go nie klika).
			await linkZapytaj(page).click({ trial: true });
			await page.keyboard.press('Escape');
			await expect(lightbox(page)).toBeHidden();
		}
	});
});

// Strona główna: „Wybrane prace” to ta sama galeria i ten sam podgląd — link ma tam działać tak samo.
test.describe('Galeria na stronie głównej', () => {
	test('strona główna: „Wybrane prace” to zdjęcia wyróżnione w danych, w tej samej kolejności', async ({ page }) => {
		// Oczekiwane opisy liczymy z danych testowych (nie wpisujemy ich na sztywno): zdjęcia z `wyroznione` i bez `paraSuwaka`
		// (para do suwaka idzie na pierwszy ekran, a nie do „Wybranych prac”), najwyżej LIMIT_WYROZNIONYCH (src/lib/stronaGlowna.ts).
		// Dziś to 4 zdjęcia. Gdyby strona wzięła pierwsze zdjęcia z brzegu zamiast wyróżnionych, opisy by się rozjechały —
		// dlatego dane testowe mają też zdjęcia bez `wyroznione` (pilnuje tego dane-testowe.spec.ts).
		// Para do suwaka jest w danych wyróżniona, więc test czerwieni się też wtedy, gdy strona przestanie ją pomijać.
		const oczekiwaneOpisy = daneTestowe
			.filter((zdjecie) => zdjecie.wyroznione && !zdjecie.paraSuwaka)
			.slice(0, LIMIT_WYROZNIONYCH)
			.map((zdjecie) => zdjecie.opis);
		expect(oczekiwaneOpisy.length, 'Dane testowe nie mają zdjęć wyróżnionych (`wyroznione`) — pilnuje tego dane-testowe.spec.ts').toBeGreaterThan(0);

		await page.goto('/');
		const wybranePrace = page.getByRole('region', { name: 'Wybrane prace' }).getByTestId('gallery-item');
		await expect(wybranePrace, 'Sekcja „Wybrane prace” ma inną liczbę kart niż zdjęć wyróżnionych w danych testowych').toHaveCount(oczekiwaneOpisy.length);
		const opisy = await wybranePrace.evaluateAll((el) => el.map((karta) => karta.getAttribute('data-opis')));
		expect(opisy, '„Wybrane prace” to nie zdjęcia wyróżnione w danych (albo w innej kolejności) — sprawdź wybierzWyroznione w src/lib/stronaGlowna.ts').toEqual(oczekiwaneOpisy);
	});

	test('strona główna: zdjęcie z suwaka nie powtarza się w „Wybranych pracach”', async ({ page }) => {
		const para = daneTestowe.find((zdjecie) => zdjecie.paraSuwaka);
		expect(para, 'Dane testowe nie mają pary do suwaka (`paraSuwaka`) — pilnuje tego dane-testowe.spec.ts').toBeDefined();

		await page.goto('/');
		await expect(page.locator('[data-porownanie-po]'), 'W suwaku ma stać para oznaczona w danych (`paraSuwaka`)').toHaveAttribute('alt', para!.opis);
		const opisy = await page
			.getByRole('region', { name: 'Wybrane prace' })
			.getByTestId('gallery-item')
			.evaluateAll((el) => el.map((karta) => karta.getAttribute('data-opis')));
		expect(opisy.length, 'Sekcja „Wybrane prace” nie ma kart — test niczego by nie sprawdził').toBeGreaterThan(0);
		expect(opisy, 'Zdjęcie z suwaka stoi drugi raz w „Wybranych pracach” — sprawdź wybierzWyroznione w index.astro').not.toContain(para!.opis);
	});

	test('lightbox „Wybranych prac”: link „Zapytaj o podobny retusz” z opisem zdjęcia prowadzi na /kontakt/', async ({ page }) => {
		await podstawAtrapeTurnstile(page);
		await page.goto('/');
		const karta = karty(page).first();
		expect(await karta.count(), 'Strona główna bez kart z galerii — dane testowe mają zdjęcia wyróżnione').toBe(1);
		const opis = (await karta.getAttribute('data-opis')) ?? '';
		expect(opis, 'Pierwsza karta na stronie głównej bez opisu — dane testowe go mają').not.toBe('');

		await karta.click();
		const link = linkZapytaj(page);
		await expect(link).toBeVisible();
		await expect(link).toHaveText(NAPIS_LINKU_ZAPYTAJ);
		await expect(link).toHaveAttribute('href', adresZapytania(opis));

		await link.click();
		await expect(page).toHaveURL(/\/kontakt\/\?zdjecie=/);
		await expect(page.getByTestId('contact-message')).toHaveValue(`Interesuje mnie retusz podobny do: ${opis}\n\n`);
	});
});

// Skrypt galerii (Galeria.astro) nie wczytał się, choć JavaScript jest włączony (offline na nieodwiedzonej stronie,
// przerwane pobieranie, bloker): warianty noscript: (media query scripting: none) wtedy nie działają, więc treść
// ma być widoczna już w HTML-ie. Klasy chowające na potrzeby animacji dokłada dopiero skrypt (przygotujWejscie),
// więc bez niego karty i miniatury są w pełni widoczne. Wyjątek: karty spoza pierwszej porcji są schowane do
// „Załaduj więcej”, którego nie da się kliknąć (kontener ma invisible).
test.describe('Galeria, gdy skrypt galerii się nie wczyta', () => {
	// Bez service workera, żeby page.route widział wszystkie zapytania (sw.js mógłby podać skrypt z pamięci podręcznej).
	test.use({ serviceWorkers: 'block' });

	// Blokuje plik skryptu galerii i zwraca licznik zablokowanych zapytań — test sprawdza, że blokada zadziałała.
	async function zablokujSkryptGalerii(page: Page): Promise<() => number> {
		let zablokowane = 0;
		await page.route('**/_astro/Galeria*.js', async (route) => {
			zablokowane++;
			await route.abort();
		});
		return () => zablokowane;
	}
	const BRAK_BLOKADY = 'Nie zablokowano żadnego pliku — sprawdź nazwę skryptu galerii w dist-testy/_astro/';

	test('/galeria/: widać pierwszą porcję zdjęć, bez przezroczystości i rozmycia, a „Załaduj więcej” jest niewidoczne', async ({ page }) => {
		const ileZablokowano = await zablokujSkryptGalerii(page);
		await page.goto('/galeria/');
		expect(ileZablokowano(), BRAK_BLOKADY).toBeGreaterThan(0);

		const porcja = await naStrone(page);
		expect(await karty(page).count(), 'Dane testowe mają więcej zdjęć niż jedna porcja — pilnuje tego dane-testowe.spec.ts').toBeGreaterThan(porcja);
		await expect(widoczneKarty(page)).toHaveCount(porcja);
		await sprawdzKartyWidoczne(await widoczneKarty(page).all());

		// toBeHidden przechodzi też dla elementu, którego w ogóle nie ma — dlatego najpierw sprawdzamy, że jest w HTML-u.
		for (const testId of ['load-more-container', 'load-more-btn']) {
			await expect(page.getByTestId(testId), `${testId} ma być w HTML-u (niewidoczny, nie usunięty)`).toHaveCount(1);
			await expect(page.getByTestId(testId)).toBeHidden();
		}
	});

	test('strona główna: karty „Wybrane prace” są widoczne', async ({ page }) => {
		const ileZablokowano = await zablokujSkryptGalerii(page);
		await page.goto('/');
		expect(ileZablokowano(), BRAK_BLOKADY).toBeGreaterThan(0);

		const ile = await karty(page).count();
		expect(ile, 'Strona główna bez kart z galerii — dane testowe mają zdjęcia wyróżnione').toBeGreaterThan(0);
		await expect(widoczneKarty(page)).toHaveCount(ile);
		await sprawdzKartyWidoczne(await karty(page).all());
	});
});

// Bez JavaScriptu galeria ma pokazać wszystkie zdjęcia: karty i miniatury są widoczne w HTML-u, a część kart ukryta
// do "Załaduj więcej" — bez skryptu nic by ich nie odkryło, więc pokazuje je wariant noscript:block. Warianty noscript:
// w Karta.astro i Galeria.astro to media query scripting: none, a nie <noscript><style> (blokuje je CSP).
test.describe('Galeria bez JavaScriptu', () => {
	test.use({ javaScriptEnabled: false });

	const dane = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'dane', 'galeria.json'), 'utf8')) as unknown[];

	test('/galeria/: widać wszystkie zdjęcia z danych, a filtry i "Załaduj więcej" są ukryte', async ({ page }) => {
		await page.goto('/galeria/');
		const porcja = await naStrone(page);
		expect(dane.length, 'Dane testowe mają więcej zdjęć niż jedna porcja — inaczej test nie sprawdza zdjęć z "Załaduj więcej"').toBeGreaterThan(porcja);

		await expect(karty(page)).toHaveCount(dane.length);
		await expect(widoczneKarty(page)).toHaveCount(dane.length);
		await sprawdzKartyWidoczne(await karty(page).all());
		await expect(page.getByTestId('gallery-filters')).toBeHidden();
		await expect(page.getByTestId('load-more-container')).toBeHidden();
	});

	test('strona główna: karty "Wybrane prace" są widoczne, bez filtrów i "Załaduj więcej"', async ({ page }) => {
		await page.goto('/');
		expect(await karty(page).count(), 'Strona główna bez kart z galerii — dane testowe mają zdjęcia wyróżnione').toBeGreaterThan(0);

		await expect(widoczneKarty(page)).toHaveCount(await karty(page).count());
		await sprawdzKartyWidoczne(await karty(page).all());
		await expect(page.getByTestId('gallery-filters')).toBeHidden();
		await expect(page.getByTestId('load-more-container')).toBeHidden();
	});
});
