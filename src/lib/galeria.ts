import { getImage, inferRemoteSize } from "astro:assets";
import galeriaDane from "../data/galeria.json";

// Wspólne wczytywanie danych galerii — używane przez /galeria (siatka + filtry)
// i przez stronę główną (suwak przed/po + wybrane pary).
// Adres zdjęć budujemy tu raz, więc obie strony korzystają z tej samej logiki
// (miniatury, wersje do lightboxa, zabezpieczenie przed brakiem pliku "przed").

const adresZdjec = (import.meta.env.PUBLIC_R2_URL ?? "").replace(/\/+$/, "");

if (!adresZdjec) {
	// Lepiej przerwać budowanie z jasnym komunikatem niż wypuścić pustą stronę.
	throw new Error(
		"Brak zmiennej PUBLIC_R2_URL — ustaw adres bucketa R2 w pliku .env (lokalnie) oraz w ustawieniach Cloudflare Pages (produkcja). Zob. .env.example. Jeśli jesteś wykonawcą (Claude Code): nie uruchamiaj prawdziwego buildu — użyj `npm run build:testy` (dane testowe i atrapa R2, bez `.env`)."
	);
}

/** Dane z aparatu — ten sam kształt co pole "exif" w galeria.json (zapisuje je sync-images). */
export interface ExifZdjecia {
	iso: number | null;
	przyslona: number | null;
	ogniskowa: number | null;
	czasNaswietlania: number | null;
	dataWykonania: string | null;
	make: string | null;
	model: string | null;
	lensModel: string | null;
}

interface ZdjecieZPliku {
	nazwaPliku: string;
	opis: string;
	kategorie: string[];
	szerokosc: number | null;
	wysokosc: number | null;
	klucz: string | null;
	kluczPrzed: string | null;
	/** Pokazywane w sekcji "wybrane" na stronie głównej. Ustawia `sync-images -- --wyroznij`. */
	wyroznione?: boolean;
	/** Ta jedna para (wymaga identycznego kadru "po"/"przed") trafia do suwaka na pierwszym ekranie strony głównej. */
	paraSuwaka?: boolean;
	/** Zdjęcia na górę strony Galeria (kolejność: src/lib/kolejnoscGalerii.ts). Ustawia `sync-images -- --wyroznij`. */
	najlepsze?: boolean;
	exif: ExifZdjecia;
}

// Klucz w R2 (np. "zdjecia/DSC_1111.jpg") zamieniamy na pełny adres zdjęcia.
function adresZKlucza(klucz: string): string {
	return `${adresZdjec}/${klucz.split("/").map(encodeURIComponent).join("/")}`;
}

