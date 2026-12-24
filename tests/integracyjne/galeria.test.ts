import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { kluczZnak as kluczZnakSkryptu } from "../../scripts/sync-images-funkcje.mjs";
import daneTestowe from "../dane/galeria.json";

// src/lib/galeria.ts przy buildzie: pyta R2 o każdy plik (HEAD), miniaturę robi z czystego oryginału, a lightbox z kopii
// ze znakiem wodnym (bez niej przerywa build), dopisuje do adresu wersję z ETag i zleca webp do lightboksa.
// Tu R2 to atrapa `fetch`, a astro:assets — atrapa getImage() i inferRemoteSize(); dane zdjęć są podstawione.

vi.mock("astro:assets", () => ({
	getImage: vi.fn(async ({ src, width }: { src: string; width: number }) => ({
		src: `/_astro/atrapa-${width}.webp`,
		srcSet: { attribute: `atrapa ${src}` },
	})),
	inferRemoteSize: vi.fn(async () => ({ width: 3000, height: 2000 })),
}));

const R2 = "https://r2.atrapa.test";
const GALERIA = "../../src/data/galeria.json";
const ETAG = '"0123456789abcdef0123456789abcdef"';
const WERSJA = "0123456789ab"; // pierwsze 12 znaków ETag-u

function zdjecie(zmiany: Record<string, unknown> = {}) {
	return {
		nazwaPliku: "DSC_1.jpg",
		opis: "Złoty zegarek",
		kategorie: ["Zegarki"],
		szerokosc: 3000,
		wysokosc: 2000,
		klucz: "zdjecia/DSC_1.jpg",
		kluczPrzed: null,
		exif: { iso: null, przyslona: null, ogniskowa: null, czasNaswietlania: null, dataWykonania: null, make: null, model: null, lensModel: null },
		...zmiany,
	};
}

// sizes lightboksa dla proporcji zdjęcia (szerokość / wysokość, trzy miejsca po przecinku) — tekst jak w galeria.ts.
function oczekiwaneSizes(proporcje: string) {
	return `(min-width: 48rem) min(calc(100vw - 2rem), calc((100dvh - 10rem) * ${proporcje})), min(calc(100vw - 2rem), calc((100dvh - 15rem) * ${proporcje}))`;
}

type Odpowiedz = { status: number; naglowki?: Record<string, string> } | Error;

// Atrapa R2: dla każdego zapytania funkcja dostaje adres bez części po „?” i zwraca odpowiedź albo błąd sieci.
function atrapaR2(odpowiedz: (adres: string) => Odpowiedz = () => ({ status: 200, naglowki: { etag: ETAG } })) {
	const zapytania: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (adres: string, opcje?: RequestInit) => {
			zapytania.push(`${opcje?.method ?? "GET"} ${adres}`);
			const wynik = odpowiedz(adres.split("?")[0]);
			if (wynik instanceof Error) throw wynik;
			return new Response(null, { status: wynik.status, headers: wynik.naglowki });
		})
	);
	return zapytania;
}

// Świeży moduł galeria.ts dla każdego testu: wynik wczytajZdjecia() jest zapamiętywany na cały build.
async function wczytaj(dane: unknown[]) {
	vi.resetModules();
	vi.doMock(GALERIA, () => ({ default: dane }));
	const galeria = await import("../../src/lib/galeria");
	const assets = await import("astro:assets");
	return { galeria, getImage: vi.mocked(assets.getImage), inferRemoteSize: vi.mocked(assets.inferRemoteSize) };
}

