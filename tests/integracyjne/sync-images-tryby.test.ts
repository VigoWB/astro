import { basename } from "node:path";
import { DatabaseSync } from "node:sqlite";
import exifr from "exifr";
import piexif from "piexifjs";
import sharp from "sharp";
import { describe, expect, test, vi } from "vitest";
import { dekoderPikseli, listaZBazy, plikiDoWgrania, podmienPlik, usunZdjecie, zapiszListeWBazie } from "../../scripts/sync-images-funkcje.mjs";

// --usun i --podmien: co oba tryby naprawdę robią. R2, terminal i pliki to atrapy, baza jest prawdziwa, w pamięci.
// Jeden dziennik zbiera po kolei wszystko: ekran, pytania, odczyty, R2 i eksport — zła kolejność, pominięty krok
// albo brakujące `await` zmieniają dziennik. Oczekiwane klucze i teksty są wpisane z ręki.

type Plik = { klucz: string; bufor: Buffer; typ: string };

const exif = (zmiany: Record<string, unknown> = {}) => ({
	iso: null,
	przyslona: null,
	ogniskowa: null,
	czasNaswietlania: null,
	dataWykonania: null,
	make: null,
	model: null,
	lensModel: null,
	...zmiany,
});

// Jak w galeria.json. A: z „przed” i wszystkimi znacznikami. B: bez „przed”. C: bez klucza R2.
const A = {
	nazwaPliku: "wrzesień_26_EDYCJA_DSC7062.jpg",
	opis: "Pierścionek",
	kategorie: ["Biżuteria"],
	szerokosc: 3000,
	wysokosc: 2000,
	klucz: "zdjecia/wrzesień_26_EDYCJA_DSC7062.jpg" as string | null,
	kluczPrzed: "zdjecia/wrzesień_26_PRZED_DSC7062.jpg" as string | null,
	wyroznione: true,
	paraSuwaka: true,
	najlepsze: true,
	exif: exif({ iso: 100, make: "NIKON CORPORATION" }),
};
const B = {
	...A,
	nazwaPliku: "DSC_0002.jpg",
	opis: "",
	kategorie: [] as string[],
	klucz: "zdjecia/DSC_0002.jpg" as string | null,
	kluczPrzed: null,
	wyroznione: false,
	paraSuwaka: false,
	najlepsze: false,
};
const C = { ...B, nazwaPliku: "DSC_0003.jpg", klucz: null };
const LISTA = [B, C, A]; // kolejność jak w eksporcie (po nazwie pliku)

const PO = "images/wrzesień_26_EDYCJA_DSC7062.jpg";
const PRZED = "images/wrzesień_26_PRZED_DSC7062.jpg";
const FOLDER = ["wrzesień_26_EDYCJA_DSC7062.jpg", "wrzesień_26_PRZED_DSC7062.jpg"]; // zawartość images/
const KLUCZE = [
	"zdjecia/wrzesień_26_EDYCJA_DSC7062.jpg",
	"znak/wrzesień_26_EDYCJA_DSC7062.jpg",
	"zdjecia/wrzesień_26_PRZED_DSC7062.jpg",
	"znak/wrzesień_26_PRZED_DSC7062.jpg",
];
// Dane z aparatu z nowych plików (układ jak z pobierzExifZPary): puste pola nie mogą skasować zapisanych.
const NOWY_EXIF = {
	iso: 400,
	przyslona: null,
	ogniskowa: null,
	czas_naswietlania: null,
	data_wykonania: null,
	make: null,
	model: "NIKON Z6",
	lens_model: null,
};
const PODMIENIONE_A = { ...A, szerokosc: 4000, wysokosc: 3000, exif: { ...A.exif, iso: 400, model: "NIKON Z6" } };

// Atrapa asynchroniczna zapisuje się w dzienniku dopiero po chwili i dopiero wtedy odczytuje bazę. Bez tego brak
// `await` w trybie nie zmieniłby ani kolejności, ani stanu bazy w dzienniku.
const chwila = () => new Promise((dalej) => setTimeout(dalej, 1));
const poChwiliBlad = (blad: Error) => async () => {
	await chwila();
	throw blad;
};