// Ten sam klucz, tylko w folderze "znak/" zamiast "zdjecia/" — tam sync-images
// wgrywa wersję ze znakiem wodnym. Musi być zgodne z kluczZnak()
// w scripts/sync-images-funkcje.mjs — pilnuje tego test w tests/integracyjne/galeria.test.ts (eksport tylko dla testu). Miniatury (Karta.astro) zostają na czystym oryginale,
// znak dostają tylko wersje do lightboksa i duże porównanie "przed/po" na stronie głównej.
// Klucz spoza "zdjecia/" zostałby bez zmian, więc zamiast kopii ze znakiem szedłby czysty oryginał — stąd błąd.
export function kluczZnak(klucz: string): string {
	if (!klucz.startsWith("zdjecia/")) {
		throw new Error(
			`galeria: nieoczekiwany klucz R2 "${klucz}" (powinien zaczynać się od "zdjecia/") — przerywam build, żeby nie wypuścić zdjęć bez znaku wodnego.`
		);
	}
	return klucz.replace(/^zdjecia\//, "znak/");
}

// --- Zdjęcia do lightboxa ---
// Oryginały w R2 ważą nawet kilka MB. Do powiększenia robimy przy buildzie
// mniejsze wersje w formacie webp — trafiają do /_astro/ na naszej domenie,
// więc oryginały z R2 nie są nigdzie podlinkowane na stronie.
// Dwa rozmiary (dłuższy bok w pikselach): przeglądarka sama wybierze
// mniejszy na telefon i większy na duży ekran. Zdjęć nie powiększamy.
const DLUZSZY_BOK_LIGHTBOXA = [1280, 1920];

export interface WersjaLightboxa {
	src: string;
	srcset: string;
	sizes: string;
	szerokosc: number;
	wysokosc: number;
}

async function wersjaDoLightboxa(adres: string, szerokosc: number, wysokosc: number): Promise<WersjaLightboxa> {
	const dluzszyBok = Math.max(szerokosc, wysokosc);
	const szerokosci = [
		...new Set(DLUZSZY_BOK_LIGHTBOXA.map((bok) => Math.round(szerokosc * Math.min(1, bok / dluzszyBok)))),
	];
	const najwieksza = szerokosci[szerokosci.length - 1];
	const wysokoscNajwiekszej = Math.round((najwieksza * wysokosc) / szerokosc);
	const proporcje = (szerokosc / wysokosc).toFixed(3);

	const obraz = await getImage({
		src: adres,
		width: najwieksza,
		height: wysokoscNajwiekszej,
		widths: szerokosci,
		format: "webp",
	});

	return {
		src: obraz.src,
		srcset: obraz.srcSet.attribute,
		// Jak szeroko zdjęcie wyświetla się w lightboxie: szerokość ekranu minus margines, ale nie więcej, niż pozwala
		// wysokość (ekran minus miejsce na podpis, licznik i EXIF) i proporcje zdjęcia. Zapas wysokości jest ten sam co
		// w klasach max-h zdjęcia w Galeria.astro: 10rem od md (48rem), 15rem na węższym ekranie. Zgodności pilnuje
		// tests/integracyjne/galeria.test.ts.
		sizes: `(min-width: 48rem) min(calc(100vw - 2rem), calc((100dvh - 10rem) * ${proporcje})), min(calc(100vw - 2rem), calc((100dvh - 15rem) * ${proporcje}))`,
		szerokosc: najwieksza,
		wysokosc: wysokoscNajwiekszej,
	};
}

// Wymiarów pliku "przed" nie ma w galeria.json, więc odczytujemy je z R2.
// Przy okazji build sam wykryje brakujący plik "przed" i przerwie się z jasnym komunikatem.
async function wersjaPrzed(adres: string, nazwaPliku: string): Promise<WersjaLightboxa> {
	let wymiary: { width: number; height: number };
	try {
		wymiary = await inferRemoteSize(adres);
	} catch (blad) {
		throw new Error(
			`galeria: nie mogę pobrać wersji "przed" dla ${nazwaPliku} (${adres}). Sprawdź, czy ten plik jest w R2 (npm run sync-images) i czy R2 odpowiada pod adresem z PUBLIC_R2_URL.`,
			{ cause: blad }
		);
	}
	return wersjaDoLightboxa(adres, wymiary.width, wymiary.height);
}

// Adres pliku w R2 z jego wersją na końcu („…?v=<skrót ETag>”) albo null, gdy pliku nie ma (404).
//
// Po co wersja: nazwy plików w /_astro/ Astro liczy z adresu źródła, a nie z treści pliku.
// Po `sync-images -- --podmien` w R2 leży nowa treść pod tym samym kluczem — bez wersji
// w adresie nowe zdjęcie dostałoby starą nazwę, a pliki z /_astro/ przeglądarka trzyma
// przez rok (public/_headers), sw.js też. Nowa treść = nowy ETag = nowa nazwa pliku.
// R2 przy pobieraniu pliku pomija część adresu po „?”.
//
// Samo sprawdzenie idzie z jednorazowym dopiskiem (?sprawdz=…), żeby ominąć pamięć podręczną
// Cloudflare przed R2 — tuż po podmianie mogłaby jeszcze oddać stary ETag.
//
// Sprawdzamy PRZED getImage(), bo getImage() z astro:assets NIE rzuca błędu, który dałoby się
// złapać — prawdziwe pobranie dzieje się w późniejszej, osobnej fazie builda.
// null TYLKO przy 404 (pliku naprawdę nie ma). Inna odpowiedź (5xx, 403, 429) albo brak połączenia
// przerywa build — inaczej chwilowa awaria R2 po cichu wypuściłaby zdjęcia bez znaku wodnego.
async function adresZWersjaWR2(adres: string): Promise<string | null> {
	let odpowiedz: Response;
	try {
		odpowiedz = await fetch(`${adres}?sprawdz=${Date.now()}`, { method: "HEAD" });
	} catch (blad) {
		throw new Error(`galeria: R2 nie odpowiada (${adres}) — przerywam build, żeby nie wypuścić zdjęć bez znaku wodnego.`, { cause: blad });
	}
	if (odpowiedz.status === 404) return null;
	if (!odpowiedz.ok) {
		throw new Error(`galeria: R2 zwróciło ${odpowiedz.status} dla ${adres} — przerywam build, żeby nie wypuścić zdjęć bez znaku wodnego.`);
	}
	// ETag z R2 to skrót MD5 treści w cudzysłowie — zostawiamy same litery i cyfry.
	// Bez ETag-u wystarczy data ostatniej zmiany pliku.
	const etag = (odpowiedz.headers.get("etag") ?? "").replace(/[^0-9a-z]/gi, "").slice(0, 12);
	const zmiana = Date.parse(odpowiedz.headers.get("last-modified") ?? "");
	const wersja = etag || (Number.isNaN(zmiana) ? "" : String(zmiana / 1000));
	return wersja ? `${adres}?v=${wersja}` : adres;
}

// Adres kopii ze znakiem wodnym (znak/… w R2) dla klucza „po” albo „przed”. Brak tej kopii (404) przerywa build tak samo
// jak awaria R2: inaczej w podglądzie, w danych dla Google i w sitemapie byłby czysty oryginał. sync-images zapisuje
// zdjęcie dopiero po wgraniu obu wersji, więc brak kopii to coś do naprawienia w R2, a nie zwykły stan.
// Wyjątek: po --usun pliku nie ma w R2 od razu, a galeria.json na main zmienia się dopiero po scaleniu PR-a
// ze zdjęciami — stąd dwie rady w komunikacie.
async function adresZeZnakiem(klucz: string, nazwaPliku: string, wersja: "po" | "przed"): Promise<string> {
	const adres = adresZKlucza(kluczZnak(klucz));
	const adresZWersja = await adresZWersjaWR2(adres);
	if (!adresZWersja) {
		const plik = klucz.replace(/^zdjecia\//, "");
		throw new Error(
			`galeria: w R2 nie ma kopii ze znakiem wodnym pliku „${wersja}” dla ${nazwaPliku} (${adres}) — przerywam build, żeby nie wypuścić zdjęć bez znaku wodnego. Jeśli to zdjęcie zostało właśnie usunięte (--usun): scal PR ze zdjęciami i nie uruchamiaj --podmien, bo wgrałoby je z powrotem do publicznego R2. W innym przypadku: włóż ${plik} do images/ i uruchom npm run sync-images -- --podmien ${nazwaPliku}`
		);
	}
	return adresZWersja;
}

export interface Zdjecie {
	/** Oryginał z R2 — z niego <Image> w Karta.astro robi miniaturę przy buildzie. */
	po: { src: string; width: number; height: number };
	lightbox: {
		po: WersjaLightboxa;
		przed?: WersjaLightboxa;
	};
	opis: string;
	kategoria: string[];
	wyroznione: boolean;
	paraSuwaka: boolean;
	najlepsze: boolean;
	exif: ExifZdjecia;
}

let obietnicaZdjec: Promise<Zdjecie[]> | null = null;

// Udany wynik liczony jest tylko raz na build (obie strony, które go potrzebują,
// dostają tę samą, już policzoną listę zamiast liczyć ją dwa razy).
// Nieudanej próby nie zapamiętujemy: po błędzie następne wywołanie liczy od nowa
// (build i tak się wtedy przerywa, ale serwer podglądu po chwilowej awarii R2 nie wymaga restartu).
export function wczytajZdjecia(): Promise<Zdjecie[]> {
	if (obietnicaZdjec) return obietnicaZdjec;
	const obietnica = zbudujListeZdjec();
	obietnicaZdjec = obietnica;
	obietnica.catch(() => {
		if (obietnicaZdjec === obietnica) obietnicaZdjec = null;
	});
	return obietnica;
}

async function zbudujListeZdjec(): Promise<Zdjecie[]> {
	const kompletne = (galeriaDane as ZdjecieZPliku[]).filter((z) => {
		const ok = Boolean(z.klucz && z.szerokosc && z.wysokosc);
		if (!ok) {
			console.warn(`galeria: pomijam ${z.nazwaPliku} — brakuje adresu w R2 albo wymiarów (uruchom npm run sync-images).`);
		}
		return ok;
	});

	return Promise.all(
		kompletne.map(async (z) => {
			// Czysty oryginał "po": z niego tylko miniatura (Karta.astro).
			// Gdyby go nie było (404), zostaje adres bez wersji — build i tak przerwie się na miniaturze.
			const adresPo = adresZKlucza(z.klucz!);
			const adresPoZWersja = (await adresZWersjaWR2(adresPo)) ?? adresPo;
			return {
				po: { src: adresPoZWersja, width: z.szerokosc!, height: z.wysokosc! },
				lightbox: {
					po: await wersjaDoLightboxa(await adresZeZnakiem(z.klucz!, z.nazwaPliku, "po"), z.szerokosc!, z.wysokosc!),
					przed: z.kluczPrzed
						? await wersjaPrzed(await adresZeZnakiem(z.kluczPrzed, z.nazwaPliku, "przed"), z.nazwaPliku)
						: undefined,
				},
				opis: z.opis,
				kategoria: z.kategorie,
				wyroznione: z.wyroznione ?? false,
				paraSuwaka: z.paraSuwaka ?? false,
				// Prawdziwy galeria.json dostaje to pole dopiero przy najbliższym `--wyroznij` — do tego czasu
				// wszystkie są false i cała galeria jest po prostu wymieszana.
				najlepsze: z.najlepsze ?? false,
				exif: z.exif,
			};
		})
	);
}

// Dane dla Google (Schema.org ImageGallery): duża wersja z lightboxa zamiast oryginału z R2.
export function zdjeciaDlaGoogle(zdjecia: Zdjecie[]) {
	return zdjecia.map((z) => ({
		po: { src: z.lightbox.po.src, width: z.lightbox.po.szerokosc, height: z.lightbox.po.wysokosc },
		opis: z.opis,
	}));
}