let ostrzezenia: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	// Ukośnik na końcu celowo — galeria.ts ma go usunąć.
	vi.stubEnv("PUBLIC_R2_URL", `${R2}/`);
	ostrzezenia = vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("wczytajZdjecia()", () => {
	test("miniatura z czystego oryginału, lightbox z wersji ze znakiem — oba z wersją z ETag", async () => {
		const zapytania = atrapaR2();
		const { galeria, getImage } = await wczytaj([zdjecie()]);
		const [z] = await galeria.wczytajZdjecia();

		expect(z.po).toEqual({ src: `${R2}/zdjecia/DSC_1.jpg?v=${WERSJA}`, width: 3000, height: 2000 });
		expect(getImage).toHaveBeenCalledWith({
			src: `${R2}/znak/DSC_1.jpg?v=${WERSJA}`,
			width: 1920,
			height: 1280,
			widths: [1280, 1920],
			format: "webp",
		});
		expect(z.lightbox.po).toMatchObject({ szerokosc: 1920, wysokosc: 1280 });
		expect(z.lightbox.przed).toBeUndefined();
		// Każde sprawdzenie w R2 to HEAD z jednorazowym ?sprawdz= (omija pamięć Cloudflare).
		expect(zapytania.length).toBeGreaterThan(0);
		for (const zapytanie of zapytania) expect(zapytanie).toMatch(/^HEAD .+\?sprawdz=\d+$/);
	});

	// Pole `najlepsze` stawia zdjęcie na górze strony Galeria (src/lib/kolejnoscGalerii.ts). Prawdziwy galeria.json dostaje je dopiero
	// przy najbliższym `sync-images -- --wyroznij`, więc do tego czasu brak pola ma dawać false, a nie undefined.
	test("najlepsze z pliku trafia do zdjęcia, a brak pola daje false", async () => {
		atrapaR2();
		const { galeria } = await wczytaj([
			zdjecie({ nazwaPliku: "DSC_1.jpg", najlepsze: true }),
			zdjecie({ nazwaPliku: "DSC_2.jpg", klucz: "zdjecia/DSC_2.jpg", najlepsze: false }),
			zdjecie({ nazwaPliku: "DSC_3.jpg", klucz: "zdjecia/DSC_3.jpg" }),
		]);
		const zdjecia = await galeria.wczytajZdjecia();

		expect(zdjecia.map((z) => z.najlepsze)).toEqual([true, false, false]);
	});

	// Lightbox nie powiększa zdjęć (galeria.ts: Math.min(1, …)): oryginał mniejszy niż 1280 i 1920 px
	// dostaje jedną wersję w swoim rozmiarze, a nie rozciągnięte kopie.
	test.each([
		{ opis: "poziome 1000×800", szerokosc: 1000, wysokosc: 800 },
		{ opis: "pionowe 800×1000", szerokosc: 800, wysokosc: 1000 },
	])("lightbox nie powiększa małego zdjęcia: $opis zostaje w swoim rozmiarze", async ({ szerokosc, wysokosc }) => {
		atrapaR2();
		const { galeria, getImage } = await wczytaj([zdjecie({ szerokosc, wysokosc })]);
		const [z] = await galeria.wczytajZdjecia();

		expect(getImage).toHaveBeenCalledWith({
			src: `${R2}/znak/DSC_1.jpg?v=${WERSJA}`,
			width: szerokosc,
			height: wysokosc,
			widths: [szerokosc],
			format: "webp",
		});
		expect(z.lightbox.po).toMatchObject({ szerokosc, wysokosc });
	});

	test("brak wersji ze znakiem (404) → build przerwany z nazwą zdjęcia, a czysty oryginał nie trafia do lightboksa", async () => {
		atrapaR2((adres) => (adres.endsWith("/znak/DSC_1.jpg") ? { status: 404 } : { status: 200, naglowki: { etag: ETAG } }));
		const { galeria, getImage } = await wczytaj([zdjecie()]);
		getImage.mockClear();
		const obietnica = galeria.wczytajZdjecia();

		await expect(obietnica).rejects.toThrow("kopii ze znakiem wodnym pliku „po” dla DSC_1.jpg");
		await expect(obietnica).rejects.toThrow("scal PR ze zdjęciami i nie uruchamiaj --podmien");
		await expect(obietnica).rejects.toThrow("włóż DSC_1.jpg do images/ i uruchom npm run sync-images -- --podmien DSC_1.jpg");
		for (const [opcje] of getImage.mock.calls) expect(String(opcje.src)).not.toContain("/zdjecia/");
	});

	// Tylko 404 oznacza „pliku nie ma” (przy kopii ze znakiem build przerywa się z nazwą zdjęcia, przy czystym „po” zostaje
	// adres bez wersji). Każda inna odpowiedź niż 2xx przerywa build od razu — także 403 (brak uprawnień) i 429 (limit
	// zapytań): inaczej chwilowa awaria R2 po cichu wypuściłaby zdjęcia bez znaku wodnego.
	test.each([500, 403, 429])("R2 zwraca błąd (%i) → build przerwany", async (status) => {
		atrapaR2(() => ({ status }));
		const { galeria } = await wczytaj([zdjecie()]);
		await expect(galeria.wczytajZdjecia()).rejects.toThrow(`R2 zwróciło ${status}`);
	});

	// Nieudanej próby nie zapamiętujemy: po awarii R2 (np. w serwerze podglądu) następne wywołanie liczy od nowa.
	// Moduł zostaje ten sam — bez ponownego wczytaj() i vi.resetModules(), bo to właśnie pamięć modułu jest sprawdzana.
	test("po błędzie R2 następne wywołanie liczy od nowa, w tym samym module", async () => {
		atrapaR2(() => ({ status: 500 }));
		const { galeria } = await wczytaj([zdjecie()]);
		await expect(galeria.wczytajZdjecia()).rejects.toThrow("R2 zwróciło 500");

		atrapaR2(); // R2 wróciło do życia
		const zdjecia = await galeria.wczytajZdjecia();
		expect(zdjecia).toHaveLength(1);
		expect(zdjecia[0].po.src).toBe(`${R2}/zdjecia/DSC_1.jpg?v=${WERSJA}`);
	});

	// Udany wynik liczy się raz na build: / i /galeria dostają tę samą listę, a R2 jest pytane raz o każdy plik.
	test("po sukcesie kolejne wywołania dają ten sam wynik i nie pytają R2 drugi raz", async () => {
		const dane = [zdjecie(), zdjecie({ nazwaPliku: "DSC_2.jpg", klucz: "zdjecia/DSC_2.jpg", kluczPrzed: "zdjecia/przed_DSC_2.jpg" })];
		const zapytania = atrapaR2();
		const { galeria, getImage } = await wczytaj(dane);

		const pierwsze = await galeria.wczytajZdjecia();
		// Plików do sprawdzenia, licząc z danych: czysty „po” i wersja ze znakiem dla każdego zdjęcia, plus wersja ze znakiem „przed”.
		const plikow = dane.reduce((suma, z) => suma + 2 + (z.kluczPrzed ? 1 : 0), 0);
		expect(plikow).toBe(5);
		expect(zapytania).toHaveLength(plikow);
		expect(new Set(zapytania.map((zapytanie) => zapytanie.split("?")[0])).size, "Każdy plik ma być sprawdzony raz").toBe(plikow);
		const wywolanGetImage = getImage.mock.calls.length;

		const drugie = await galeria.wczytajZdjecia();
		const trzecie = await galeria.wczytajZdjecia();
		expect(drugie).toBe(pierwsze);
		expect(trzecie).toBe(pierwsze);
		expect(zapytania, "Drugie wywołanie nie może znowu pytać R2").toHaveLength(plikow);
		expect(getImage.mock.calls.length, "Drugie wywołanie nie może znowu zlecać miniatur").toBe(wywolanGetImage);
	});

	test("R2 nie odpowiada → build przerwany", async () => {
		atrapaR2(() => new TypeError("fetch failed"));
		const { galeria } = await wczytaj([zdjecie()]);
		await expect(galeria.wczytajZdjecia()).rejects.toThrow("R2 nie odpowiada");
	});

	test("bez ETag wersja z daty ostatniej zmiany (Last-Modified)", async () => {
		const data = "Tue, 17 Nov 2026 10:00:00 GMT";
		atrapaR2(() => ({ status: 200, naglowki: { "last-modified": data } }));
		const { galeria } = await wczytaj([zdjecie()]);
		const [z] = await galeria.wczytajZdjecia();
		expect(z.po.src).toBe(`${R2}/zdjecia/DSC_1.jpg?v=${Date.parse(data) / 1000}`);
	});

	test("polskie litery w nazwie pliku są zakodowane w adresie", async () => {
		atrapaR2();
		const { galeria } = await wczytaj([zdjecie({ klucz: "zdjecia/październik_26_EDYCJA_DSC7102.jpg" })]);
		const [z] = await galeria.wczytajZdjecia();
		expect(z.po.src).toBe(`${R2}/zdjecia/pa%C5%BAdziernik_26_EDYCJA_DSC7102.jpg?v=${WERSJA}`);
	});

	test("zdjęcie bez klucza albo wymiarów jest pomijane z ostrzeżeniem", async () => {
		atrapaR2();
		const { galeria } = await wczytaj([zdjecie(), zdjecie({ nazwaPliku: "DSC_2.jpg", klucz: null })]);
		expect(await galeria.wczytajZdjecia()).toHaveLength(1);
		expect(ostrzezenia).toHaveBeenCalledWith(expect.stringContaining("pomijam DSC_2.jpg"));
	});

	test("„przed” ze znakiem: wymiary z R2 i osobna wersja do lightboksa", async () => {
		atrapaR2();
		const { galeria, inferRemoteSize } = await wczytaj([zdjecie({ kluczPrzed: "zdjecia/przed_DSC_1.jpg" })]);
		inferRemoteSize.mockResolvedValueOnce({ width: 2000, height: 3000, format: "jpg" });
		const [z] = await galeria.wczytajZdjecia();

		expect(inferRemoteSize).toHaveBeenCalledWith(`${R2}/znak/przed_DSC_1.jpg?v=${WERSJA}`);
		expect(z.lightbox.przed).toMatchObject({ szerokosc: 1280, wysokosc: 1920 });
	});

	test("brak pliku „przed” → build przerwany z nazwą zdjęcia", async () => {
		atrapaR2();
		const { galeria, inferRemoteSize } = await wczytaj([zdjecie({ kluczPrzed: "zdjecia/przed_DSC_1.jpg" })]);
		inferRemoteSize.mockRejectedValueOnce(new Error("404"));
		await expect(galeria.wczytajZdjecia()).rejects.toThrow('nie mogę pobrać wersji "przed" dla DSC_1.jpg');
	});

	// Brak kopii ze znakiem wodnym (404 pod znak/…) przerywa build: czysty oryginał nie może trafić do lightboksa.
	// Komunikat mówi, którego pliku brakuje i co zrobić, także po --usun.
	test("brak „przed” ze znakiem (404) → build przerwany z nazwą zdjęcia, a czysty oryginał nie trafia do lightboksa", async () => {
		atrapaR2((adres) => (adres.endsWith("/znak/przed_DSC_1.jpg") ? { status: 404 } : { status: 200, naglowki: { etag: ETAG } }));
		const { galeria, getImage } = await wczytaj([zdjecie({ kluczPrzed: "zdjecia/przed_DSC_1.jpg" })]);
		getImage.mockClear();
		const obietnica = galeria.wczytajZdjecia();

		await expect(obietnica).rejects.toThrow("kopii ze znakiem wodnym pliku „przed” dla DSC_1.jpg");
		await expect(obietnica).rejects.toThrow("scal PR ze zdjęciami i nie uruchamiaj --podmien");
		await expect(obietnica).rejects.toThrow("włóż przed_DSC_1.jpg do images/ i uruchom npm run sync-images -- --podmien DSC_1.jpg");
		for (const [opcje] of getImage.mock.calls) expect(String(opcje.src)).not.toContain("/zdjecia/");
	});

	// Klucz spoza zdjecia/ nie ma kopii pod znak/ — do lightboksa poszedłby czysty oryginał, więc build się przerywa.
	test.each([
		["klucz", { klucz: "DSC_1.jpg" }, "DSC_1.jpg"],
		["kluczPrzed", { kluczPrzed: "przed_DSC_1.jpg" }, "przed_DSC_1.jpg"],
	])("%s spoza zdjecia/ → build przerwany", async (_pole, zmiany, zlyKlucz) => {
		atrapaR2();
		const { galeria } = await wczytaj([zdjecie(zmiany)]);
		await expect(galeria.wczytajZdjecia()).rejects.toThrow(`nieoczekiwany klucz R2 "${zlyKlucz}"`);
	});

	test("brak czystego „po” (404) → miniatura dostaje adres bez wersji, a lightbox dalej idzie z kopii ze znakiem", async () => {
		atrapaR2((adres) => (adres.includes("/zdjecia/") ? { status: 404 } : { status: 200, naglowki: { etag: ETAG } }));
		const { galeria, getImage } = await wczytaj([zdjecie()]);
		getImage.mockClear();
		const [z] = await galeria.wczytajZdjecia();

		// Bez ETag-u nie ma wersji: zostaje goły adres (build i tak przerwie się później na miniaturze).
		expect(z.po.src).toBe(`${R2}/zdjecia/DSC_1.jpg`);
		expect(getImage).toHaveBeenCalledWith(expect.objectContaining({ src: `${R2}/znak/DSC_1.jpg?v=${WERSJA}` }));
	});

	// sizes lightboksa: min(szerokość okna minus margines, wysokość okna minus zapas razy proporcje zdjęcia). Zapas: od md
	// (48rem) 10rem, na węższym ekranie 15rem.
	// Proporcje to szerokość / wysokość z trzema miejscami po przecinku — odwrócone dałyby zdjęciu złą szerokość na dużym ekranie.
	// Oczekiwane teksty liczone ręcznie z wymiarów (3000/2000 = 1,5; 2000/3000 ≈ 0,667), nie funkcją z galeria.ts.
	test.each([
		{ opis: "poziome 3000×2000", szerokosc: 3000, wysokosc: 2000, proporcje: "1.500" },
		{ opis: "pionowe 2000×3000", szerokosc: 2000, wysokosc: 3000, proporcje: "0.667" },
		{ opis: "kwadrat 1000×1000", szerokosc: 1000, wysokosc: 1000, proporcje: "1.000" },
	])("sizes lightboksa: $opis ma proporcje $proporcje", async ({ szerokosc, wysokosc, proporcje }) => {
		atrapaR2();
		const { galeria } = await wczytaj([zdjecie({ szerokosc, wysokosc })]);
		const [z] = await galeria.wczytajZdjecia();
		expect(z.lightbox.po.sizes).toBe(oczekiwaneSizes(proporcje));
	});

	test("sizes lightboksa „przed” liczy się z wymiarów pliku „przed”, a nie „po”", async () => {
		atrapaR2();
		const { galeria, inferRemoteSize } = await wczytaj([zdjecie({ szerokosc: 3000, wysokosc: 2000, kluczPrzed: "zdjecia/przed_DSC_1.jpg" })]);
		inferRemoteSize.mockResolvedValueOnce({ width: 2000, height: 3000, format: "jpg" });
		const [z] = await galeria.wczytajZdjecia();
		expect(z.lightbox.po.sizes).toBe(oczekiwaneSizes("1.500"));
		expect(z.lightbox.przed?.sizes).toBe(oczekiwaneSizes("0.667"));
	});

	// Zapas wysokości jest wpisany w dwóch miejscach: w klasach max-h zdjęcia (Galeria.astro) i w sizes (galeria.ts).
	test("zapas wysokości w sizes jest taki sam jak w klasach max-h zdjęcia w Galeria.astro", async () => {
		const komponent = readFileSync(new URL("../../src/components/Galeria.astro", import.meta.url), "utf8");
		const zdjecieLightboxa = komponent.match(/<img\s[^>]*id="lightbox-img"[^>]*>/)?.[0] ?? "";
		const naWaskim = zdjecieLightboxa.match(/(?<![\w:-])max-h-\[calc\(100dvh-(\d+(?:\.\d+)?)rem\)\]/)?.[1];
		const odMd = zdjecieLightboxa.match(/(?<![\w-])md:max-h-\[calc\(100dvh-(\d+(?:\.\d+)?)rem\)\]/)?.[1];
		expect(naWaskim, "nie znalazłem klasy max-h-[calc(100dvh-…rem)] elementu #lightbox-img w Galeria.astro").toBeDefined();
		expect(odMd, "nie znalazłem klasy md:max-h-[calc(100dvh-…rem)] elementu #lightbox-img w Galeria.astro").toBeDefined();

		atrapaR2();
		const { galeria } = await wczytaj([zdjecie()]);
		const [z] = await galeria.wczytajZdjecia();
		// W sizes pierwszy jest wpis od md („(min-width: 48rem) …”), drugi dla węższych ekranów.
		const wSizes = [...z.lightbox.po.sizes.matchAll(/100dvh - (\d+(?:\.\d+)?)rem/g)].map((m) => m[1]);
		expect(wSizes).toEqual([odMd, naWaskim]);
	});

	test("bez PUBLIC_R2_URL build kończy się jasnym błędem", async () => {
		vi.stubEnv("PUBLIC_R2_URL", "");
		await expect(wczytaj([zdjecie()])).rejects.toThrow("Brak zmiennej PUBLIC_R2_URL");
	});
});