function srodowisko({ lista = LISTA, odpowiedz = "tak", folder = FOLDER, odmowaPrzy = 0 } = {}) {
	const db = new DatabaseSync(":memory:");
	zapiszListeWBazie(db, lista, "src/data/galeria.json");
	const dziennik: unknown[][] = [];
	vi.spyOn(console, "log").mockImplementation((...a) => void dziennik.push(["ekran", a.join(" ")]));
	vi.spyOn(console, "error").mockImplementation((...a) => void dziennik.push(["błąd", a.join(" ")]));
	const poczatek = JSON.stringify(listaZBazy(db));
	const stan = () => (JSON.stringify(listaZBazy(db)) === poczatek ? "baza stara" : "baza zmieniona");
	const odmowa = new Error("R2 odrzuciło (403 Forbidden) — sprawdź klucze R2_* w .env.");
	let kasowania = 0;
	const atrapy = {
		plikiZFolderu: folder,
		pobierzKlienta: () => void dziennik.push(["klucze R2"]),
		zapytaj: async (pytanie: string) => {
			await chwila();
			dziennik.push(["pytanie", pytanie]);
			return odpowiedz;
		},
		usunZR2: async (klucz: string) => {
			await chwila();
			dziennik.push(["R2 kasuje", klucz, stan()]);
			if (++kasowania === odmowaPrzy) throw odmowa;
		},
		pobierzWymiary: async (sciezka: string) => {
			await chwila();
			dziennik.push(["wymiary", sciezka]);
			return { szerokosc: 4000, wysokosc: 3000 };
		},
		pobierzExifZPary: async (przed: string | null, po: string | null): Promise<Record<string, any>> => {
			await chwila();
			dziennik.push(["exif", przed, po]);
			return { ...NOWY_EXIF };
		},
		przygotujDoWgrania: async (sciezka: string, klucz: string, wersja: "po" | "przed"): Promise<Plik[]> => {
			await chwila();
			dziennik.push(["przygotuj", sciezka, klucz, wersja]);
			return [
				{ klucz, bufor: Buffer.from(`czysty ${wersja}`), typ: "image/jpeg" },
				{ klucz: klucz.replace("zdjecia/", "znak/"), bufor: Buffer.from(`znak ${wersja}`), typ: "image/jpeg" },
			];
		},
		wgrajDoR2: async (pliki: Plik[]) => {
			await chwila();
			dziennik.push(["R2 wgrywa", pliki.map((p) => `${p.klucz} = ${p.bufor}`), stan()]);
		},
		// W dzienniku to, co trafiłoby do galeria.json w chwili zapisu.
		eksportujJson: async (baza: DatabaseSync) => {
			await chwila();
			dziennik.push(["eksport", listaZBazy(baza)]);
		},
	};
	const nazwaPrzed = (nazwa: string) =>
		(db.prepare("SELECT nazwa_pliku_przed AS n FROM zdjecia WHERE nazwa_pliku = ?").get(nazwa) as { n: string | null }).n;
	return { db, dziennik, atrapy, odmowa, nazwaPrzed };
}

const PYTANIE_USUN = '   Wpisz dokładnie "wrzesień_26_EDYCJA_DSC7062.jpg", żeby potwierdzić: ';
const RADA_R2 =
	"\n   Usuwanie przerwane w połowie: część plików mogła już zniknąć z R2, a zdjęcie wciąż jest w galeria.json " +
	"(build strony może się teraz nie udać). Uruchom to samo polecenie jeszcze raz.";
const rodzaje = (dziennik: unknown[][]) => dziennik.map((w) => w[0]);

describe("--usun", () => {
	test("zdjęcie z „przed”: uwagi, klucze dostępu, pytanie, cztery kasowania, eksport bez zdjęcia, „Usunięto”; wynik 0", async () => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz: A.nazwaPliku });
		await expect(usunZdjecie(db, A.nazwaPliku, atrapy)).resolves.toBe(0);
		expect(dziennik).toEqual([
			["ekran", "🗑️  Do usunięcia: wrzesień_26_EDYCJA_DSC7062.jpg — Pierścionek"],
			["ekran", `   Z R2 zniknie: ${KLUCZE.join(", ")}`],
			["ekran", '   ⚠️  To zdjęcie jest w "Wybranych pracach" na stronie głównej — zniknie stamtąd.'],
			["ekran", "   ⚠️  To zdjęcie jest parą do suwaka na stronie głównej — w jego miejscu pojawi się zdjęcie zastępcze."],
			["ekran", "   ⚠️  To zdjęcie jest wśród najlepszych (góra strony Galeria) — zniknie stamtąd."],
			["ekran", "   Po usunięciu wybierz inne: npm run sync-images -- --wyroznij (przed wysłaniem PR-a, żeby poszło razem)."],
			["ekran", "   To działanie jest NIEODWRACALNE."],
			["klucze R2"],
			["pytanie", PYTANIE_USUN],
			["ekran", "   🗑️  Usuwanie z R2 (oryginały + wersje ze znakiem)..."],
			...KLUCZE.map((klucz) => ["R2 kasuje", klucz, "baza stara"]),
			["eksport", [B, C]],
			["ekran", '   ✅ Usunięto "wrzesień_26_EDYCJA_DSC7062.jpg" — z R2, bazy i src/data/galeria.json.'],
			[
				"ekran",
				'   Pliki w images/ (jeśli je masz) zostają — usuń je albo przenieś, bo zwykłe "npm run sync-images" dodałoby zdjęcie z powrotem.\n',
			],
		]);
		expect(listaZBazy(db)).toEqual([B, C]);
	});

	test("zdjęcie bez „przed”: dwa kasowania", async () => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz: "DSC_0002.jpg" });
		await expect(usunZdjecie(db, "DSC_0002.jpg", atrapy)).resolves.toBe(0);
		expect(dziennik.filter((w) => w[0] === "R2 kasuje").map((w) => w[1])).toEqual(["zdjecia/DSC_0002.jpg", "znak/DSC_0002.jpg"]);
		expect(listaZBazy(db)).toEqual([C, A]);
	});

	test.each(["", "tak", "DSC_0002.jpg", "WRZESIEŃ_26_EDYCJA_DSC7062.JPG"])("odpowiedź %j: „Anulowano”, wynik 0, nic nie ruszone", async (odpowiedz) => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz });
		await expect(usunZdjecie(db, A.nazwaPliku, atrapy)).resolves.toBe(0);
		expect(dziennik.slice(-2)).toEqual([
			["pytanie", PYTANIE_USUN],
			["ekran", "   Anulowano — nic nie zmieniono.\n"],
		]);
		expect(listaZBazy(db)).toEqual(LISTA);
	});

	test("potwierdzenie w zapisie NFD kasuje", async () => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz: A.nazwaPliku.normalize("NFD") });
		await usunZdjecie(db, A.nazwaPliku, atrapy);
		expect(dziennik.filter((w) => w[0] === "R2 kasuje")).toHaveLength(4);
	});

	test("nazwa po --usun w NFD i wielkimi literami znajduje zdjęcie, a pytanie pokazuje nazwę z bazy", async () => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz: "" });
		await expect(usunZdjecie(db, A.nazwaPliku.normalize("NFD").toUpperCase(), atrapy)).resolves.toBe(0);
		expect(dziennik).toContainEqual(["pytanie", PYTANIE_USUN]);
	});

	test.each([1, 3])("odmowa R2 przy %i. kluczu: powód i rada, dalsze klucze nietknięte, zdjęcie zostaje w bazie, bez eksportu", async (ktory) => {
		const { db, dziennik, atrapy, odmowa } = srodowisko({ odpowiedz: A.nazwaPliku, odmowaPrzy: ktory });
		await expect(usunZdjecie(db, A.nazwaPliku, atrapy)).rejects.toThrow(new Error(odmowa.message + RADA_R2));
		expect(dziennik.filter((w) => w[0] === "R2 kasuje")).toHaveLength(ktory);
		expect(rodzaje(dziennik)).not.toContain("eksport");
		expect(JSON.stringify(dziennik)).not.toContain("Usunięto");
		expect(listaZBazy(db)).toEqual(LISTA);
	});

	// Pliki są już skasowane, a zdjęcie zostało w galeria.json — komunikat musi powiedzieć, co z tym zrobić.
	test("nieudany zapis galeria.json po skasowaniu z R2: ten sam powód z radą, bez „Usunięto”", async () => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz: A.nazwaPliku });
		const zapis = "nie udało się zapisać src/data/galeria.json (EPERM) — poprzednia wersja pliku została nietknięta.";
		await expect(usunZdjecie(db, A.nazwaPliku, { ...atrapy, eksportujJson: poChwiliBlad(new Error(zapis)) })).rejects.toThrow(
			new Error(
				`${zapis}\n   Plików tego zdjęcia nie ma już w R2, a zdjęcie wciąż jest w galeria.json (build strony się nie uda). Uruchom to samo polecenie jeszcze raz.`
			)
		);
		expect(dziennik.filter((w) => w[0] === "R2 kasuje").map((w) => w[1])).toEqual(KLUCZE);
		expect(JSON.stringify(dziennik)).not.toContain("Usunięto");
	});

	test("klucz spoza zdjecia/: błąd przed pytaniem", async () => {
		const { db, dziennik, atrapy } = srodowisko({ lista: [{ ...B, klucz: "znak/DSC_0002.jpg" }] });
		await expect(usunZdjecie(db, "DSC_0002.jpg", atrapy)).rejects.toThrow("nieoczekiwany klucz R2");
		expect(dziennik).toEqual([]);
	});

	test("nazwy nie ma w bazie: wynik 1, bez pytania", async () => {
		const { db, dziennik, atrapy } = srodowisko();
		await expect(usunZdjecie(db, "DSC_9999.jpg", atrapy)).resolves.toBe(1);
		expect(dziennik).toEqual([["błąd", '❌ Nie znaleziono w bazie zdjęcia "DSC_9999.jpg" (podaj samą nazwę pliku „po”, bez folderu images/).']]);
	});

	test("przerwane pytanie (Ctrl+C): ten sam błąd, nic się nie zmienia", async () => {
		const { db, dziennik, atrapy } = srodowisko();
		const przerwano = new Error("Przerwano");
		await expect(usunZdjecie(db, A.nazwaPliku, { ...atrapy, zapytaj: poChwiliBlad(przerwano) })).rejects.toBe(przerwano);
		expect(rodzaje(dziennik).filter((r) => r === "R2 kasuje" || r === "eksport")).toEqual([]);
		expect(listaZBazy(db)).toEqual(LISTA);
	});
});