describe("zdjeciaDlaGoogle()", () => {
	test("bierze dużą wersję z lightboksa, nie oryginał z R2", async () => {
		atrapaR2();
		const { galeria } = await wczytaj([zdjecie()]);
		const zdjecia = await galeria.wczytajZdjecia();
		expect(galeria.zdjeciaDlaGoogle(zdjecia)).toEqual([
			{ po: { src: "/_astro/atrapa-1920.webp", width: 1920, height: 1280 }, opis: "Złoty zegarek" },
		]);
	});
});

// kluczZnak() jest celowo w dwóch miejscach: skrypt .mjs nie zaimportuje galeria.ts.
// sync-images wgrywa wersję ze znakiem pod kluczem ze skryptu, a strona szuka jej pod kluczem z galeria.ts.
describe("kluczZnak()", () => {
	test("daje to samo co kluczZnak() ze skryptu sync-images", async () => {
		const { galeria } = await wczytaj([zdjecie()]);
		const klucze = [
			"zdjecia/DSC_1.jpg",
			"zdjecia/przed_DSC_1.jpg",
			"zdjecia/październik_26_PRZED_DSC7102.jpg",
			"zdjecia/wrzesień_26_EDYCJA_przed_DSC7062.jpg",
			"zdjecia/DSC_4968-Edytuj.jpg",
			"zdjecia/DSC_2.PNG",
			...daneTestowe.flatMap((z) => [z.klucz, z.kluczPrzed]).filter((k): k is string => Boolean(k)),
		];
		expect(klucze.length).toBeGreaterThan(6);
		for (const klucz of klucze) expect(galeria.kluczZnak(klucz), klucz).toBe(kluczZnakSkryptu(klucz));
	});

	test.each(["znak/DSC_1.jpg", "DSC_1.jpg", "Zdjecia/DSC_1.jpg"])("klucz spoza zdjecia/ (%s) przerywa w obu funkcjach", async (klucz) => {
		const { galeria } = await wczytaj([zdjecie()]);
		expect(() => galeria.kluczZnak(klucz), "src/lib/galeria.ts").toThrow("nieoczekiwany klucz R2");
		expect(() => kluczZnakSkryptu(klucz), "scripts/sync-images-funkcje.mjs").toThrow("nieoczekiwany klucz R2");
	});
});