describe("--podmien", () => {
	test("oba pliki: cała kolejność, do R2 idzie to, co oddało przygotujDoWgrania(), eksport ma nowe dane", async () => {
		const { db, dziennik, atrapy, nazwaPrzed } = srodowisko();
		await expect(podmienPlik(db, A.nazwaPliku, atrapy)).resolves.toBe(0);
		expect(dziennik).toEqual([
			["ekran", "🔄 Podmiana dla: wrzesień_26_EDYCJA_DSC7062.jpg"],
			["ekran", '   "po" znaleziono lokalnie — nadpisze wersję w R2.'],
			["ekran", '   "przed" znaleziono lokalnie — nadpisze wersję w R2.'],
			["wymiary", PO],
			["exif", PRZED, PO],
			["przygotuj", PO, KLUCZE[0], "po"],
			["przygotuj", PRZED, KLUCZE[2], "przed"],
			["klucze R2"],
			["pytanie", "   Wgrać do R2 i zaktualizować bazę? (tak/nie): "],
			["ekran", "   ⬆️  Wgrywanie do R2 (oryginał + wersja ze znakiem)..."],
			[
				"R2 wgrywa",
				[`${KLUCZE[0]} = czysty po`, `${KLUCZE[1]} = znak po`, `${KLUCZE[2]} = czysty przed`, `${KLUCZE[3]} = znak przed`],
				"baza stara",
			],
			["eksport", [B, C, PODMIENIONE_A]],
			["ekran", '   ✅ Zaktualizowano "wrzesień_26_EDYCJA_DSC7062.jpg".\n'],
		]);
		expect(listaZBazy(db)).toEqual([B, C, PODMIENIONE_A]);
		expect(nazwaPrzed(A.nazwaPliku)).toBe("wrzesień_26_PRZED_DSC7062.jpg");
	});

	test("samo „po”: „przed” w bazie bez zmian", async () => {
		const { db, dziennik, atrapy, nazwaPrzed } = srodowisko({ folder: [FOLDER[0]] });
		await podmienPlik(db, A.nazwaPliku, atrapy);
		expect(dziennik).toContainEqual(["exif", null, PO]);
		expect(dziennik.filter((w) => w[0] === "przygotuj")).toEqual([["przygotuj", PO, KLUCZE[0], "po"]]);
		expect(listaZBazy(db)[2]).toEqual(PODMIENIONE_A);
		expect(nazwaPrzed(A.nazwaPliku)).toBe("wrzesień_26_PRZED_DSC7062.jpg");
	});

	test("samo „przed” dla zdjęcia bez „przed”: wymiary bez zmian, nowy klucz", async () => {
		const { db, dziennik, atrapy, nazwaPrzed } = srodowisko({ folder: ["przed_DSC_0002.jpg"] });
		await expect(podmienPlik(db, "DSC_0002.jpg", atrapy)).resolves.toBe(0);
		expect(dziennik).toContainEqual(["ekran", '   "przed" znaleziono lokalnie — doda nową wersję "przed".']);
		expect(rodzaje(dziennik)).not.toContain("wymiary");
		expect(dziennik).toContainEqual(["exif", "images/przed_DSC_0002.jpg", null]);
		expect(dziennik.filter((w) => w[0] === "przygotuj")).toEqual([
			["przygotuj", "images/przed_DSC_0002.jpg", "zdjecia/przed_DSC_0002.jpg", "przed"],
		]);
		expect(listaZBazy(db)[0]).toEqual({ ...B, kluczPrzed: "zdjecia/przed_DSC_0002.jpg", exif: { ...B.exif, iso: 400, model: "NIKON Z6" } });
		expect(nazwaPrzed("DSC_0002.jpg")).toBe("przed_DSC_0002.jpg");
	});

	// Nowy klucz zostawiłby w publicznym buckecie stary plik „przed”.
	test("„przed” pod nową nazwą: do R2 idzie pod stary klucz z galerii, w bazie zostaje klucz, a zmienia się nazwa", async () => {
		const staryKlucz = "zdjecia/wrzesień_26_EDYCJA_przed_DSC7062.jpg";
		const { db, dziennik, atrapy, nazwaPrzed } = srodowisko({ lista: [B, C, { ...A, kluczPrzed: staryKlucz }] });
		expect(nazwaPrzed(A.nazwaPliku)).toBe("wrzesień_26_EDYCJA_przed_DSC7062.jpg");
		await expect(podmienPlik(db, A.nazwaPliku, atrapy)).resolves.toBe(0);
		expect(dziennik).toContainEqual(["przygotuj", PRZED, staryKlucz, "przed"]);
		expect(dziennik).toContainEqual([
			"R2 wgrywa",
			[
				`${KLUCZE[0]} = czysty po`,
				`${KLUCZE[1]} = znak po`,
				`${staryKlucz} = czysty przed`,
				"znak/wrzesień_26_EDYCJA_przed_DSC7062.jpg = znak przed",
			],
			"baza stara",
		]);
		expect(listaZBazy(db)[2]).toEqual({ ...PODMIENIONE_A, kluczPrzed: staryKlucz });
		expect(nazwaPrzed(A.nazwaPliku)).toBe("wrzesień_26_PRZED_DSC7062.jpg");
	});

	// Plik „przed” w images/ bywa zapisany inaczej, niż wynikałoby z nazwy „po” — ma się znaleźć, a klucz zostaje z galerii.
	test.each([
		["pod dawną nazwą", "wrzesień_26_EDYCJA_przed_DSC7062.jpg"],
		["w NFD i z .JPG", "wrzesień_26_PRZED_DSC7062.JPG".normalize("NFD")],
	])("„przed” na dysku %s: ścieżka w pisowni z dysku, klucz z galerii", async (_, plik) => {
		const { db, dziennik, atrapy, nazwaPrzed } = srodowisko({ folder: [A.nazwaPliku, plik] });
		await expect(podmienPlik(db, A.nazwaPliku, atrapy)).resolves.toBe(0);
		expect(dziennik).toContainEqual(["przygotuj", `images/${plik}`, KLUCZE[2], "przed"]);
		expect(nazwaPrzed(A.nazwaPliku)).toBe(plik);
	});

	test.each(["tak", "TAK"])("odpowiedź %j wgrywa", async (odpowiedz) => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz });
		await podmienPlik(db, A.nazwaPliku, atrapy);
		expect(rodzaje(dziennik)).toContain("R2 wgrywa");
	});

	test.each(["", "nie", "t", "takk"])("odpowiedź %j: „Anulowano”, nic nie ruszone", async (odpowiedz) => {
		const { db, dziennik, atrapy } = srodowisko({ odpowiedz });
		await expect(podmienPlik(db, A.nazwaPliku, atrapy)).resolves.toBe(0);
		expect(dziennik.at(-1)).toEqual(["ekran", "   Anulowano — nic nie zmieniono.\n"]);
		expect(rodzaje(dziennik).filter((r) => r === "R2 wgrywa" || r === "eksport")).toEqual([]);
		expect(listaZBazy(db)).toEqual(LISTA);
	});

	test("plik .JPG na dysku przy .jpg w bazie: ścieżka w pisowni z dysku", async () => {
		const { db, dziennik, atrapy } = srodowisko({ folder: ["DSC_0002.JPG"] });
		await podmienPlik(db, "DSC_0002.jpg", atrapy);
		expect(dziennik).toContainEqual(["przygotuj", "images/DSC_0002.JPG", "zdjecia/DSC_0002.jpg", "po"]);
	});

	test("zdjęcie bez klucza w galerii: klucz z nazwy w bazie, nie z polecenia", async () => {
		const { db, dziennik, atrapy } = srodowisko({ folder: ["dsc_0003.JPG"] });
		await podmienPlik(db, "dsc_0003.JPG", atrapy);
		expect(dziennik).toContainEqual(["przygotuj", "images/dsc_0003.JPG", "zdjecia/DSC_0003.jpg", "po"]);
	});

	test.each([
		["PNG", "DSC_0002.png", '❌ "DSC_0002.png" to nie JPG — do R2 wysyłamy tylko JPG. Wyeksportuj zdjęcie jako JPG.'],
		["nazwy nie ma w bazie", "DSC_9999.jpg", '❌ "DSC_9999.jpg" nie ma jeszcze w bazie — dodaj je zwykłym "npm run sync-images".'],
		// Nazwa w komunikacie jest z polecenia, a nazwa „przed” z bazy.
		[
			"żadnego z plików nie ma w images/",
			"WRZESIEŃ_26_EDYCJA_DSC7062.JPG",
			'❌ Brak lokalnie "WRZESIEŃ_26_EDYCJA_DSC7062.JPG" i "wrzesień_26_PRZED_DSC7062.jpg" w images/ — nie ma czego wgrać.',
		],
	])("%s: wynik 1, bez pytania", async (_, nazwa, komunikat) => {
		const { db, dziennik, atrapy } = srodowisko({ folder: ["inne.jpg"] });
		await expect(podmienPlik(db, nazwa, atrapy)).resolves.toBe(1);
		expect(dziennik).toEqual([["błąd", komunikat]]);
	});

	test("odmowa R2: ten sam obiekt błędu, baza bez zmian, bez eksportu", async () => {
		const { db, dziennik, atrapy, odmowa } = srodowisko();
		await expect(podmienPlik(db, A.nazwaPliku, { ...atrapy, wgrajDoR2: poChwiliBlad(odmowa) })).rejects.toBe(odmowa);
		expect(rodzaje(dziennik)).not.toContain("eksport");
		expect(listaZBazy(db)).toEqual(LISTA);
	});

	// Od typu błędu zależy rada, którą wypisuje catch przy main().
	test("nieudany zapis galeria.json: ten sam obiekt błędu, bez „Zaktualizowano”", async () => {
		const { db, dziennik, atrapy } = srodowisko();
		const zapis = new Error("nie udało się zapisać src/data/galeria.json (EPERM)");
		await expect(podmienPlik(db, A.nazwaPliku, { ...atrapy, eksportujJson: poChwiliBlad(zapis) })).rejects.toBe(zapis);
		expect(rodzaje(dziennik)).toContain("R2 wgrywa");
		expect(JSON.stringify(dziennik)).not.toContain("Zaktualizowano");
	});

	test("zły plik: ten sam obiekt błędu, przerywa przed pytaniem", async () => {
		const { db, dziennik, atrapy } = srodowisko();
		const zly = new Error('wersja "po" (x.jpg): nie udało się wyczyścić pliku');
		await expect(podmienPlik(db, A.nazwaPliku, { ...atrapy, przygotujDoWgrania: poChwiliBlad(zly) })).rejects.toBe(zly);
		expect(rodzaje(dziennik).filter((r) => r !== "ekran" && r !== "wymiary" && r !== "exif")).toEqual([]);
		expect(listaZBazy(db)).toEqual(LISTA);
	});

	test("przerwane pytanie (Ctrl+C): ten sam błąd, nic się nie zmienia", async () => {
		const { db, dziennik, atrapy } = srodowisko();
		const przerwano = new Error("Przerwano");
		await expect(podmienPlik(db, A.nazwaPliku, { ...atrapy, zapytaj: poChwiliBlad(przerwano) })).rejects.toBe(przerwano);
		expect(rodzaje(dziennik).filter((r) => r === "R2 wgrywa" || r === "eksport")).toEqual([]);
		expect(listaZBazy(db)).toEqual(LISTA);
	});

	// Ze skryptu idzie tu prawdziwe plikiDoWgrania(), jak w przygotujDoWgrania(); znak wodny jest pominięty.
	test("prawdziwy JPG z autorem i GPS: do R2 nie trafia ani autor, ani GPS", async () => {
		const goly = await sharp({ create: { width: 32, height: 24, channels: 3, background: "#888888" } })
			.jpeg()
			.toBuffer();
		const dane = piexif.dump({
			"0th": { [piexif.ImageIFD.Artist]: "AUTOR-ARTIST" },
			GPS: {
				[piexif.GPSIFD.GPSLatitudeRef]: "N",
				[piexif.GPSIFD.GPSLatitude]: [
					[52, 1],
					[24, 1],
					[0, 1],
				],
				[piexif.GPSIFD.GPSLongitudeRef]: "E",
				[piexif.GPSIFD.GPSLongitude]: [
					[16, 1],
					[55, 1],
					[0, 1],
				],
			},
		});
		const surowy = Buffer.from(piexif.insert(dane, goly.toString("binary")), "binary");
		expect(await exifr.gps(surowy), "strażnik: oryginał ma GPS").toBeDefined();
		expect(surowy.includes("AUTOR-ARTIST"), "strażnik: oryginał ma autora").toBe(true);

		const { db, atrapy } = srodowisko({ folder: ["DSC_0002.jpg"] });
		const wyslane: Plik[] = [];
		const dekoduj = dekoderPikseli(sharp);
		await podmienPlik(db, "DSC_0002.jpg", {
			...atrapy,
			przygotujDoWgrania: (sciezka, klucz, wersja) =>
				plikiDoWgrania(surowy, klucz, { nalozZnak: async (b: Buffer) => b, dekoduj, wersja, nazwa: basename(sciezka) }),
			wgrajDoR2: async (pliki) => void wyslane.push(...pliki),
		});
		expect(wyslane.map((p) => p.klucz)).toEqual(["zdjecia/DSC_0002.jpg", "znak/DSC_0002.jpg"]);
		for (const { bufor } of wyslane) {
			expect(await exifr.gps(bufor)).toBeUndefined();
			expect(bufor.includes("AUTOR-ARTIST")).toBe(false);
		}
	});
});
