import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import * as modul from "../../scripts/sync-images-funkcje.mjs";
import {
	bezBom,
	bezPolskichLiter,
	czyDodacBezPrzed,
	czyJpg,
	exifDoBazy,
	kluczeDoUsuniecia,
	kluczZnak,
	liczbaLubNull,
	LIMIT_WYROZNIONYCH,
	NAJMNIEJSZE_LOGO,
	NAJMNIEJSZY_BOK_DO_ZNAKU,
	nazwyWersjiPrzed,
	nowePliki,
	odczytajOpcje,
	ostrzezenieOdczytuExif,
	ostrzezenieOLimicieWyroznionych,
	ostrzezenieOScaleniu,
	parsujKategorie,
	plikiPrzedBezPary,
	plikWFolderze,
	podpowiedzDoBleduR2,
	podsumowanieSprawdzenia,
	polaczExifPary,
	PORCJA_GALERII,
	radaPoPrzerwanejPodmianie,
	rozbijNaNumery,
	sciezkaDoSprawdzenia,
	segmentyJpeg,
	sprawdzPlik,
	sprawdzRozmiarDoZnaku,
	takaSamaNazwa,
	tekstLubNull,
	uwagiPrzedUsunieciem,
	wierszPoNazwie,
	wybierzPlikPrzed,
	wybierzZdjecia,
	wyczyscExifDoR2,
	wymiaryZMetadanych,
	zdjeciaTracaceWyroznienie,
	zdjeciaTracaceZnacznik,
	ZNAK_SZEROKOSC,
} from "../../scripts/sync-images-funkcje.mjs";
import { PORCJA_GALERII as PORCJA_GALERII_STRONY } from "../../src/lib/kolejnoscGalerii";
import { LIMIT_WYROZNIONYCH as LIMIT_WYROZNIONYCH_STRONY } from "../../src/lib/stronaGlowna";

// Czyste funkcje skryptu sync-images. Importujemy TYLKO scripts/sync-images-funkcje.mjs —
// scripts/sync-images.mjs uruchomiłby się przy imporcie (pytania w terminalu, R2, zapis galeria.json).

describe("kluczZnak()", () => {
	test("zamienia folder zdjecia/ na znak/ tylko na początku klucza", () => {
		expect(kluczZnak("zdjecia/DSC_1.jpg")).toBe("znak/DSC_1.jpg");
		expect(kluczZnak("zdjecia/październik_26_PRZED_DSC7102.jpg")).toBe("znak/październik_26_PRZED_DSC7102.jpg");
		expect(kluczZnak("zdjecia/zdjecia/x.jpg")).toBe("znak/zdjecia/x.jpg");
	});

	test.each(["znak/DSC_1.jpg", "DSC_1.jpg", "Zdjecia/DSC_1.jpg"])("przerywa przy kluczu spoza zdjecia/: %s", (klucz) => {
		expect(() => kluczZnak(klucz)).toThrow("nieoczekiwany klucz R2");
	});
});

describe("kluczeDoUsuniecia()", () => {
	const zPrzed = {
		r2_klucz: "zdjecia/listopad_26_EDYCJA_DSC1.jpg",
		r2_klucz_przed: "zdjecia/listopad_26_PRZED_DSC1.jpg",
	};
	const bezPrzed = { r2_klucz: "zdjecia/listopad_26_EDYCJA_DSC2.jpg", r2_klucz_przed: null };

	test("zdjęcie z „przed”: oryginał i kopia ze znakiem dla „po”, potem to samo dla „przed”", () => {
		expect(kluczeDoUsuniecia(zPrzed)).toEqual([
			"zdjecia/listopad_26_EDYCJA_DSC1.jpg",
			"znak/listopad_26_EDYCJA_DSC1.jpg",
			"zdjecia/listopad_26_PRZED_DSC1.jpg",
			"znak/listopad_26_PRZED_DSC1.jpg",
		]);
	});

	test("zdjęcie bez „przed”: tylko oryginał i kopia ze znakiem", () => {
		expect(kluczeDoUsuniecia(bezPrzed)).toEqual([
			"zdjecia/listopad_26_EDYCJA_DSC2.jpg",
			"znak/listopad_26_EDYCJA_DSC2.jpg",
		]);
	});

	test.each([
		["z „przed”", zPrzed],
		["bez „przed”", bezPrzed],
	])("każdy oryginał ma na liście swoją kopię ze znakiem wodnym (%s)", (_opis, wiersz) => {
		const klucze = kluczeDoUsuniecia(wiersz);
		const oryginaly = klucze.filter((klucz) => klucz.startsWith("zdjecia/"));
		expect(oryginaly.length).toBeGreaterThan(0);
		for (const oryginal of oryginaly) {
			expect(
				klucze,
				`kopia ze znakiem wodnym dla ${oryginal} — bez niej w publicznym buckecie zostałoby zdjęcie z usuniętej pracy`,
			).toContain(oryginal.replace(/^zdjecia\//, "znak/"));
		}
	});

	test("klucz spoza zdjecia/ przerywa, zanim cokolwiek zostanie skasowane", () => {
		expect(() => kluczeDoUsuniecia({ r2_klucz: "znak/DSC_1.jpg", r2_klucz_przed: null })).toThrow("nieoczekiwany klucz R2");
		expect(() => kluczeDoUsuniecia({ r2_klucz: "zdjecia/DSC_1.jpg", r2_klucz_przed: "znak/DSC_1.jpg" })).toThrow(
			"nieoczekiwany klucz R2",
		);
	});
});

describe("nazwyWersjiPrzed()", () => {
	test("nowy sposób: PRZED_ w miejscu EDYCJA_, potem dawny", () => {
		expect(nazwyWersjiPrzed("październik_26_EDYCJA_DSC7102.jpg")).toEqual([
			"październik_26_PRZED_DSC7102.jpg",
			"październik_26_EDYCJA_przed_DSC7102.jpg",
		]);
		expect(nazwyWersjiPrzed("wrzesień_26_EDYCJA_DSC7062.jpg")).toEqual([
			"wrzesień_26_PRZED_DSC7062.jpg",
			"wrzesień_26_EDYCJA_przed_DSC7062.jpg",
		]);
	});

	test("dawny sposób: przed_ przed numerem DSC albo na początku nazwy", () => {
		expect(nazwyWersjiPrzed("DSC_1234.jpg")).toEqual(["przed_DSC_1234.jpg"]);
		expect(nazwyWersjiPrzed("DSC_4968-Edytuj.jpg")).toEqual(["przed_DSC_4968-Edytuj.jpg"]);
		expect(nazwyWersjiPrzed("DSC1234.jpg")).toEqual(["przed_DSC1234.jpg"]);
		expect(nazwyWersjiPrzed("zegarek.jpg")).toEqual(["przed_zegarek.jpg"]);
	});

	test("wielkość liter w EDYCJA i DSC bez znaczenia", () => {
		expect(nazwyWersjiPrzed("listopad_26_edycja_dsc8001.JPG")).toEqual([
			"listopad_26_PRZED_dsc8001.JPG",
			"listopad_26_edycja_przed_dsc8001.JPG",
		]);
	});

	test("zdjęcie z telefonu (IMG) i z Fuji (DSCF): PRZED_ w miejscu EDYCJA_", () => {
		expect(nazwyWersjiPrzed("listopad_26_EDYCJA_IMG_1234.jpg")).toEqual([
			"listopad_26_PRZED_IMG_1234.jpg",
			"przed_listopad_26_EDYCJA_IMG_1234.jpg",
		]);
		expect(nazwyWersjiPrzed("listopad_26_EDYCJA_DSCF1234.jpg")).toEqual([
			"listopad_26_PRZED_DSCF1234.jpg",
			"przed_listopad_26_EDYCJA_DSCF1234.jpg",
		]);
	});
});

describe("wybierzPlikPrzed()", () => {
	test("znajduje plik w nowym sposobie nazywania", () => {
		const po = "październik_26_EDYCJA_DSC7102.jpg";
		expect(wybierzPlikPrzed(po, [po, "październik_26_PRZED_DSC7102.jpg"])).toBe("październik_26_PRZED_DSC7102.jpg");
	});

	test("znajduje plik w dawnym sposobie nazywania (polska litera w nazwie)", () => {
		expect(wybierzPlikPrzed("wrzesień_26_EDYCJA_DSC7062.jpg", ["wrzesień_26_EDYCJA_przed_DSC7062.jpg"])).toBe(
			"wrzesień_26_EDYCJA_przed_DSC7062.jpg"
		);
	});

	test("zwraca nazwę z listy przy innej wielkości liter", () => {
		expect(wybierzPlikPrzed("DSC_1234.jpg", ["DSC_1234.jpg", "PRZED_dsc_1234.JPG"])).toBe("PRZED_dsc_1234.JPG");
		expect(wybierzPlikPrzed("listopad_26_edycja_dsc8001.JPG", ["listopad_26_przed_dsc8001.jpg"])).toBe(
			"listopad_26_przed_dsc8001.jpg"
		);
	});

	test("nowy sposób ma pierwszeństwo, gdy są oba pliki", () => {
		expect(
			wybierzPlikPrzed("październik_26_EDYCJA_DSC7102.jpg", [
				"październik_26_EDYCJA_przed_DSC7102.jpg",
				"październik_26_PRZED_DSC7102.jpg",
			])
		).toBe("październik_26_PRZED_DSC7102.jpg");
	});

	test("bez pliku zwraca pierwszą oczekiwaną nazwę", () => {
		expect(wybierzPlikPrzed("DSC_5.jpg", [])).toBe("przed_DSC_5.jpg");
	});

	test("znajduje plik przed dla zdjęcia z telefonu (IMG) i z Fuji (DSCF); bez pliku podaje nazwę do komunikatu", () => {
		const po = ["listopad_26_EDYCJA_IMG_1234.jpg", "listopad_26_EDYCJA_DSCF1234.jpg"];
		const pliki = [...po, "listopad_26_PRZED_IMG_1234.jpg", "listopad_26_PRZED_DSCF1234.jpg"];
		expect(wybierzPlikPrzed(po[0], pliki)).toBe("listopad_26_PRZED_IMG_1234.jpg");
		expect(wybierzPlikPrzed(po[1], pliki)).toBe("listopad_26_PRZED_DSCF1234.jpg");
		expect(wybierzPlikPrzed(po[0], po)).toBe("listopad_26_PRZED_IMG_1234.jpg");
	});
});

describe("wybierzZdjecia()", () => {
	const pliki = [
		"._DSC_1.jpg",
		"DSC_1.jpg",
		"przed_DSC_1.jpg",
		"październik_26_EDYCJA_DSC7102.jpg",
		"październik_26_PRZED_DSC7102.jpg",
		"notatki.txt",
		"zegarek.jpg",
		"DSC_2.PNG",
		"DSC_3.jpeg",
		"DSC_4.tif",
		"listopad_26_EDYCJA_IMG_1234.jpg",
		"listopad_26_PRZED_IMG_1234.jpg",
		"listopad_26_EDYCJA_DSCF1234.jpg",
		"listopad_26_PRZED_DSCF1234.jpg",
		"IMG_5678.jpg",
		"logo.jpg",
		"._IMG_9.jpg",
		"DSC_5.HEIC",
		"DSC_6.heif",
		"DSC_7.TIFF",
		"foto.webp",
	];

	test("pomija pliki ukryte i inne niż JPG", () => {
		expect(wybierzZdjecia(pliki).zdjecia).toEqual([
			"DSC_1.jpg",
			"przed_DSC_1.jpg",
			"październik_26_EDYCJA_DSC7102.jpg",
			"październik_26_PRZED_DSC7102.jpg",
			"zegarek.jpg",
			"DSC_3.jpeg",
			"listopad_26_EDYCJA_IMG_1234.jpg",
			"listopad_26_PRZED_IMG_1234.jpg",
			"listopad_26_EDYCJA_DSCF1234.jpg",
			"listopad_26_PRZED_DSCF1234.jpg",
			"IMG_5678.jpg",
			"logo.jpg",
		]);
	});

	test("kandydaci: z EDYCJA_ albo numerem DSC, bez przed, posortowani", () => {
		expect(wybierzZdjecia(pliki).kandydaci).toEqual([
			"DSC_1.jpg",
			"DSC_3.jpeg",
			"listopad_26_EDYCJA_DSCF1234.jpg",
			"listopad_26_EDYCJA_IMG_1234.jpg",
			"październik_26_EDYCJA_DSC7102.jpg",
		]);
	});

	test("kandydaci: zdjęcie z telefonu (IMG) i z Fuji (DSCF) z EDYCJA_ — nie tylko z numerem DSC", () => {
		const { kandydaci } = wybierzZdjecia(pliki);
		expect(kandydaci).toContain("listopad_26_EDYCJA_IMG_1234.jpg");
		expect(kandydaci).toContain("listopad_26_EDYCJA_DSCF1234.jpg");
		expect(kandydaci).toContain("DSC_1.jpg"); // dawny sposób działa dalej
	});

	test("kandydaci: bez plików przed i bez ukrytych", () => {
		const { kandydaci } = wybierzZdjecia(pliki);
		expect(kandydaci).not.toContain("listopad_26_PRZED_IMG_1234.jpg");
		expect(kandydaci).not.toContain("przed_DSC_1.jpg");
		expect(kandydaci).not.toContain("._DSC_1.jpg");
	});

	test("kandydaci: wielkość liter w EDYCJA_ i rozszerzeniu bez znaczenia", () => {
		expect(wybierzZdjecia(["listopad_26_edycja_img_1.JPG", "listopad_26_Edycja_img_2.JPEG"]).kandydaci).toEqual([
			"listopad_26_Edycja_img_2.JPEG",
			"listopad_26_edycja_img_1.JPG",
		]);
	});

	test("bezOznaczenia: JPG bez EDYCJA_ i numeru DSC, posortowane, bez plików przed i ukrytych", () => {
		expect(wybierzZdjecia(pliki).bezOznaczenia).toEqual(["IMG_5678.jpg", "logo.jpg", "zegarek.jpg"]);
	});

	test("bezOznaczenia: pusta, gdy każdy JPG ma oznaczenie albo jest plikiem przed", () => {
		expect(wybierzZdjecia(["DSC_1.jpg", "przed_DSC_1.jpg", "listopad_26_EDYCJA_IMG_1.jpg", "listopad_26_PRZED_IMG_1.jpg"]).bezOznaczenia).toEqual(
			[]
		);
	});

	test("PNG na liście pominiętych (także przed_ i bez numeru DSC), posortowane, bez ukrytych", () => {
		expect(wybierzZdjecia(["DSC_1.jpg", "DSC_2.PNG"]).pominiete).toEqual(["DSC_2.PNG"]);
		expect(wybierzZdjecia(["DSC_2.PNG", "przed_DSC_2.png", "._DSC_9.png", "logo.png"]).pominiete).toEqual([
			"DSC_2.PNG",
			"logo.png",
			"przed_DSC_2.png",
		]);
	});

	test("pominiete: PNG, HEIC, HEIF, TIFF i WebP (wielkość liter bez znaczenia), posortowane, bez ukrytych", () => {
		expect(wybierzZdjecia([...pliki, "._ukryty.heic", "a.TIF", "b.png"]).pominiete).toEqual([
			"DSC_2.PNG",
			"DSC_4.tif",
			"DSC_5.HEIC",
			"DSC_6.heif",
			"DSC_7.TIFF",
			"a.TIF",
			"b.png",
			"foto.webp",
		]);
	});

	test("pominiete: nie zawiera JPG ani plików innych rodzajów (txt)", () => {
		const { pominiete } = wybierzZdjecia(pliki);
		expect(pominiete).not.toContain("notatki.txt");
		expect(pominiete).not.toContain("zegarek.jpg");
	});

	// „przed_” w opisie zdjęcia (przed „EDYCJA_”) nie robi z niego pliku „przed” — inaczej skrypt nie dodałby go do galerii.
	test.each([
		"sesja_przed_slubem_EDYCJA_DSC1.jpg",
		"sesja_przed_slubem_EDYCJA_IMG_1.jpg",
		"sprzed_lat_EDYCJA_DSC5.jpg",
		"sesja_przed_slubem_DSC1_EDYCJA_x.jpg",
	])("zdjęcie „po” z „przed_” w opisie jest kandydatem: %s", (nazwa) => {
		expect(wybierzZdjecia([nazwa]).kandydaci).toEqual([nazwa]);
	});

	test.each([
		"przed_listopad_26_EDYCJA_IMG_1234.jpg",
		"wrzesień_26_EDYCJA_przed_DSC7062.jpg",
		"listopad_26_EDYCJA_przed_IMG_1234.jpg",
		"sesja_przed_slubem_PRZED_DSC1.jpg",
		"sesja_przed_slubem_EDYCJA_przed_DSC1.jpg",
		"sesja_przed_slubem_DSC_1.jpg",
		"sesja_przed_DSC1_EDYCJA_x.jpg",
	])("plik „przed” nie jest kandydatem ani JPG bez oznaczenia: %s", (nazwa) => {
		const { zdjecia, kandydaci, bezOznaczenia } = wybierzZdjecia([nazwa]);
		expect(zdjecia).toEqual([nazwa]); // strażnik: plik jest wśród zdjęć, a nie odpadł wcześniej
		expect(kandydaci).toEqual([]);
		expect(bezOznaczenia).toEqual([]);
	});

	test.each([
		"październik_26_EDYCJA_DSC7102.jpg",
		"DSC_1234.jpg",
		"listopad_26_EDYCJA_IMG_1234.jpg",
		"sesja_przed_slubem_EDYCJA_DSC1.jpg",
		"sesja_DSC1_EDYCJA_x.jpg",
		"sesja_przed_slubem_DSC1_EDYCJA_x.jpg",
	])("każda nazwa „przed” dla %s jest też plikiem „przed”", (po) => {
		const nazwy = nazwyWersjiPrzed(po);
		const { zdjecia, kandydaci, bezOznaczenia } = wybierzZdjecia(nazwy);
		expect(zdjecia).toEqual(nazwy); // strażnik, jak wyżej
		expect(kandydaci).toEqual([]);
		expect(bezOznaczenia).toEqual([]);
	});
});

describe("czyDodacBezPrzed()", () => {
	test.each(["tak", " TAK ", "Tak", "tAk", "\ttak\n"])("zgoda: %j", (odpowiedz) => {
		expect(czyDodacBezPrzed(odpowiedz)).toBe(true);
	});

	test.each(["", " ", "nie", "t", "tak tak", "taak", "yes", "tak.", "n"])("nie zgoda (także sam Enter): %j", (odpowiedz) => {
		expect(czyDodacBezPrzed(odpowiedz)).toBe(false);
	});
});

describe("podpowiedzDoBleduR2()", () => {
	const KLUCZE = " — sprawdź klucze R2_* w .env.";
	const BUCKET = " — sprawdź nazwę bucketu (R2_BUCKET_NAME) w .env.";
	const CHWILOWY =
		" — chwilowy kłopot po stronie Cloudflare R2. Odczekaj kilka minut i uruchom to samo polecenie jeszcze raz (to, co już zapisane, zostaje).";
	const NIEZNANY = " — wklej ten komunikat do czatu z Claude.";

	test.each([
		[401, KLUCZE],
		[403, KLUCZE],
		[404, BUCKET],
		[429, CHWILOWY],
		[500, CHWILOWY],
		[503, CHWILOWY],
		[599, CHWILOWY],
		[400, NIEZNANY],
		[409, NIEZNANY],
		[600, NIEZNANY],
	])("status %i", (status, dopisek) => {
		expect(podpowiedzDoBleduR2(status)).toBe(dopisek);
	});

	test("awaria po stronie Cloudflare nie odsyła do kluczy w .env", () => {
		for (const status of [429, 500, 502, 503, 504]) {
			expect(podpowiedzDoBleduR2(status)).not.toContain("klucze");
		}
	});
});

describe("czyJpg()", () => {
	test.each(["DSC_1.jpg", "DSC_1.JPG", "DSC_1.jpeg", "zdjecia/październik_26_EDYCJA_DSC7102.JPEG"])("JPG: %s", (nazwa) => {
		expect(czyJpg(nazwa)).toBe(true);
	});

	test.each(["DSC_1.png", "DSC_1.tif", "DSC_1.jpg.png", "DSC_1.jpgx", "jpg"])("nie JPG: %s", (nazwa) => {
		expect(czyJpg(nazwa)).toBe(false);
	});
});

// Przejazd po znacznikach na małych plikach złożonych z bajtów: czytamy tylko strukturę JPEG-a,
// więc treść tabel może być byle jaka (takich plików nie da się zdekodować — piksele sprawdzają
// testy integracyjne na prawdziwych JPG-ach). Bajty zapisane kodami.
describe("przejazd po znacznikach JPEG-a (segmentyJpeg, wyczyscExifDoR2)", () => {
	const KLUCZ = "zdjecia/DSC_1.jpg";
	const seg = (znacznik: number, ...bajty: number[]) => [0xff, znacznik, (bajty.length + 2) >> 8, (bajty.length + 2) & 0xff, ...bajty];
	const tekst = (t: string) => [...Buffer.from(t, "latin1")];
	const jpeg = (...czesci: number[][]) => Buffer.from(czesci.flat());
	const SOI = [0xff, 0xd8];
	const EOI = [0xff, 0xd9];
	const DQT = seg(0xdb, 0x00, ...Array<number>(64).fill(1));
	const SOF0 = seg(0xc0, 8, 0, 8, 0, 8, 1, 1, 0x11, 0);
	const SOF2 = seg(0xc2, 8, 0, 8, 0, 8, 1, 1, 0x11, 0);
	const SOS = seg(0xda, 1, 1, 0x00, 0, 63, 0);
	const DANE = [0x12, 0x34]; // dane skanu
	// EXIF bez żadnego pola: nagłówek TIFF (MM) i pusty IFD0.
	const EXIF_PUSTY = seg(0xe1, ...tekst("Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x00\x00\x00\x00\x00"));

	test("FF 00 i RST0–7 w danych skanu to nie koniec obrazu", () => {
		const plik = jpeg(SOI, SOF0, SOS, [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd7, 0x78], EOI);
		expect(segmentyJpeg(plik)).toEqual(["SOI", "SOF0", "SOS", "EOI"]);
		expect(wyczyscExifDoR2(plik, KLUCZ).equals(plik)).toBe(true);
	});

	test("bajty wypełnienia FF przed znacznikiem", () => {
		const plik = jpeg(SOI, [0xff, 0xff], DQT, SOF0, SOS, [0x12, 0xff, 0xff], EOI);
		expect(segmentyJpeg(plik)).toEqual(["SOI", "DQT", "SOF0", "SOS", "EOI"]);
		expect(wyczyscExifDoR2(plik, KLUCZ).equals(jpeg(SOI, DQT, SOF0, SOS, [0x12], EOI))).toBe(true);
	});

	test("FF D9 w tabeli DHT między skanami nie kończy obrazu", () => {
		const dhtZFfD9 = seg(0xc4, 0x13, 1, 1, ...Array<number>(14).fill(0), 0xff, 0xd9);
		const plik = jpeg(SOI, SOF2, SOS, DANE, dhtZFfD9, SOS, [0x56], EOI);
		expect(segmentyJpeg(plik)).toEqual(["SOI", "SOF2", "SOS", "DHT", "SOS", "EOI"]);
		expect(wyczyscExifDoR2(plik, KLUCZ).equals(plik)).toBe(true);
	});

	test("APPn i COM po pierwszym skanie wypadają", () => {
		const xmp = seg(0xe1, ...tekst("http://ns.adobe.com/xap/1.0/\x00<x/>"));
		const plik = jpeg(SOI, SOF2, SOS, DANE, xmp, seg(0xfe, ...tekst("KOMENTARZ")), SOS, [0x56], EOI);
		expect(segmentyJpeg(wyczyscExifDoR2(plik, KLUCZ))).toEqual(["SOI", "SOF2", "SOS", "SOS", "EOI"]);
	});

	test("dane za końcem obrazu wypadają", () => {
		const plik = jpeg(SOI, SOF0, SOS, DANE, EOI, tekst("PODGLAD"));
		expect(segmentyJpeg(plik)).toEqual(["SOI", "SOF0", "SOS", "EOI", "(po EOI: 7 B)"]);
		expect(wyczyscExifDoR2(plik, KLUCZ).equals(jpeg(SOI, SOF0, SOS, DANE, EOI))).toBe(true);
	});

	// Najmniejszy poprawny profil ICC (132 B): rozmiar 132 w bajtach 0–3, „acsp” w bajtach 36–39, 0 tagów w bajtach 128–131.
	const PROFIL_132 = Array<number>(132).fill(0);
	PROFIL_132[3] = 132;
	PROFIL_132.splice(36, 4, ...tekst("acsp"));

	test("biała lista APPn: JFIF bez miniatury, wszystkie części ICC, Adobe 12 bajtów; reszta wypada", () => {
		const jfif = seg(0xe0, ...tekst("JFIF\x00"), 1, 2, 1, 0, 72, 0, 72, 2, 1, 10, 20, 30, 40, 50, 60);
		const icc1 = seg(0xe2, ...tekst("ICC_PROFILE\x00"), 1, 2, ...PROFIL_132.slice(0, 66));
		const icc2 = seg(0xe2, ...tekst("ICC_PROFILE\x00"), 2, 2, ...PROFIL_132.slice(66));
		const adobe = seg(0xee, ...tekst("Adobe"), 0, 100, 0, 0, 0, 0, 1, 0xcc, 0xdd); // 2 bajty za dużo
		const inne = [
			seg(0xe0, ...tekst("JFXX\x00\x10")),
			seg(0xe1, ...tekst("http://ns.adobe.com/xap/1.0/\x00<x/>")),
			seg(0xe2, ...tekst("MPF\x00MM")),
			seg(0xeb, ...tekst("JP\x00\x00C2PA")),
			seg(0xed, ...tekst("Photoshop 3.0\x00")),
			seg(0xfe, ...tekst("KOMENTARZ")),
		];
		const plik = jpeg(SOI, jfif, icc1, icc2, adobe, ...inne, DQT, SOF0, SOS, DANE, EOI);
		const jfifBezMiniatury = seg(0xe0, ...tekst("JFIF\x00"), 1, 2, 1, 0, 72, 0, 72, 0, 0); // długość 16
		const adobe12 = seg(0xee, ...tekst("Adobe"), 0, 100, 0, 0, 0, 0, 1); // długość 14
		expect(wyczyscExifDoR2(plik, KLUCZ).equals(jpeg(SOI, jfifBezMiniatury, icc1, icc2, adobe12, DQT, SOF0, SOS, DANE, EOI))).toBe(true);
	});

	test("części ICC po 1 bajcie (profil za krótki): błąd, pliku nie wysyłamy", () => {
		const icc1 = seg(0xe2, ...tekst("ICC_PROFILE\x00"), 1, 2, 0xaa);
		const icc2 = seg(0xe2, ...tekst("ICC_PROFILE\x00"), 2, 2, 0xbb);
		expect(() => wyczyscExifDoR2(jpeg(SOI, icc1, icc2, DQT, SOF0, SOS, DANE, EOI), KLUCZ)).toThrow(
			"nie udało się wyczyścić pliku (profil kolorów ICC jest niekompletny albo ma doklejone dane (profil krótszy niż 132 B (2 B)))"
		);
	});

	test("DNL za danymi obrazu: błąd, pliku nie wysyłamy", () => {
		const plik = jpeg(SOI, SOF0, SOS, DANE, seg(0xdc, 0, 8), EOI);
		expect(segmentyJpeg(plik)).toEqual(["SOI", "SOF0", "SOS", "DNL", "EOI"]); // strażnik
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(
			"nie udało się wyczyścić pliku (znacznik DNL (wysokość obrazu zapisana za danymi obrazu) — nieobsługiwany rodzaj JPEG-a)"
		);
	});

	test("EXIF bez pól z białej listy: segment APP1 Exif wypada", () => {
		const plik = jpeg(SOI, EXIF_PUSTY, SOF0, SOS, DANE, EOI);
		expect(segmentyJpeg(plik)).toContain("APP1 Exif"); // strażnik
		expect(wyczyscExifDoR2(plik, KLUCZ).equals(jpeg(SOI, SOF0, SOS, DANE, EOI))).toBe(true);
	});

	test.each([
		["bez SOI", Buffer.from("to nie jest jpeg"), "to nie jest plik JPEG"],
		["bez EOI (plik urwany)", jpeg(SOI, SOF0, SOS, DANE), "plik urwany — brak znacznika końca obrazu"],
		["segment dłuższy niż plik", jpeg(SOI, [0xff, 0xe1, 0x00, 0x50, 0x01]), "segment FFE1 wychodzi poza plik"],
		["śmieci między segmentami", jpeg(SOI, DQT, [0x00, 0x00], SOF0, SOS, DANE, EOI), "nieoczekiwane bajty"],
		["nieznany znacznik", jpeg(SOI, seg(0xf7, 0x00), SOF0, SOS, DANE, EOI), "nieznany segment FFF7"],
		["drugi SOF", jpeg(SOI, SOF0, SOF0, SOS, DANE, EOI), "drugi nagłówek obrazu (SOF)"],
		["SOS przed SOF", jpeg(SOI, SOS, DANE, EOI), "SOS przed SOF"],
		["RST poza danymi skanu", jpeg(SOI, [0xff, 0xd0], SOF0, SOS, DANE, EOI), "nieoczekiwany znacznik FFD0"],
		["FF 00 poza danymi skanu", jpeg(SOI, [0xff, 0x00], SOF0, SOS, DANE, EOI), "nieoczekiwany znacznik FF00"],
		["dwa bloki EXIF", jpeg(SOI, EXIF_PUSTY, EXIF_PUSTY, SOF0, SOS, DANE, EOI), "plik ma dwa bloki EXIF"],
		["nagłówek JFIF za krótki", jpeg(SOI, seg(0xe0, ...tekst("JFIF\x00"), 1, 2), SOF0, SOS, DANE, EOI), "uszkodzony nagłówek JFIF"],
		["segment Adobe za krótki", jpeg(SOI, seg(0xee, ...tekst("Adobe"), 0, 100), SOF0, SOS, DANE, EOI), "uszkodzony segment Adobe"],
		["bez danych obrazu", jpeg(SOI, SOF0, EOI), "brak danych obrazu"],
	] as [string, Buffer, string][])("%s: błąd, pliku nie wysyłamy", (_, plik, powod) => {
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(`nie udało się wyczyścić pliku (`);
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(powod);
	});

	test("komunikat błędu czyszczenia ma stały kształt", () => {
		expect(() => wyczyscExifDoR2(jpeg(SOI, SOF0, SOS, DANE), KLUCZ)).toThrow(
			new Error(
				"nie udało się wyczyścić pliku (plik urwany — brak znacznika końca obrazu) — nie wysyłam pliku, w którym mogłyby zostać " +
					"dane prywatne (GPS, numer seryjny, autor). Wyeksportuj zdjęcie jeszcze raz jako JPG i spróbuj ponownie."
			)
		);
	});

	test("nie JPG po nazwie: błąd, zanim cokolwiek przeczyta", () => {
		expect(() => wyczyscExifDoR2(jpeg(SOI, SOF0, SOS, DANE, EOI), "zdjecia/DSC_2.png")).toThrow(
			"nie udało się wyczyścić pliku (to nie JPG — do R2 wysyłamy tylko JPG)"
		);
	});
});

// Emoji zapisane kodami: ✅ to ✅, ❌ to ❌.
describe("podsumowanieSprawdzenia()", () => {
	test("wszystkie pliki czyste: kod wyjścia 0", () => {
		expect(podsumowanieSprawdzenia(4, 0)).toEqual({ tekst: "✅ Wszystkie pliki czyste (4)", kodWyjscia: 0 });
	});

	test("problemy: kod wyjścia 1", () => {
		expect(podsumowanieSprawdzenia(8, 2)).toEqual({
			tekst: "❌ Problemy: 2 — tych zdjęć nie podmieniaj, wklej wynik do czatu z Claude",
			kodWyjscia: 1,
		});
	});

	test("nie było czego sprawdzić: kod wyjścia 1, a nie „wszystko czyste”", () => {
		expect(podsumowanieSprawdzenia(0, 0)).toEqual({ tekst: expect.stringContaining("Nie ma plików JPG do sprawdzenia"), kodWyjscia: 1 });
	});
});

// --- D2: za małe zdjęcie na znak wodny ---

describe("sprawdzRozmiarDoZnaku()", () => {
	const KOMUNIKAT = (szerokosc: number, wysokosc: number) =>
		`zdjęcie jest za małe na znak wodny (${szerokosc}×${wysokosc} px, krótszy bok musi mieć co najmniej 219 px) — wyeksportuj je w pełnym rozmiarze`;

	// Liczba wpisana w teście, a nie policzona z modułu: ceil(48 / 0,22) = 219.
	test("próg to 219 px, liczony z najmniejszego logo (48 px) i jego szerokości względem zdjęcia (0,22)", () => {
		expect(NAJMNIEJSZY_BOK_DO_ZNAKU).toBe(219);
		expect(NAJMNIEJSZE_LOGO).toBe(48);
		expect(ZNAK_SZEROKOSC).toBe(0.22);
		// Z danych: przy 218 px logo (22% krótszego boku) byłoby węższe niż 48 px, przy 219 px — już nie.
		expect(218 * 0.22).toBeLessThan(48);
		expect(219 * 0.22).toBeGreaterThanOrEqual(48);
	});

	test.each([
		[218, 1000],
		[1000, 218],
		[1, 1],
		[218, 218],
	])("%i×%i: za małe — błąd z wymiarami i progiem", (szerokosc, wysokosc) => {
		expect(() => sprawdzRozmiarDoZnaku(szerokosc, wysokosc)).toThrow(new Error(KOMUNIKAT(szerokosc, wysokosc)));
	});

	test.each([
		[219, 219],
		[219, 4000],
		[4000, 219],
		[6000, 4000],
	])("%i×%i: wystarczy — nic nie rzuca", (szerokosc, wysokosc) => {
		expect(() => sprawdzRozmiarDoZnaku(szerokosc, wysokosc)).not.toThrow();
		expect(sprawdzRozmiarDoZnaku(szerokosc, wysokosc)).toBeUndefined();
	});
});

// --- D5: pojedyncze pliki w sprawdz-czyszczenie ---

describe("sciezkaDoSprawdzenia()", () => {
	test("sama nazwa to zawsze plik z folderu images", () => {
		expect(sciezkaDoSprawdzenia("DSC_1.jpg", "images")).toBe("images/DSC_1.jpg");
		expect(sciezkaDoSprawdzenia("październik_26_EDYCJA_DSC7102.jpg", "images")).toBe("images/październik_26_EDYCJA_DSC7102.jpg");
	});

	test.each([".\\DSC_1.jpg", "C:\\Users\\x\\r2.jpg", "../a.jpg", "images/DSC_1.jpg", "/tmp/r2-DSC_1.jpg", "kopie\\DSC_1.jpg"])(
		"ścieżka z „/” albo „\\” zostaje bez zmian: %s",
		(argument) => {
			expect(sciezkaDoSprawdzenia(argument, "images")).toBe(argument);
		}
	);
});

describe("sprawdzPlik()", () => {
	// Pliki, których odczyt się nie udaje, nie dochodzą do dekodera ani exifr — atrapy mają to pokazać.
	const zaleznosci = () => ({ dekoduj: vi.fn(), exifr: { gps: vi.fn(), parse: vi.fn() } });
	const bladOdczytu = (code?: string) => () => {
		throw Object.assign(new Error("komunikat systemu"), code ? { code } : {});
	};

	test.each([
		["ENOENT", "Błąd: nie ma pliku images/DSC_9.jpg"],
		["EISDIR", "Błąd: images/DSC_9.jpg to folder, a nie plik JPG"],
		["EACCES", "Błąd: nie mogę odczytać pliku images/DSC_9.jpg (EACCES)"],
		[undefined, "Błąd: nie mogę odczytać pliku images/DSC_9.jpg (komunikat systemu)"],
	])("czytaj rzuca błąd z kodem %s: jedna linia „Błąd: …” i problem", async (code, linia) => {
		const czytaj = vi.fn(bladOdczytu(code));
		const { dekoduj, exifr } = zaleznosci();
		const wynik = await sprawdzPlik("images/DSC_9.jpg", { czytaj, dekoduj, exifr });
		expect(wynik).toEqual({ linie: [linia], problem: true });
		expect(czytaj).toHaveBeenCalledTimes(1);
		expect(czytaj).toHaveBeenCalledWith("images/DSC_9.jpg");
		expect(dekoduj).not.toHaveBeenCalled();
		expect(exifr.gps).not.toHaveBeenCalled();
		expect(exifr.parse).not.toHaveBeenCalled();
	});

	test("ścieżka z „\\” w komunikacie błędu jest podana tak, jak ją wpisano", async () => {
		const { dekoduj, exifr } = zaleznosci();
		const wynik = await sprawdzPlik("C:\\kopie\\DSC_9.jpg", { czytaj: bladOdczytu("ENOENT"), dekoduj, exifr });
		expect(wynik.linie).toEqual(["Błąd: nie ma pliku C:\\kopie\\DSC_9.jpg"]);
	});
});

// --- D6: nazwy z polskimi literami zapisane na Windowsie (NFC) i na Macu (NFD) ---
// NFD tylko jako zapis \uXXXX: dosłowny znak łączony zamieniłby się przy zapisie pliku po cichu w NFC, a test sprawdzałby sam siebie.

describe("nazwy plików bez względu na zapis polskich liter (NFC/NFD)", () => {
	const NFC = "wrzesień_26_EDYCJA_DSC7060.jpg";
	const NFD = "wrzesien\u0301_26_EDYCJA_DSC7060.jpg";
	const PRZED_NFC = "wrzesień_26_PRZED_DSC7060.jpg";
	const PRZED_NFD = "wrzesien\u0301_26_PRZED_DSC7060.jpg";
	const DRUGIE = "październik_26_EDYCJA_DSC7102.jpg";

	test("strażnik: NFD to inny napis niż NFC, ale po normalizacji ten sam; NFD ma znak łączony zapisany kodem", () => {
		expect(NFD).not.toBe(NFC);
		expect(NFD.normalize("NFC")).toBe(NFC);
		expect(PRZED_NFD).not.toBe(PRZED_NFC);
		expect(PRZED_NFD.normalize("NFC")).toBe(PRZED_NFC);
		expect(NFD.length).toBe(NFC.length + 1);
		expect(NFD.codePointAt(NFD.indexOf("n") + 1)).toBe(0x0301);
	});

	describe("takaSamaNazwa()", () => {
		test("NFC i NFD to ta sama nazwa, w obie strony", () => {
			expect(takaSamaNazwa(NFC, NFD)).toBe(true);
			expect(takaSamaNazwa(NFD, NFC)).toBe(true);
			expect(takaSamaNazwa(NFD, NFD)).toBe(true);
		});

		test("poza zapisem polskich liter znak w znak: wielkość liter i inne nazwy się liczą", () => {
			expect(takaSamaNazwa("DSC_1.jpg", "dsc_1.jpg")).toBe(false);
			expect(takaSamaNazwa("DSC_1.jpg", "DSC_2.jpg")).toBe(false);
			expect(takaSamaNazwa(NFC, DRUGIE)).toBe(false);
			expect(takaSamaNazwa(NFC.toUpperCase(), NFD)).toBe(false);
		});
	});

	describe("wybierzPlikPrzed()", () => {
		test("po w NFC, przed w NFD: znajduje i zwraca nazwę w pisowni z listy (NFD)", () => {
			const wynik = wybierzPlikPrzed(NFC, [NFD, PRZED_NFD]);
			expect(wynik).toBe(PRZED_NFD);
			expect(wynik).not.toBe(PRZED_NFC);
		});

		test("po w NFD, przed w NFC: znajduje i zwraca nazwę w pisowni z listy (NFC)", () => {
			const wynik = wybierzPlikPrzed(NFD, [NFC, PRZED_NFC]);
			expect(wynik).toBe(PRZED_NFC);
			expect(wynik).not.toBe(PRZED_NFD);
		});

		test("wielkość liter dalej bez znaczenia, razem z różnicą NFC/NFD", () => {
			expect(wybierzPlikPrzed(NFC, [PRZED_NFD.toUpperCase()])).toBe(PRZED_NFD.toUpperCase());
		});

		test("bez pliku: pierwsza oczekiwana nazwa w pisowni argumentu", () => {
			expect(wybierzPlikPrzed(NFD, [])).toBe(PRZED_NFD);
		});
	});

	describe("plikiPrzedBezPary()", () => {
		test("po w NFC, przed w NFD: to nie jest brak pary (w obie strony)", () => {
			expect(plikiPrzedBezPary([NFC, PRZED_NFD], [NFC])).toEqual([]);
			expect(plikiPrzedBezPary([NFD, PRZED_NFC], [NFD])).toEqual([]);
			expect(plikiPrzedBezPary([NFD, PRZED_NFC], [NFC])).toEqual([]);
		});

		test("prawdziwy brak pary w NFD dalej jest zgłaszany, z nazwą w zapisie z listy", () => {
			const bezPary = "wrzesien\u0301_26_PRZED_DSC9999.jpg";
			expect(plikiPrzedBezPary([NFC, PRZED_NFD, bezPary], [NFC])).toEqual([
				{ plik: bezPary, pasujacePo: "wrzesien\u0301_26_EDYCJA_DSC9999.jpg" },
			]);
		});
	});

	describe("nowePliki()", () => {
		test("zostawia kandydata, którego nie ma wśród wgranych, i kolejność kandydatów", () => {
			expect(nowePliki(["C.jpg", NFC, "A.jpg", DRUGIE], new Set([NFC, "A.jpg"]))).toEqual(["C.jpg", DRUGIE]);
			expect(nowePliki(["C.jpg", "B.jpg", "A.jpg"], new Set<string>())).toEqual(["C.jpg", "B.jpg", "A.jpg"]);
		});

		test("kandydat w NFD, wgrany w NFC (i odwrotnie): to już wgrane zdjęcie, nie nowe", () => {
			expect(nowePliki([NFD, DRUGIE], new Set([NFC]))).toEqual([DRUGIE]);
			expect(nowePliki([NFC, DRUGIE], new Set([NFD]))).toEqual([DRUGIE]);
		});

		test("wgrane jako lista tak samo jak jako Set; nowy kandydat zostaje w pisowni z dysku", () => {
			expect(nowePliki([NFD, DRUGIE], [NFC])).toEqual([DRUGIE]);
			const nowy = nowePliki([NFD], new Set([DRUGIE]));
			expect(nowy).toEqual([NFD]);
			expect(nowy[0]).not.toBe(NFC); // pisownia z dysku, bez normalizacji
		});

		// Windows i domyślnie Mac nie rozróżniają wielkości liter: DSC_1.JPG to ten sam plik co DSC_1.jpg w bazie.
		test("wielkość liter bez znaczenia: ponownie wyeksportowany .JPG nie jest nowym zdjęciem", () => {
			expect(nowePliki(["DSC_1.JPG", "DSC_2.jpg"], new Set(["DSC_1.jpg"]))).toEqual(["DSC_2.jpg"]);
			expect(nowePliki(["dsc_1.jpg"], ["DSC_1.JPG"])).toEqual([]);
		});

		test("wielkość liter razem z różnicą NFC/NFD: NFD wielkimi literami przy NFC w bazie to nie nowe zdjęcie", () => {
			expect(nowePliki([NFD.toUpperCase(), DRUGIE], new Set([NFC]))).toEqual([DRUGIE]);
		});

		test("kandydat w innej wielkości liter zostaje w pisowni z dysku, gdy jest nowy", () => {
			expect(nowePliki(["DSC_9.JPG"], new Set(["DSC_1.jpg"]))).toEqual(["DSC_9.JPG"]);
		});
	});

	describe("wierszPoNazwie()", () => {
		const wiersze = [
			{ id: 1, nazwa_pliku: NFC },
			{ id: 2, nazwa_pliku: "DSC_2.jpg" },
		];

		test("znajduje wiersz po nazwie w obu zapisach i oddaje wiersz z bazy", () => {
			expect(wierszPoNazwie(wiersze, NFD)).toBe(wiersze[0]);
			expect(wierszPoNazwie(wiersze, NFC)).toBe(wiersze[0]);
			expect(wierszPoNazwie([{ id: 3, nazwa_pliku: NFD }], NFC)?.id).toBe(3);
			expect(wierszPoNazwie(wiersze, "DSC_2.jpg")).toBe(wiersze[1]);
		});

		test("bez trafienia: null (inna nazwa i pusta lista)", () => {
			expect(wierszPoNazwie(wiersze, "DSC_3.jpg")).toBeNull();
			expect(wierszPoNazwie([], NFC)).toBeNull();
		});

		// Ściąga każe kopiować nazwę z Eksploratora: po ponownym eksporcie jako .JPG --podmien ma znaleźć wiersz .jpg.
		test("wielkość liter bez znaczenia: oddaje wiersz z bazy", () => {
			expect(wierszPoNazwie(wiersze, "dsc_2.jpg")).toBe(wiersze[1]);
			expect(wierszPoNazwie(wiersze, "DSC_2.JPG")).toBe(wiersze[1]);
		});

		test("wielkość liter razem z różnicą NFC/NFD: NFD wielkimi literami przy NFC w bazie", () => {
			expect(wierszPoNazwie(wiersze, NFD.toUpperCase())).toBe(wiersze[0]);
		});

		// W bazie mogą być dwa wiersze różniące się tylko wielkością liter (dodane przed zmianą).
		test("dokładna nazwa wygrywa, bez względu na kolejność wierszy; inaczej pierwszy bez względu na wielkość liter", () => {
			const dwa = [{ id: 1, nazwa_pliku: "DSC_1.JPG" }, { id: 2, nazwa_pliku: "DSC_1.jpg" }];
			expect(wierszPoNazwie(dwa, "DSC_1.jpg")?.id).toBe(2);
			expect(wierszPoNazwie(dwa, "DSC_1.JPG")?.id).toBe(1);
			expect(wierszPoNazwie(dwa, "dsc_1.jpg")?.id).toBe(1);
			expect(wierszPoNazwie([...dwa].reverse(), "DSC_1.jpg")?.id).toBe(2);
			expect(wierszPoNazwie([...dwa].reverse(), "DSC_1.JPG")?.id).toBe(1);
		});

		test("dwa wiersze o tej samej nazwie w różnym zapisie: pierwszy z listy", () => {
			const podwojne = [{ id: 7, nazwa_pliku: NFD }, { id: 8, nazwa_pliku: NFC }];
			expect(wierszPoNazwie(podwojne, NFC)?.id).toBe(7);
		});
	});

	describe("plikWFolderze()", () => {
		test("oddaje nazwę w pisowni z listy (z dysku), a nie tę, o którą pytamy", () => {
			const wynik = plikWFolderze(NFC, ["x.jpg", NFD]);
			expect(wynik).toBe(NFD);
			expect(wynik).not.toBe(NFC);
			expect(plikWFolderze(NFD, [NFC])).toBe(NFC);
			expect(plikWFolderze("x.jpg", ["x.jpg", NFD])).toBe("x.jpg");
		});

		// Windows i domyślnie Mac nie rozróżniają wielkości liter, więc zdjęcie wyeksportowane ponownie jako .JPG
		// to dla nich ten sam plik co .jpg w bazie.
		test("wielkość liter bez znaczenia: zwraca nazwę z dysku", () => {
			expect(plikWFolderze("DSC_6910.jpg", ["DSC_6910.JPG"])).toBe("DSC_6910.JPG");
			expect(plikWFolderze("X.JPG", ["x.jpg"])).toBe("x.jpg");
		});

		test("wielkość liter razem z różnicą NFC/NFD", () => {
			expect(plikWFolderze(NFC, [NFD.toUpperCase()])).toBe(NFD.toUpperCase());
		});

		// Na Linuksie w jednym folderze mogą leżeć dwa pliki różniące się tylko wielkością liter.
		test("dokładna nazwa wygrywa z inną wielkością liter, bez względu na kolejność na liście", () => {
			expect(plikWFolderze("DSC_1.jpg", ["DSC_1.JPG", "DSC_1.jpg"])).toBe("DSC_1.jpg");
			expect(plikWFolderze("DSC_1.jpg", ["DSC_1.jpg", "DSC_1.JPG"])).toBe("DSC_1.jpg");
			expect(plikWFolderze("DSC_1.JPG", ["DSC_1.jpg", "DSC_1.JPG"])).toBe("DSC_1.JPG");
		});

		test("bez trafienia: null (inna nazwa i pusta lista)", () => {
			expect(plikWFolderze(NFC, [DRUGIE, "x.jpg"])).toBeNull();
			expect(plikWFolderze("DSC_2.jpg", ["DSC_1.JPG"])).toBeNull();
			expect(plikWFolderze(NFC, [])).toBeNull();
		});
	});
});

describe("plikiPrzedBezPary()", () => {
	const zdjecia = [
		"DSC_1.jpg",
		"przed_DSC_1.jpg",
		"przed_DSC_9.jpg",
		"listopad_26_PRZED_DSC8000.jpg",
		"październik_26_EDYCJA_DSC7102.jpg",
		"październik_26_PRZED_DSC7102.jpg",
		"wrzesień_26_EDYCJA_przed_DSC7062.jpg",
	];
	const nazwyPo = ["DSC_1.jpg", "październik_26_EDYCJA_DSC7102.jpg"];

	test("wskazuje pliki przed bez pary i podpowiada nazwę po", () => {
		expect(plikiPrzedBezPary(zdjecia, nazwyPo)).toEqual([
			{ plik: "przed_DSC_9.jpg", pasujacePo: "DSC_9.jpg" },
			{ plik: "listopad_26_PRZED_DSC8000.jpg", pasujacePo: "listopad_26_EDYCJA_DSC8000.jpg" },
			{ plik: "wrzesień_26_EDYCJA_przed_DSC7062.jpg", pasujacePo: "wrzesień_26_EDYCJA_DSC7062.jpg" },
		]);
	});

	test("zdjęcie z telefonu (IMG) i z Fuji (DSCF) z plikiem przed ma parę", () => {
		const para = ["listopad_26_PRZED_IMG_1234.jpg", "listopad_26_PRZED_DSCF1234.jpg"];
		const po = ["listopad_26_EDYCJA_IMG_1234.jpg", "listopad_26_EDYCJA_DSCF1234.jpg"];
		expect(plikiPrzedBezPary([...po, ...para], po)).toEqual([]);
	});

	test("pomija przed, którego po jest już w bazie", () => {
		expect(plikiPrzedBezPary(zdjecia, [...nazwyPo, "wrzesień_26_EDYCJA_DSC7062.jpg"])).toEqual([
			{ plik: "przed_DSC_9.jpg", pasujacePo: "DSC_9.jpg" },
			{ plik: "listopad_26_PRZED_DSC8000.jpg", pasujacePo: "listopad_26_EDYCJA_DSC8000.jpg" },
		]);
	});

	test("zdjęcie „po” z „przed_” w opisie ma parę i samo nie jest plikiem „przed”", () => {
		const po = "sesja_przed_slubem_EDYCJA_DSC1.jpg";
		expect(plikiPrzedBezPary([po, "sesja_przed_slubem_PRZED_DSC1.jpg"], [po])).toEqual([]);
	});

	// „przed_” z opisu zostaje w podpowiadanej nazwie — znika tylko to, które oznacza wersję „przed”.
	test("bez pary podpowiada nazwę „po” z opisem bez zmian", () => {
		const przed = ["sesja_przed_slubem_PRZED_DSC1.jpg", "sesja_przed_slubem_EDYCJA_przed_DSC1.jpg"];
		expect(plikiPrzedBezPary(przed, [])).toEqual(przed.map((plik) => ({ plik, pasujacePo: "sesja_przed_slubem_EDYCJA_DSC1.jpg" })));
	});

	test("numer DSC przed „EDYCJA_”: „przed” bez pary podpowiada nazwę bez „przed_”", () => {
		const plik = "sesja_przed_DSC1_EDYCJA_x.jpg";
		expect(plikiPrzedBezPary([plik], [])).toEqual([{ plik, pasujacePo: "sesja_DSC1_EDYCJA_x.jpg" }]);
	});
});

describe("bezPolskichLiter()", () => {
	test("usuwa polskie litery z nazw opcji", () => {
		expect(bezPolskichLiter("--usuń")).toBe("--usun");
		expect(bezPolskichLiter("--wyróżnij")).toBe("--wyroznij");
		expect(bezPolskichLiter("--podmień")).toBe("--podmien");
		expect(bezPolskichLiter("Łódź")).toBe("Lodz");
	});
});

// Zawsze z jawnym env: npm test sam ustawia mnóstwo zmiennych npm_config_*.
describe("odczytajOpcje()", () => {
	test("bez opcji zwraca puste wartości", () => {
		expect(odczytajOpcje([], {})).toEqual({ opcja: null, plik: null });
	});

	test("rozpoznaje opcję bez względu na wielkość liter i polskie litery", () => {
		expect(odczytajOpcje(["--uzupelnij"], {})).toEqual({ opcja: "--uzupelnij", plik: null });
		expect(odczytajOpcje(["--WYRÓŻNIJ"], {}).opcja).toBe("--wyroznij");
	});

	test("nazwa pliku po opcji zostaje bez zmian", () => {
		expect(odczytajOpcje(["--USUŃ", "DSC_1.JPG"], {})).toEqual({ opcja: "--usun", plik: "DSC_1.JPG" });
		expect(odczytajOpcje(["--podmień", "październik_26_EDYCJA_DSC7102.jpg"], {})).toEqual({
			opcja: "--podmien",
			plik: "październik_26_EDYCJA_DSC7102.jpg",
		});
	});

	test("brak nazwy pliku po --usun", () => {
		expect(() => odczytajOpcje(["--usun"], {})).toThrow("Podaj nazwę pliku");
		expect(() => odczytajOpcje(["--usun", "--wyroznij"], {})).toThrow("Podaj nazwę pliku");
	});

	test("dwie opcje naraz", () => {
		expect(() => odczytajOpcje(["--wyroznij", "--uzupelnij"], {})).toThrow("Podaj jedną opcję naraz");
	});

	test("nieznana opcja albo argument", () => {
		expect(() => odczytajOpcje(["--cos"], {})).toThrow('Nieznana opcja albo argument: "--cos"');
		expect(() => odczytajOpcje(["DSC_1.jpg"], {})).toThrow("Nieznana opcja albo argument");
	});

	test("wykrywa opcję przejętą przez npm", () => {
		expect(() => odczytajOpcje(["DSC_1.jpg"], { npm_config_usun: "true" })).toThrow("Opcję --usun przejął npm");
	});

	test("inne zmienne npm_config_* nie przeszkadzają", () => {
		expect(odczytajOpcje([], { npm_config_cache: "/tmp" })).toEqual({ opcja: null, plik: null });
	});
});

describe("rozbijNaNumery()", () => {
	test("rozbija numery oddzielone przecinkiem i spacją, bez powtórzeń", () => {
		expect(rozbijNaNumery("1, 3 5", 5)).toEqual([1, 3, 5]);
		expect(rozbijNaNumery("3,1,3", 5)).toEqual([3, 1]);
		expect(rozbijNaNumery("  2  ", 5)).toEqual([2]);
	});

	test.each(["1;3", "1-3", "0", "6", "abc", ",", ""])("odrzuca cały wpis przy błędnym fragmencie: %j", (tekst) => {
		const ostrzezenie = vi.spyOn(console, "warn").mockImplementation(() => {});
		expect(rozbijNaNumery(tekst, 5)).toBeNull();
		expect(ostrzezenie).toHaveBeenCalledWith(expect.stringContaining("od 1 do 5"));
	});
});

describe("zdjeciaTracaceWyroznienie()", () => {
	const wszystkie = [
		{ id: 1, nazwa_pliku: "A.jpg", wyroznione: 1 },
		{ id: 2, nazwa_pliku: "B.jpg", wyroznione: 1 },
		{ id: 3, nazwa_pliku: "C.jpg", wyroznione: 0 },
		{ id: 4, nazwa_pliku: "D.jpg", wyroznione: 1 },
	];
	const tracace = (numery: number[]) =>
		zdjeciaTracaceWyroznienie(wszystkie, numery).map((w) => ({ nazwa: w.nazwa_pliku, numer: w.numer }));

	test("sam numer nowego zdjęcia zdejmuje wyróżnienie z pozostałych", () => {
		expect(tracace([3])).toEqual([
			{ nazwa: "A.jpg", numer: 1 },
			{ nazwa: "B.jpg", numer: 2 },
			{ nazwa: "D.jpg", numer: 4 },
		]);
	});

	test("wszystkie numery: nikt nie traci", () => {
		expect(tracace([1, 2, 3, 4])).toEqual([]);
	});

	test("brak: tracą wszystkie wyróżnione", () => {
		expect(tracace([])).toEqual([
			{ nazwa: "A.jpg", numer: 1 },
			{ nazwa: "B.jpg", numer: 2 },
			{ nazwa: "D.jpg", numer: 4 },
		]);
	});

	test("część numerów: traci reszta", () => {
		expect(tracace([2, 4])).toEqual([{ nazwa: "A.jpg", numer: 1 }]);
	});

	// Wrapper patrzy tylko na „wyroznione” — zdjęcie „najlepsze” bez wyróżnienia nie ma czego tracić.
	test("znacznik „najlepsze” nie wpływa na wynik", () => {
		const zNajlepszymi = [
			{ id: 1, nazwa_pliku: "A.jpg", wyroznione: 0, najlepsze: 1 },
			{ id: 2, nazwa_pliku: "B.jpg", wyroznione: 1, najlepsze: 0 },
		];
		expect(zdjeciaTracaceWyroznienie(zNajlepszymi, [1]).map((w) => w.nazwa_pliku)).toEqual(["B.jpg"]);
	});
});

describe("zdjeciaTracaceZnacznik()", () => {
	// „wyroznione” i „najlepsze” ustawione tak, żeby żadna lista nie była odbiciem drugiej:
	// pomylenie pola dałoby inny wynik niż oczekiwany.
	const wszystkie = [
		{ id: 1, nazwa_pliku: "A.jpg", wyroznione: 1, najlepsze: 0 },
		{ id: 2, nazwa_pliku: "B.jpg", wyroznione: 0, najlepsze: 1 },
		{ id: 3, nazwa_pliku: "C.jpg", wyroznione: 0, najlepsze: 0 },
		{ id: 4, nazwa_pliku: "D.jpg", wyroznione: 1, najlepsze: 1 },
		{ id: 5, nazwa_pliku: "E.jpg", wyroznione: 0, najlepsze: 1 },
	];
	const tracace = (numery: number[], pole: "wyroznione" | "najlepsze") =>
		zdjeciaTracaceZnacznik(wszystkie, numery, pole).map((w) => ({ nazwa: w.nazwa_pliku, numer: w.numer }));

	test("najlepsze: sam numer zdjęcia bez znacznika zdejmuje znacznik ze wszystkich najlepszych", () => {
		expect(tracace([3], "najlepsze")).toEqual([
			{ nazwa: "B.jpg", numer: 2 },
			{ nazwa: "D.jpg", numer: 4 },
			{ nazwa: "E.jpg", numer: 5 },
		]);
	});

	test("najlepsze: część numerów — traci tylko najlepsze spoza wybranych", () => {
		expect(tracace([2, 4], "najlepsze")).toEqual([{ nazwa: "E.jpg", numer: 5 }]);
	});

	test("najlepsze: wpisane wszystkie najlepsze (i dodatkowe zdjęcie) — nikt nie traci", () => {
		expect(tracace([2, 3, 4, 5], "najlepsze")).toEqual([]);
	});

	test("najlepsze: brak (pusta lista) — tracą wszystkie najlepsze", () => {
		expect(tracace([], "najlepsze")).toEqual([
			{ nazwa: "B.jpg", numer: 2 },
			{ nazwa: "D.jpg", numer: 4 },
			{ nazwa: "E.jpg", numer: 5 },
		]);
	});

	test("najlepsze: lista bez najlepszych — nie ma czego zdejmować", () => {
		const bezNajlepszych = [
			{ id: 1, nazwa_pliku: "A.jpg", wyroznione: 1, najlepsze: 0 },
			{ id: 2, nazwa_pliku: "B.jpg", wyroznione: 1, najlepsze: 0 },
		];
		expect(zdjeciaTracaceZnacznik(bezNajlepszych, [], "najlepsze")).toEqual([]);
	});

	test("najlepsze: wiersz bez pola „najlepsze” nie traci niczego (jak 0)", () => {
		expect(zdjeciaTracaceZnacznik([{ id: 1, nazwa_pliku: "A.jpg", wyroznione: 1 }], [], "najlepsze")).toEqual([]);
	});

	test("wyroznione: to samo co zdjeciaTracaceWyroznienie(), niezależnie od „najlepsze”", () => {
		expect(tracace([3], "wyroznione")).toEqual([
			{ nazwa: "A.jpg", numer: 1 },
			{ nazwa: "D.jpg", numer: 4 },
		]);
		expect(zdjeciaTracaceWyroznienie(wszystkie, [3]).map((w) => w.nazwa_pliku)).toEqual(["A.jpg", "D.jpg"]);
	});

	test("oddaje pełne wiersze z numerem na liście (pozycja + 1)", () => {
		expect(zdjeciaTracaceZnacznik(wszystkie, [1, 2, 3, 4], "najlepsze")).toEqual([
			{ id: 5, nazwa_pliku: "E.jpg", wyroznione: 0, najlepsze: 1, numer: 5 },
		]);
	});
});

// Skrypt nie importuje plików z src/lib/, więc ma własne kopie liczb, które podaje w pytaniach --wyroznij.
// Sam limit (które zdjęcia się do niego liczą) porównuje ze stroną tests/jednostkowe/stronaGlowna.test.ts.
describe("liczby i ostrzeżenie o limicie w --wyroznij", () => {
	test("LIMIT_WYROZNIONYCH i PORCJA_GALERII są takie same jak na stronie", () => {
		expect(LIMIT_WYROZNIONYCH, "LIMIT_WYROZNIONYCH: scripts/sync-images-funkcje.mjs i src/lib/stronaGlowna.ts").toBe(LIMIT_WYROZNIONYCH_STRONY);
		expect(PORCJA_GALERII, "PORCJA_GALERII: scripts/sync-images-funkcje.mjs i src/lib/kolejnoscGalerii.ts").toBe(PORCJA_GALERII_STRONY);
	});

	test("pusta lista: bez ostrzeżenia", () => {
		expect(ostrzezenieOLimicieWyroznionych([])).toEqual([]);
	});
});

describe("liczbaLubNull() i tekstLubNull()", () => {
	test("bierze pierwszą liczbę z listy", () => {
		expect(liczbaLubNull(100)).toBe(100);
		expect(liczbaLubNull([100, 0])).toBe(100);
		expect(liczbaLubNull(new Uint16Array([200, 0]))).toBe(200);
	});

	test.each([0, -1, NaN, Infinity, "100", null, undefined, {}])("odrzuca zero, ujemne, NaN, tekst i obiekty: %j", (wartosc) => {
		expect(liczbaLubNull(wartosc)).toBeNull();
	});

	test("przycina tekst, pusty daje null", () => {
		expect(tekstLubNull("  NIKON D7500 ")).toBe("NIKON D7500");
		for (const wartosc of ["", "   ", 5, null]) expect(tekstLubNull(wartosc)).toBeNull();
	});

	// exifr oddaje pole EXIF razem z tekstem za znakiem NUL — ten tekst nie może trafić do galeria.json.
	test("tekst do pierwszego znaku NUL", () => {
		expect(tekstLubNull("NIKON\u0000SEKRET")).toBe("NIKON");
		expect(tekstLubNull("\u0000SEKRET")).toBeNull();
		expect(tekstLubNull("  NIKON \u0000x")).toBe("NIKON");
	});

	// Znaki sterujące (Unicode Cc) zamieniają się na spację: tabulator \t, koniec wiersza \r\n, dzwonek \u0007.
	// Znaki niewidoczne (Cf) znikają: spacja zerowej szerokości \u200B, BOM \uFEFF.
	// W teście tylko jako zapis \uXXXX (pułapka 9) — dosłowne znaki są niewidoczne i edytor mógłby je po cichu zgubić.
	test("znak sterujący (Cc) zamieniany na spację, żeby słowa się nie sklejały", () => {
		expect(tekstLubNull("Canon\tEOS R6")).toBe("Canon EOS R6");
		expect(tekstLubNull("Canon\u0007EOS")).toBe("Canon EOS");
	});

	test("dwie spacje obok siebie zostają (HTML pokazuje je jako jedną)", () => {
		expect(tekstLubNull("Canon\r\nEOS")).toBe("Canon  EOS");
		expect(tekstLubNull("Canon\u0007 EOS\u200B R6\uFEFF")).toBe("Canon  EOS R6");
	});

	test("znak niewidoczny (Cf) usuwany, bez spacji", () => {
		expect(tekstLubNull("EOS\u200BR6")).toBe("EOSR6");
		expect(tekstLubNull("EOS\uFEFFR6")).toBe("EOSR6");
	});

	test("tekst z samych znaków niewidocznych i spacji daje null", () => {
		expect(tekstLubNull("\u200B\uFEFF ")).toBeNull();
		expect(tekstLubNull("\u0007\u200B")).toBeNull();
		expect(tekstLubNull("\t\u200B\uFEFF ")).toBeNull();
	});

	test("polskie litery i zwykłe spacje zostają", () => {
		expect(tekstLubNull("Łódź 50mm")).toBe("Łódź 50mm");
		expect(tekstLubNull("  Zażółć gęślą jaźń  ")).toBe("Zażółć gęślą jaźń");
	});

	// Kolejność: najpierw obcięcie na NUL, potem usunięcie znaków — inaczej tekst za NUL mógłby dokleić się do reszty.
	test("tekst za NUL nie dokleja się po usunięciu niewidocznych znaków", () => {
		expect(tekstLubNull("NIKON\u0000SEKRET\u200B")).toBe("NIKON");
		expect(tekstLubNull("\u200BNIKON\u0000SEKRET")).toBe("NIKON");
		expect(tekstLubNull("\u200B\u0000SEKRET")).toBeNull();
		// NUL to też znak sterujący: zamieniony na spację przed obcięciem dokleiłby SEKRET do wyniku.
		expect(tekstLubNull("NIKON\u0000SEKRET\tX")).toBe("NIKON");
	});
});

describe("ostrzezenieOdczytuExif()", () => {
	// exifr przy polu typu 129 nie rzuca, tylko oddaje { errors } i gubi pola (E1).
	test("lista błędów z tekstem: dokładny komunikat", () => {
		expect(ostrzezenieOdczytuExif({ errors: ["Unknown type 129"] }, "images/DSC_1.jpg")).toBe(
			"⚠️  Nie udało się odczytać części danych z aparatu (EXIF) z images/DSC_1.jpg: Unknown type 129 — przy tym zdjęciu galeria może pokazać " +
				"mniej danych z aparatu albo żadnych. Skrypt działa dalej; jeśli te dane są potrzebne, wklej ten komunikat do czatu z Claude."
		);
	});

	test("element listy bywa tekstem albo Error (exifr 7.1.3): łączone średnikiem", () => {
		const ostrzezenie = ostrzezenieOdczytuExif({ errors: ["a", new Error("b")] }, "images/DSC_1.jpg");
		expect(ostrzezenie).toContain("images/DSC_1.jpg: a; b — ");
	});

	test.each([
		["undefined", undefined],
		["null", null],
		["pusty wynik", {}],
		["pusta lista błędów", { errors: [] }],
		["pola z aparatu bez błędów", { Make: "Canon" }],
		["errors, które nie jest listą", { errors: "Unknown type 129" }],
	])("brak błędów: %s — null", (_, wynik) => {
		expect(ostrzezenieOdczytuExif(wynik, "images/DSC_1.jpg")).toBeNull();
	});
});

describe("wymiaryZMetadanych()", () => {
	// Orientacje EXIF 5–8 to zdjęcie obrócone o 90° (przeglądarka pokazuje je z zamienioną szerokością i wysokością),
	// 1–4 to odbicia i obrót o 180° — wymiary zostają. Oczekiwane wymiary wpisane z ręki, nie liczone funkcją.
	test.each([
		[1, 3000, 2000],
		[2, 3000, 2000],
		[3, 3000, 2000],
		[4, 3000, 2000],
		[5, 2000, 3000],
		[6, 2000, 3000],
		[7, 2000, 3000],
		[8, 2000, 3000],
	])("orientacja %i: szerokość %i, wysokość %i", (orientation, szerokosc, wysokosc) => {
		expect(wymiaryZMetadanych({ width: 3000, height: 2000, orientation })).toEqual({ szerokosc, wysokosc });
	});

	test("granica jest przy 5: 4 nie zamienia, 5 zamienia", () => {
		expect(wymiaryZMetadanych({ width: 30, height: 20, orientation: 4 })).toEqual({ szerokosc: 30, wysokosc: 20 });
		expect(wymiaryZMetadanych({ width: 30, height: 20, orientation: 5 })).toEqual({ szerokosc: 20, wysokosc: 30 });
	});

	test("brak orientacji: bez zamiany", () => {
		expect(wymiaryZMetadanych({ width: 3000, height: 2000 })).toEqual({ szerokosc: 3000, wysokosc: 2000 });
		expect(wymiaryZMetadanych({ width: 2000, height: 3000, orientation: undefined })).toEqual({ szerokosc: 2000, wysokosc: 3000 });
	});

	test("zdjęcie w pionie bez obrotu zostaje w pionie, a to samo z obrotem 6 staje się poziome", () => {
		expect(wymiaryZMetadanych({ width: 2000, height: 3000 })).toEqual({ szerokosc: 2000, wysokosc: 3000 });
		expect(wymiaryZMetadanych({ width: 2000, height: 3000, orientation: 6 })).toEqual({ szerokosc: 3000, wysokosc: 2000 });
	});

	test.each([
		["brak szerokości", { height: 2000 }],
		["brak wysokości", { width: 3000 }],
		["szerokość 0", { width: 0, height: 2000 }],
		["wysokość 0", { width: 3000, height: 0 }],
		["puste metadane", {}],
		["brak szerokości mimo obrotu", { height: 2000, orientation: 6 }],
	])("%s: błąd odczytu wymiarów", (_, meta) => {
		expect(() => wymiaryZMetadanych(meta)).toThrow("nie udało się odczytać wymiarów pliku");
	});
});

describe("exifDoBazy()", () => {
	// Ustalony czas, żeby test nie zależał od dzisiejszej daty. Daty w środku roku (15 czerwca, południe UTC):
	// strefa czasowa komputera nie przesuwa ich na inny rok.
	const TERAZ = new Date(Date.UTC(2026, 5, 15, 12));
	const wRoku = (rok: number) => new Date(Date.UTC(rok, 5, 15, 12));
	const dataZRoku = (rok: number) => ({ CreateDate: wRoku(rok) });

	const PELNY = {
		ISO: 200,
		FNumber: 5.6,
		FocalLength: 50,
		ExposureTime: 0.004,
		CreateDate: new Date("2026-10-26T12:00:00.000Z"),
		Make: "NIKON CORPORATION",
		Model: "NIKON D7500",
		LensModel: "50.0 mm f/1.4",
	};

	test("pola exifr trafiają do swoich kolumn bazy", () => {
		expect(exifDoBazy(PELNY, TERAZ)).toEqual({
			iso: 200,
			przyslona: 5.6,
			ogniskowa: 50,
			czas_naswietlania: 0.004,
			data_wykonania: "2026-10-26T12:00:00.000Z",
			make: "NIKON CORPORATION",
			model: "NIKON D7500",
			lens_model: "50.0 mm f/1.4",
		});
	});

	test("brak EXIF-u: wszystkie pola null", () => {
		expect(exifDoBazy({}, TERAZ)).toEqual({
			iso: null,
			przyslona: null,
			ogniskowa: null,
			czas_naswietlania: null,
			data_wykonania: null,
			make: null,
			model: null,
			lens_model: null,
		});
	});

	test("pola liczbowe: liczbaLubNull (pierwsza z listy, zero i tekst dają null)", () => {
		const wynik = exifDoBazy({ ISO: [100, 0], FNumber: 0, FocalLength: "50", ExposureTime: -1 }, TERAZ);
		expect(wynik).toMatchObject({ iso: 100, przyslona: null, ogniskowa: null, czas_naswietlania: null });
	});

	test("pola tekstowe: tekstLubNull (przycina, pusty i nie-tekst dają null)", () => {
		expect(exifDoBazy({ Make: "  NIKON  ", Model: "", LensModel: "   " }, TERAZ)).toMatchObject({
			make: "NIKON",
			model: null,
			lens_model: null,
		});
		expect(exifDoBazy({ Make: 5, Model: null, LensModel: undefined }, TERAZ)).toMatchObject({ make: null, model: null, lens_model: null });
	});

	test("pola tekstowe: tekst za znakiem NUL nie trafia do bazy", () => {
		expect(exifDoBazy({ Make: "NIKON\u0000SEKRET" }).make).toBe("NIKON");
	});

	test("pola tekstowe: znaki niewidoczne nie trafiają do bazy", () => {
		expect(exifDoBazy({ Model: "EOS\u200BR6" }).model).toBe("EOSR6");
		expect(exifDoBazy({ Make: "\uFEFFCanon", LensModel: "RF50mm\u0007" })).toMatchObject({ make: "Canon", lens_model: "RF50mm" });
	});

	// Zakres: od 1990 do roku z `teraz` + 1 włącznie (zegar aparatu może iść odrobinę do przodu).
	test.each([
		["1989 (przed zakresem)", 1989, null],
		["1990 (początek zakresu)", 1990, "1990-06-15T12:00:00.000Z"],
		["2026 (rok z teraz)", 2026, "2026-06-15T12:00:00.000Z"],
		["2027 (rok z teraz + 1)", 2027, "2027-06-15T12:00:00.000Z"],
		["2028 (rok z teraz + 2)", 2028, null],
	])("data z roku %s", (_, rok, oczekiwana) => {
		expect(exifDoBazy(dataZRoku(rok), TERAZ).data_wykonania).toBe(oczekiwana);
	});

	test("górna granica idzie za parametrem teraz, a nie za dzisiejszą datą", () => {
		const za4Lata = new Date(Date.UTC(2030, 5, 15, 12));
		expect(exifDoBazy(dataZRoku(2031), za4Lata).data_wykonania).toBe("2031-06-15T12:00:00.000Z");
		expect(exifDoBazy(dataZRoku(2032), za4Lata).data_wykonania).toBeNull();
		expect(exifDoBazy(dataZRoku(2027), TERAZ).data_wykonania).toBe("2027-06-15T12:00:00.000Z");
		expect(exifDoBazy(dataZRoku(2031), TERAZ).data_wykonania).toBeNull();
	});

	test("zegar aparatu nieustawiony („0000:00:00”): exifr zwraca rok 1899, więc data to null", () => {
		// Dokładnie taką datę daje exifr dla „0000:00:00 00:00:00” (sprawdzone na prawdziwym pliku).
		expect(exifDoBazy({ CreateDate: new Date("1899-11-29T22:36:00.000Z") }, TERAZ).data_wykonania).toBeNull();
	});

	test("brak daty albo data niepoprawna: null, a reszta pól zostaje", () => {
		for (const exif of [{}, { CreateDate: null }, { CreateDate: undefined }, { CreateDate: "nie data" }, { CreateDate: new Date("nie data") }]) {
			expect(exifDoBazy({ ...exif, ISO: 400 }, TERAZ)).toMatchObject({ data_wykonania: null, iso: 400 });
		}
	});

	test("data jako tekst ISO też przechodzi i wraca jako tekst ISO", () => {
		expect(exifDoBazy({ CreateDate: "2026-10-26T12:00:00.000Z" }, TERAZ).data_wykonania).toBe("2026-10-26T12:00:00.000Z");
	});

	test("bez drugiego argumentu liczy od dzisiejszej daty", () => {
		const rok = new Date().getFullYear();
		expect(exifDoBazy(dataZRoku(rok)).data_wykonania).toBe(wRoku(rok).toISOString());
		expect(exifDoBazy(dataZRoku(rok + 2)).data_wykonania).toBeNull();
	});
});

describe("polaczExifPary()", () => {
	const PRZED = { iso: 100, przyslona: 2.8, make: "NIKON", model: "D7500", data_wykonania: null };
	const PO = { iso: 800, przyslona: 8, make: "PHOTOSHOP", model: "Eksport", data_wykonania: "2026-10-26T12:00:00.000Z", lens_model: "50 mm" };

	test("„przed” wygrywa z „po”, a pola, których „przed” nie ma, dochodzą z „po”", () => {
		expect(polaczExifPary(PRZED, PO)).toEqual({
			iso: 100,
			przyslona: 2.8,
			make: "NIKON",
			model: "D7500",
			data_wykonania: "2026-10-26T12:00:00.000Z", // null w „przed” uzupełnione z „po”
			lens_model: "50 mm",
		});
	});

	test("puste pola „przed” (null i brak) uzupełnia „po”", () => {
		expect(polaczExifPary({ iso: null, make: undefined, model: "D7500" }, { iso: 200, make: "CANON", model: "R6" })).toEqual({
			iso: 200,
			make: "CANON",
			model: "D7500",
		});
	});

	test("wartość 0 i pusty tekst w „przed” nie są puste — „po” ich nie nadpisuje (tak działa ??=)", () => {
		expect(polaczExifPary({ iso: 0, make: "" }, { iso: 200, make: "CANON" })).toEqual({ iso: 0, make: "" });
	});

	test("pole puste w obu plikach zostaje null", () => {
		expect(polaczExifPary({ iso: null }, { iso: null })).toEqual({ iso: null });
	});

	test("tylko „przed” (bez „po”): wynik to pola „przed”", () => {
		expect(polaczExifPary(PRZED, null)).toEqual(PRZED);
		expect(polaczExifPary(PRZED, undefined)).toEqual(PRZED);
	});

	test("tylko „po” (bez „przed”): wynik to pola „po”", () => {
		expect(polaczExifPary(null, PO)).toEqual(PO);
		expect(polaczExifPary(undefined, PO)).toEqual(PO);
	});

	test("żadnego pliku: pusty wynik", () => {
		expect(polaczExifPary(null, null)).toEqual({});
	});

	test("nie zmienia podanych obiektów", () => {
		const przed = { ...PRZED };
		const po = { ...PO };
		polaczExifPary(przed, po);
		expect(przed).toEqual(PRZED);
		expect(po).toEqual(PO);
	});
});

describe("parsujKategorie() i bezBom()", () => {
	test("lista kategorii z polskimi literami", () => {
		expect(parsujKategorie('["Zegarki","Złoto"]')).toEqual(["Zegarki", "Złoto"]);
	});

	test("zły format daje pustą listę", () => {
		expect(parsujKategorie('"Zegarki"')).toEqual([]);
		expect(parsujKategorie("zepsute")).toEqual([]);
		expect(parsujKategorie(null)).toEqual([]);
	});

	test("usuwa BOM z początku", () => {
		expect(bezBom("\uFEFF[]")).toBe("[]");
		expect(bezBom("[]")).toBe("[]");
	});
});

// Teksty poniżej są wpisane dosłownie (znak ⚠️ to dwa znaki: U+26A0 i U+FE0F) — test porównuje je co do znaku.
describe("uwagiPrzedUsunieciem()", () => {
	const wyroznione = '   ⚠️  To zdjęcie jest w "Wybranych pracach" na stronie głównej — zniknie stamtąd.';
	const suwak = "   ⚠️  To zdjęcie jest parą do suwaka na stronie głównej — w jego miejscu pojawi się zdjęcie zastępcze.";
	const najlepsze = "   ⚠️  To zdjęcie jest wśród najlepszych (góra strony Galeria) — zniknie stamtąd.";
	const rada = "   Po usunięciu wybierz inne: npm run sync-images -- --wyroznij (przed wysłaniem PR-a, żeby poszło razem).";

	test("bez oznaczeń: brak uwag", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 0, para_suwaka: 0 })).toEqual([]);
		expect(uwagiPrzedUsunieciem({ wyroznione: 0, para_suwaka: 0, najlepsze: 0 })).toEqual([]);
	});

	test("samo najlepsze: ostrzeżenie i rada (rada także wtedy, gdy to jedyna uwaga)", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 0, para_suwaka: 0, najlepsze: 1 })).toEqual([najlepsze, rada]);
	});

	test("wyróżnione, para do suwaka i najlepsze: trzy ostrzeżenia w tej kolejności i jedna rada na końcu", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 1, para_suwaka: 1, najlepsze: 1 })).toEqual([wyroznione, suwak, najlepsze, rada]);
	});

	test("wyróżnione i najlepsze: ostrzeżenie o najlepszych stoi za ostrzeżeniem o wyróżnieniu", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 1, para_suwaka: 0, najlepsze: 1 })).toEqual([wyroznione, najlepsze, rada]);
	});

	test("samo wyróżnienie: ostrzeżenie i rada", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 1, para_suwaka: 0 })).toEqual([wyroznione, rada]);
	});

	test("sama para do suwaka: ostrzeżenie i rada", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 0, para_suwaka: 1 })).toEqual([suwak, rada]);
	});

	test("wyróżnione i para do suwaka: dwa ostrzeżenia i jedna rada na końcu", () => {
		expect(uwagiPrzedUsunieciem({ wyroznione: 1, para_suwaka: 1 })).toEqual([wyroznione, suwak, rada]);
	});
});

describe("ostrzezenieOScaleniu()", () => {
	const wspolne = [
		"⚠️  Zdjęcia w R2 już się zmieniły, a strona na main dalej korzysta ze starego galeria.json.",
		"   Wyślij ten plik jako PR od razu i scal go, zanim scalisz cokolwiek innego (także PR-y Dependabota).",
	];

	test("--usun: ostrzega, że build i CI padną", () => {
		expect(ostrzezenieOScaleniu("--usun", true)).toEqual([
			...wspolne,
			"   Do tego czasu build strony i CI innych PR-ów padną — usuniętego zdjęcia nie ma już w R2.",
		]);
	});

	test("--podmien: ostrzega o starych wymiarach i danych z aparatu", () => {
		expect(ostrzezenieOScaleniu("--podmien", true)).toEqual([
			...wspolne,
			"   Do tego czasu nowe wdrożenie może pokazać podmienione zdjęcie ze starymi wymiarami i danymi z aparatu.",
		]);
	});

	test.each(["--usun", "--podmien"])("%s bez zmiany galeria.json: brak ostrzeżenia", (opcja) => {
		expect(ostrzezenieOScaleniu(opcja, false)).toEqual([]);
	});

	test.each([null, "--uzupelnij", "--wyroznij"])("tryb %j nie ostrzega, nawet gdy galeria.json się zmienił", (opcja) => {
		expect(ostrzezenieOScaleniu(opcja, true)).toEqual([]);
	});
});

describe("radaPoPrzerwanejPodmianie()", () => {
	const plik = "październik_26_EDYCJA_DSC7102.jpg";

	test("błąd R2, internetu albo zapisu: wystarczy uruchomić jeszcze raz", () => {
		expect(radaPoPrzerwanejPodmianie(plik, true)).toBe(
			"   Podmiana nie skończyła się — baza i galeria.json są bez zmian. Uruchom to samo polecenie jeszcze raz: npm run sync-images -- --podmien październik_26_EDYCJA_DSC7102.jpg",
		);
	});

	test("błąd pliku: ponowne uruchomienie da ten sam błąd, najpierw trzeba usunąć przyczynę", () => {
		expect(radaPoPrzerwanejPodmianie(plik, false)).toBe(
			"   Podmiana nie skończyła się — baza i galeria.json są bez zmian. Samo ponowne uruchomienie da ten sam błąd:\n" +
				"   najpierw zrób to, co radzi komunikat wyżej, potem uruchom: npm run sync-images -- --podmien październik_26_EDYCJA_DSC7102.jpg",
		);
	});
});

// Testy nie mogą uruchomić scripts/sync-images.mjs (zakaz w AGENTS.md), więc czytamy go jako tekst.
// Błąd przenosin (np. brak nazwy w imporcie) wyszedłby inaczej dopiero u Wiktora przy dodawaniu zdjęć.
describe("Skrypt korzysta z modułu poprawnie", () => {
	const skrypt = readFileSync(new URL("../../scripts/sync-images.mjs", import.meta.url), "utf8");
	const tekstModulu = readFileSync(new URL("../../scripts/sync-images-funkcje.mjs", import.meta.url), "utf8");
	const eksportowane = Object.keys(modul);

	const dopasowanie = skrypt.match(/import\s*\{([^}]*)\}\s*from\s*'\.\/sync-images-funkcje\.mjs'/);
	const zaimportowane = (dopasowanie?.[1] ?? "")
		.split(",")
		.map((n) => n.trim())
		.filter(Boolean);

	// Kod skryptu bez komentarzy. Proste wyrażenie utnie też np. "https://…" w tekście do końca linii —
	// na takich liniach nie ma nazw z modułu, więc wynik testu to nie zmienia.
	const kodBezKomentarzy = skrypt.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
	const kodBezImportu = kodBezKomentarzy.replace(/import\s*\{[^}]*\}\s*from\s*'\.\/sync-images-funkcje\.mjs';?/, "");

	test("importuje tylko nazwy eksportowane przez moduł", () => {
		expect(zaimportowane.length).toBeGreaterThan(0);
		for (const nazwa of zaimportowane) expect(eksportowane, `nazwa z importu: ${nazwa}`).toContain(nazwa);
	});

	test("importuje każdą funkcję modułu, której używa", () => {
		const uzywane = eksportowane.filter((nazwa) => new RegExp(`\\b${nazwa}\\b`).test(kodBezImportu));
		for (const nazwa of uzywane) expect(zaimportowane, `używana w skrypcie: ${nazwa}`).toContain(nazwa);
	});

	test("nie definiuje drugi raz funkcji z modułu", () => {
		for (const nazwa of eksportowane) {
			expect(kodBezKomentarzy, `definicja: ${nazwa}`).not.toMatch(new RegExp(`function\\s+${nazwa}\\s*\\(|const\\s+${nazwa}\\s*=`));
		}
	});

	test("moduł nie ma readline ani process.exit", () => {
		expect(tekstModulu).not.toContain("readline");
		expect(tekstModulu).not.toContain("process.exit");
	});

	// Do R2 pod zdjecia/ może iść tylko bufor z plikiDoWgrania() — czysty i sprawdzony z oryginałem.
	// Ciało funkcji skryptu: od nagłówka do pierwszej klamry zamykającej na początku linii.
	const cialo = (nazwa: string) =>
		kodBezKomentarzy.match(new RegExp(`async function ${nazwa}\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";

	test("przygotujDoWgrania() składa pliki przez plikiDoWgrania()", () => {
		expect(cialo("przygotujDoWgrania")).toMatch(/\bplikiDoWgrania\s*\(/);
	});

	test("skrypt nie woła sam wyczyscExifDoR2()", () => {
		expect(kodBezKomentarzy).not.toMatch(/\bwyczyscExifDoR2\s*\(/);
	});

	test("wyslijBuforDoR2() jest wołane tylko w wgrajDoR2()", () => {
		const wystapienia = kodBezKomentarzy.match(/\bwyslijBuforDoR2\s*\(/g) ?? [];
		const definicje = kodBezKomentarzy.match(/function\s+wyslijBuforDoR2\s*\(/g) ?? [];
		expect(definicje).toHaveLength(1);
		expect(wystapienia.length - definicje.length).toBe(1);
		expect(cialo("wgrajDoR2")).toMatch(/\bwyslijBuforDoR2\s*\(/);
	});

	// Decyzje (czy dodać zdjęcie bez „przed”, co podpowiedzieć przy błędzie R2) są w module i mają testy
	// wyżej — skrypt ma z nich korzystać, a nie rozstrzygać na własną rękę.
	test("pytanie o brak „przed” rozstrzyga czyDodacBezPrzed()", () => {
		expect(cialo("dodajNoweZdjecia")).toMatch(/\bczyDodacBezPrzed\s*\(/);
	});

	test("błędy R2 dostają dopisek z podpowiedzDoBleduR2(), bez kluczy R2 wpisanych na sztywno", () => {
		for (const nazwa of ["wyslijBuforDoR2", "usunZR2"]) {
			expect(cialo(nazwa), `${nazwa}: podpowiedzDoBleduR2`).toMatch(/\bpodpowiedzDoBleduR2\s*\(/);
			expect(cialo(nazwa), `${nazwa}: tekst na sztywno`).not.toContain("sprawdź klucze R2_* w .env");
		}
		expect(kodBezKomentarzy).not.toContain("sprawdź klucze R2_*");
	});

	test("zwykłe dodawanie wypisuje pominięte pliki i JPG bez oznaczenia, a nie tylko PNG", () => {
		const dodawanie = cialo("dodajNoweZdjecia");
		expect(dodawanie).toMatch(/\bbezOznaczenia\b/);
		expect(dodawanie).toMatch(/\bostrzezOPominietych\s*\(\s*pominiete\s*,\s*bezOznaczenia\s*\)/);
		expect(kodBezKomentarzy).not.toContain("Pominięte PNG");
		expect(kodBezKomentarzy).not.toContain("Pomijam pliki PNG");
	});

	// Rada po przerwanej --podmien zależy od rodzaju błędu (R2, internet, zapis albo zły plik) —
	// rozstrzyga o niej radaPoPrzerwanejPodmianie() w module, a skrypt nie ma własnej wersji tekstu.
	test("rada po przerwanej --podmien pochodzi z radaPoPrzerwanejPodmianie(), z rodzajem błędu", () => {
		expect(kodBezKomentarzy).toMatch(
			/\bradaPoPrzerwanejPodmianie\s*\(\s*opcjeUruchomienia\.plik\s*,\s*err\s+instanceof\s+BladGlobalny\s*\)/,
		);
		expect(kodBezKomentarzy).not.toContain("Podmiana nie skończyła się");
	});

	test("--usun bierze klucze z kluczeDoUsuniecia() i mówi o wyróżnieniu przez uwagiPrzedUsunieciem()", () => {
		const usuwanie = cialo("usunZdjecie");
		expect(usuwanie).toMatch(/\bkluczeDoUsuniecia\s*\(/);
		expect(usuwanie).toMatch(/\buwagiPrzedUsunieciem\s*\(/);
		expect(usuwanie).not.toMatch(/\bkluczZnak\s*\(/);
	});

	// --wyroznij ma dwie listy zdejmujące znacznik z pozostałych: wyróżnione i najlepsze. Decyzję, kto go traci, podejmuje
	// moduł (testy wyżej) — skrypt ma dla każdej listy zawołać funkcję z właściwym znacznikiem, a nie jedną dla obu.
	test("--wyroznij: wyróżnione przez zdjeciaTracaceWyroznienie(), najlepsze przez zdjeciaTracaceZnacznik(…, 'najlepsze')", () => {
		const wyroznij = cialo("zarzadzajWyroznieniami");
		expect(wyroznij).toMatch(/\bzdjeciaTracaceWyroznienie\s*\(/);
		expect(wyroznij).toMatch(/\bzdjeciaTracaceZnacznik\s*\([^)]*,\s*'najlepsze'\s*\)/);
		expect(wyroznij).not.toMatch(/\bzdjeciaTracaceZnacznik\s*\([^)]*'wyroznione'/);
		expect(wyroznij).toMatch(/\bnajlepsze\b[^;\n]*FROM zdjecia/);
	});

	test("na końcu pracy skrypt ostrzega przez ostrzezenieOScaleniu() z informacją, czy galeria.json się zmienił", () => {
		expect(cialo("main")).toMatch(/\bostrzezenieOScaleniu\s*\([^)]*\bzmienionoJson\b[^)]*\)/);
	});

	// Wymiary, pola EXIF-u, łączenie pary i zapis po --podmien są w module i mają testy (wyżej i w tests/integracyjne).
	// Skrypt ma tylko odczytać plik i oddać wynik funkcji modułu — bez własnej wersji tej logiki.
	test("pobierzWymiary() czyta metadane sharp i oddaje je do wymiaryZMetadanych()", () => {
		const funkcja = cialo("pobierzWymiary");
		expect(funkcja).toMatch(/\bsharp\s*\(\s*sciezka\s*\)\s*\.metadata\s*\(\s*\)/);
		expect(funkcja).toMatch(/\bwymiaryZMetadanych\s*\(\s*meta\s*\)/);
		expect(funkcja).not.toMatch(/\.orientation\b/);
	});

	test("pobierzExif() oddaje odczyt exifr do exifDoBazy(), bez własnego zakresu dat i pól bazy", () => {
		const funkcja = cialo("pobierzExif");
		expect(funkcja).toMatch(/\bexifr\s*\.parse\s*\(/);
		expect(funkcja).toMatch(/\bexifDoBazy\s*\(\s*exif\s*\)/);
		expect(funkcja).not.toMatch(/\bliczbaLubNull\b|\btekstLubNull\b|\bgetFullYear\b/);
	});

	// exifr przy polu w nietypowym zapisie nie rzuca, tylko oddaje { errors } — ostrzeżenie składa moduł (ostrzezenieOdczytuExif), a pola
	// do odczytu bierze z POLA_EXIF_DO_BAZY; skrypt nie ma własnej listy pól ani własnego tekstu ostrzeżenia.
	test("pobierzExif() ostrzega przez ostrzezenieOdczytuExif() i prosi exifr o POLA_EXIF_DO_BAZY", () => {
		const funkcja = cialo("pobierzExif");
		expect(funkcja).toMatch(/\bostrzezenieOdczytuExif\s*\(\s*wynik\s*,\s*sciezka\s*\)/);
		expect(funkcja).toMatch(/\bconsole\.warn\s*\(\s*ostrzezenie\s*\)/);
		expect(funkcja).toMatch(/\{\s*pick:\s*POLA_EXIF_DO_BAZY\s*\}/);
		expect(funkcja).not.toMatch(/'FNumber'|"FNumber"/);
		expect(funkcja).toMatch(/\bexif\s*=\s*wynik\s*\?\?\s*\{\}/);
		expect(kodBezKomentarzy).not.toContain("Nie udało się odczytać części danych z aparatu");
	});

	// D2: zdjęcie za małe na znak wodny zatrzymuje czytelny komunikat z modułu, zanim sharp rzuci angielski błąd w composite().
	test("nalozZnak() sprawdza rozmiar przez sprawdzRozmiarDoZnaku(width, height) przed logo i szerokością logo, najmniejsze logo bierze z modułu", () => {
		const funkcja = cialo("nalozZnak");
		const sprawdzenie = funkcja.search(/\bsprawdzRozmiarDoZnaku\s*\(\s*width\s*,\s*height\s*\)/);
		expect(sprawdzenie, "brak wywołania sprawdzRozmiarDoZnaku(width, height) w nalozZnak()").toBeGreaterThan(-1);
		expect(funkcja.indexOf("const [width, height]")).toBeGreaterThan(-1);
		expect(funkcja.indexOf("const [width, height]")).toBeLessThan(sprawdzenie);
		expect(sprawdzenie).toBeLessThan(funkcja.indexOf("LOGO_PATH"));
		expect(sprawdzenie).toBeLessThan(funkcja.indexOf("szerokoscLogo"));
		expect(funkcja).toMatch(/\bMath\.max\s*\(\s*NAJMNIEJSZE_LOGO\s*,/);
		expect(funkcja).not.toContain("Math.max(48");
		expect(kodBezKomentarzy).not.toMatch(/\bconst\s+ZNAK_SZEROKOSC\b/); // stała jest w module, test wyżej pilnuje też duplikatu definicji
	});

	// D8: `wersja` i nazwa pliku z dysku trafiają do plikiDoWgrania() i do komunikatu błędu — „po” dla pliku „po”, „przed” dla „przed”.
	test("przygotujDoWgrania() przekazuje wersję i nazwę pliku z dysku do plikiDoWgrania()", () => {
		expect(kodBezKomentarzy).toMatch(/async function przygotujDoWgrania\(\s*sciezkaLokalna\s*,\s*kluczR2\s*,\s*wersja\s*\)/);
		expect(cialo("przygotujDoWgrania")).toMatch(/\{\s*nalozZnak\s*,\s*dekoduj\s*,\s*wersja\s*,\s*nazwa:\s*basename\s*\(\s*sciezkaLokalna\s*\)\s*\}/);
	});

	test.each(["dodajNoweZdjecia", "podmienPlik"])("%s(): „po” idzie jako 'po', a „przed” jako 'przed' — nigdy odwrotnie", (nazwa) => {
		const wywolania = [...cialo(nazwa).matchAll(/\bprzygotujDoWgrania\s*\(\s*(\w+)\s*,\s*(\w+)\s*,\s*'(\w+)'\s*\)/g)].map((m) => [m[1], m[3]]);
		expect(wywolania).toEqual([
			["sciezkaPo", "po"],
			["sciezkaPrzed", "przed"],
		]);
		expect(cialo(nazwa), "każde wywołanie przygotujDoWgrania() ma podaną wersję").not.toMatch(/\bprzygotujDoWgrania\s*\(\s*\w+\s*,\s*\w+\s*\)/);
	});

	// D6: nazwy porównuje moduł (NFC/NFD); skrypt nie szuka zdjęcia po nazwie w SQL-u ani przez `===` i nie sprawdza istnienia pliku o nazwie z bazy.
	test("dodajNoweZdjecia() wybiera nowe pliki przez nowePliki(kandydaci, wgrane)", () => {
		const funkcja = cialo("dodajNoweZdjecia");
		expect(funkcja).toMatch(/\bnowePliki\s*\(\s*kandydaci\s*,\s*wgrane\s*\)/);
		expect(funkcja).not.toMatch(/\bwgrane\.has\s*\(/);
	});

	test("--usun szuka zdjęcia przez wierszPoNazwie() (bez względu na wielkość liter), a potwierdzenie porównuje przez takaSamaNazwa() (co do litery)", () => {
		const funkcja = cialo("usunZdjecie");
		expect(funkcja).toMatch(/\bwierszPoNazwie\s*\(/);
		expect(funkcja).toMatch(/\btakaSamaNazwa\s*\(\s*potwierdzenie\s*,\s*wiersz\.nazwa_pliku\s*\)/);
		expect(funkcja).not.toMatch(/potwierdzenie\s*!==\s*wiersz\.nazwa_pliku/);
	});

	test("--podmien szuka zdjęcia przez wierszPoNazwie(), plik „po” w images/ przez plikWFolderze(), a klucz zapasowy bierze z wiersza", () => {
		const funkcja = cialo("podmienPlik");
		expect(funkcja).toMatch(/\bwierszPoNazwie\s*\(/);
		expect(funkcja).toMatch(/\bplikWFolderze\s*\(\s*wiersz\.nazwa_pliku\s*,/);
		expect(funkcja).toMatch(/\bnazwaWersjiPrzed\s*\(\s*wiersz\.nazwa_pliku\s*\)/);
		expect(funkcja).toMatch(/`zdjecia\/\$\{wiersz\.nazwa_pliku\}`/);
		expect(funkcja).not.toMatch(/`zdjecia\/\$\{nazwaPliku\}`/);
		expect(funkcja).not.toMatch(/\bexistsSync\s*\(\s*sciezkaPo\s*\)/);
	});

	test("sprawdzWymiary() szuka pliku przez plikWFolderze(), a ostrzeżenie przy --podmien pomija dla wiersza, który znajdzie podmienPlik (wierszPoNazwie)", () => {
		const funkcja = cialo("sprawdzWymiary");
		expect(funkcja).toMatch(/\bplikWFolderze\s*\(\s*w\.nazwa_pliku\s*,/);
		expect(funkcja).toMatch(/\bpominPlik\s*===\s*null\s*\?\s*null\s*:\s*wierszPoNazwie\s*\(\s*wiersze\s*,\s*pominPlik\s*\)/); // pominPlik bywa null
		expect(funkcja).toMatch(/\bw\.id\s*!==\s*pomijany\?\.id\b/);
		expect(funkcja).not.toMatch(/\btakaSamaNazwa\s*\(/);
		expect(funkcja).not.toMatch(/w\.nazwa_pliku\s*!==\s*pominPlik/);
		expect(funkcja).not.toMatch(/\bexistsSync\s*\(\s*sciezka\s*\)/);
	});

	test("w skrypcie nie zostało wyszukiwanie zdjęcia po nazwie w SQL-u", () => {
		expect(kodBezKomentarzy).not.toContain("WHERE nazwa_pliku = ?");
	});

	test("pobierzExifZPary() czyta „przed”, potem „po” i łączy je przez polaczExifPary(exifPrzed, exifPo)", () => {
		const funkcja = cialo("pobierzExifZPary");
		expect(funkcja).toMatch(/\bexifPrzed\s*=\s*sciezkaPrzed\s*\?\s*await\s+pobierzExif\s*\(\s*sciezkaPrzed\s*\)\s*:\s*null/);
		expect(funkcja).toMatch(/\bexifPo\s*=\s*sciezkaPo\s*\?\s*await\s+pobierzExif\s*\(\s*sciezkaPo\s*\)\s*:\s*null/);
		expect(funkcja.indexOf("exifPrzed =")).toBeLessThan(funkcja.indexOf("exifPo ="));
		expect(funkcja).toMatch(/\bpolaczExifPary\s*\(\s*exifPrzed\s*,\s*exifPo\s*\)/);
		expect(funkcja).not.toContain("??=");
	});

	// Wartości w wywołaniu są te same co przed przeniesieniem; kolejność kluczy w obiekcie nie ma znaczenia, więc każdy
	// klucz sprawdzamy osobno. Klucze zapisane skrótem (kluczPo, kluczPrzed, wymiary, exif) biorą zmienną o tej samej nazwie.
	test("--podmien zapisuje zdjęcie przez zapiszPodmianeWBazie() z tymi samymi wartościami, a skrypt nie ma własnego SQL-a z COALESCE", () => {
		const wywolanie = cialo("podmienPlik").match(/\bzapiszPodmianeWBazie\s*\(\s*db\s*,\s*\{([^}]*)\}\s*\)/)?.[1];
		expect(wywolanie, "brak wywołania zapiszPodmianeWBazie(db, { … }) w podmienPlik()").toBeDefined();
		const klucze = wywolanie!.split(",").map((k) => k.trim()).filter(Boolean); // w wywołaniu nie ma innych przecinków niż między kluczami
		expect(wywolanie).toMatch(/\bnazwaPrzed:\s*maPrzed\s*\?\s*nazwaPrzed\s*:\s*wiersz\.nazwa_pliku_przed\b/);
		expect(wywolanie).toMatch(/\bid:\s*wiersz\.id\b/);
		for (const klucz of ["kluczPo", "kluczPrzed", "wymiary", "exif"]) {
			expect(wywolanie, `klucz ${klucz} ma brać zmienną ${klucz}`).toMatch(new RegExp(`(^|,)\\s*${klucz}\\s*(,|$)`));
			expect(wywolanie, `${klucz} nie ma brać innej wartości`).not.toMatch(new RegExp(`\\b${klucz}\\s*:`));
		}
		expect(klucze, "dokładnie sześć kluczy w wywołaniu").toHaveLength(6);
		expect(kodBezKomentarzy).not.toContain("COALESCE");
		expect(tekstModulu).toContain("COALESCE");
	});

	// Gdyby skrypt przemilczał odmowę R2 (np. 403), --usun napisałby „Usunięto”, a zdjęcie zostałoby w publicznym buckecie.
	test.each(["wyslijBuforDoR2", "usunZR2"])("%s(): odmowa R2 przerywa pracę błędem BladGlobalny", (nazwa) => {
		expect(cialo(nazwa), `scripts/sync-images.mjs, ${nazwa}(): przy !odpowiedz.ok ma być throw new BladGlobalny(…)`).toMatch(
			/if\s*\(\s*!odpowiedz\.ok\s*\)\s*\{\s*throw\s+new\s+BladGlobalny\s*\(/
		);
	});

	test("usunZdjecie(): najpierw R2, potem baza, potem galeria.json, a komunikat „Usunięto” na końcu", () => {
		const funkcja = cialo("usunZdjecie");
		const miejsca: [string, number][] = [
			["await usunZR2(klucz)", funkcja.search(/\bawait\s+usunZR2\s*\(\s*klucz\s*\)/)],
			["DELETE FROM zdjecia WHERE id = ?", funkcja.indexOf("DELETE FROM zdjecia WHERE id = ?")],
			["await eksportujJson(db)", funkcja.search(/\bawait\s+eksportujJson\s*\(\s*db\s*\)/)],
			["✅ Usunięto", funkcja.indexOf("✅ Usunięto")],
		];
		let poprzednie = -1;
		for (const [co, miejsce] of miejsca) {
			expect(
				miejsce,
				`scripts/sync-images.mjs, usunZdjecie(): „${co}” — brak albo zła kolejność (R2 → baza → galeria.json → komunikat)`
			).toBeGreaterThan(poprzednie);
			poprzednie = miejsce;
		}
	});

	// Odmowę z usunZR2() łapie catch w usunZdjecie(), żeby dopisać radę, i musi ją rzucić dalej — inaczej skrypt
	// skasowałby wiersz z bazy i napisał „Usunięto”, choć pliki zostały w R2.
	test("usunZdjecie(): catch wokół usuwania z R2 rzuca błąd dalej", () => {
		expect(cialo("usunZdjecie"), "scripts/sync-images.mjs, usunZdjecie(): catch wokół usunZR2() ma zaczynać się od throw").toMatch(
			/\bawait\s+usunZR2\s*\(\s*klucz\s*\)\s*;\s*\}\s*\}\s*catch\s*\(\s*err\s*\)\s*\{\s*throw\b/
		);
	});

	// Zapis od razu: inaczej zamknięcie terminala przy następnym pytaniu (o najlepsze) gubiłoby wybór do suwaka.
	test("--wyroznij: wybór do suwaka i jego wyłączenie zapisują galeria.json od razu", () => {
		const funkcja = cialo("zarzadzajWyroznieniami");
		const poczatek = funkcja.indexOf("Numer zdjęcia do suwaka");
		const koniec = funkcja.indexOf("numeryNajlepszych");
		expect(poczatek, "scripts/sync-images.mjs: brak pytania „Numer zdjęcia do suwaka”").toBeGreaterThan(-1);
		expect(koniec, "scripts/sync-images.mjs: pytanie o najlepsze (numeryNajlepszych) ma stać za pytaniem o suwak").toBeGreaterThan(poczatek);
		const czesc = funkcja.slice(poczatek, koniec);
		const podzial = czesc.indexOf("else if");
		expect(podzial, "scripts/sync-images.mjs: brak gałęzi „else if” przy pytaniu o suwak").toBeGreaterThan(-1);

		// Pierwsza gałąź to „0” (wyłącz suwak), druga — wybór numeru.
		const galezie = [
			["wyłączenie suwaka (0)", czesc.slice(0, podzial), "para_suwaka = 0"],
			["wybór pary do suwaka", czesc.slice(podzial), "para_suwaka = 1"],
		];
		for (const [co, galaz, zmiana] of galezie) {
			expect(galaz.lastIndexOf(zmiana), `scripts/sync-images.mjs, ${co}: brak „${zmiana}”`).toBeGreaterThan(-1);
			expect(
				galaz.slice(galaz.lastIndexOf(zmiana)),
				`scripts/sync-images.mjs, ${co}: po „${zmiana}” ma być await eksportujJson(db)`
			).toMatch(/\bawait\s+eksportujJson\s*\(\s*db\s*\)/);
		}
	});

	test("--wyroznij: liczby z modułu zamiast wpisanych w tekst i ostrzeżenie o limicie wyróżnionych", () => {
		const funkcja = cialo("zarzadzajWyroznieniami");
		expect(funkcja).toContain("${LIMIT_WYROZNIONYCH}");
		expect(funkcja).toContain("${PORCJA_GALERII}");
		expect(funkcja).toMatch(/\bostrzezenieOLimicieWyroznionych\s*\(/);
		expect(funkcja, "limit wyróżnionych z LIMIT_WYROZNIONYCH, a nie wpisany w tekst").not.toContain("3–6");
		expect(funkcja, "porcja galerii z PORCJA_GALERII, a nie wpisana w tekst").not.toContain("8 losowych");
	});
});

// scripts/sprawdz-czyszczenie.mjs uruchamia tylko Wiktor (czyta images/), więc testy czytają go jako tekst:
// ma tylko czytać — bez R2, .env i zapisu plików. Jego logika (sprawdzCzyszczenie, podsumowanieSprawdzenia)
// jest w module i ma testy wyżej i w tests/integracyjne/sync-images.test.ts.
describe("scripts/sprawdz-czyszczenie.mjs tylko czyta", () => {
	const skrypt = readFileSync(new URL("../../scripts/sprawdz-czyszczenie.mjs", import.meta.url), "utf8");
	const kod = skrypt.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

	test("importuje tylko node:fs, node:path, sharp, exifr i moduł", () => {
		const zrodla = [...kod.matchAll(/\bimport\b[^'"]*['"]([^'"]+)['"]/g)].map((m) => m[1]);
		expect(zrodla.length).toBeGreaterThan(0);
		for (const zrodlo of zrodla) {
			expect(["node:fs", "node:path", "sharp", "exifr", "./sync-images-funkcje.mjs"], `import: ${zrodlo}`).toContain(zrodlo);
		}
		expect(kod).not.toMatch(/\bimport\s*\(/); // bez ładowania czegokolwiek w trakcie działania
		expect(kod).not.toMatch(/\brequire\s*\(/);
	});

	// Biała lista zamiast czarnej: czarna lista nazw (test niżej) nie zna np. cpSync, truncate, symlink czy chmod.
	// Z node:fs wolno wziąć tylko trzy funkcje czytające; każda inna nazwa, import domyślny i „* as” to błąd.
	test("z node:fs importuje tylko existsSync, readFileSync i readdirSync", () => {
		const WOLNO = ["existsSync", "readFileSync", "readdirSync"];

		expect(kod, "node:fs/promises zapisuje pliki — skrypt tylko czyta, więc nie wolno z niego importować").not.toMatch(
			/['"](node:)?fs\/promises['"]/
		);

		// Cały import z node:fs: od słowa import do cudzysłowu źródła (bez przekraczania granicy innego importu).
		const importy = [...kod.matchAll(/\bimport\b([^'"]*?)['"]node:fs['"]/g)].map((m) => m[1].trim());
		expect(importy.length, "Skrypt ma importować z node:fs (existsSync, readFileSync, readdirSync)").toBeGreaterThan(0);
		// Każda wzmianka o node:fs ma być w jednym z tych importów — re-export („export { x } from 'node:fs'”) omijałby listę.
		expect(
			kod.match(/['"]node:fs['"]/g)?.length ?? 0,
			"node:fs może występować tylko w imporcie { nazwa, … } from — re-export (export … from) i inne zapisy są zabronione"
		).toBe(importy.length);

		const nazwy: string[] = [];
		for (const klauzula of importy) {
			const nazwane = klauzula.match(/^\{([^}]*)\}\s*from$/);
			expect(
				nazwane,
				`Import z node:fs musi być w postaci { nazwa, … } — import domyślny i „* as” są zabronione. Znaleziono: import ${klauzula} 'node:fs'`
			).not.toBeNull();
			for (const wpis of nazwane![1].split(",")) {
				const nazwa = wpis.trim().split(/\s+as\s+/)[0].trim();
				if (nazwa) nazwy.push(nazwa);
			}
		}

		const niedozwolone = nazwy.filter((nazwa) => !WOLNO.includes(nazwa));
		expect(niedozwolone, `Z node:fs wolno tylko: ${WOLNO.join(", ")}. Niedozwolone: ${niedozwolone.join(", ")}`).toEqual([]);
	});

	test("nie wysyła, nie zapisuje plików i nie czyta zmiennych środowiskowych", () => {
		const zakazane = [
			/wyslij/i,
			/aws4fetch/,
			/\bfetch\s*\(/,
			/writeFile/,
			/appendFile/,
			/createWriteStream/,
			/copyFile/,
			/\brename/,
			/\bunlink/,
			/\brm(Sync|dir)?\b/,
			/\bmkdir/,
			/process\.env/,
		];
		for (const wzorzec of zakazane) expect(kod, String(wzorzec)).not.toMatch(wzorzec);
	});

	// D5: sama nazwa to zawsze plik z images/, a folder albo nieczytelny plik daje „Błąd: …” — oba przypadki rozstrzygają funkcje
	// modułu (testy wyżej), skrypt ma je tylko wywołać i wypisać wynik.
	test("ścieżki bierze z sciezkaDoSprawdzenia(), plik czyta przez sprawdzPlik() z readFileSync podanym jako czytaj", () => {
		expect(kod).toMatch(/\bsciezkaDoSprawdzenia\s*\(\s*nazwa\s*,\s*IMAGES_DIR\s*\)/);
		expect(kod).toMatch(/\bsprawdzPlik\s*\(\s*sciezka\s*,/);
		expect(kod).toMatch(/\bczytaj:\s*readFileSync\b/);
		expect(kod, "readFileSync tylko jako czytaj, bez własnego wywołania").not.toContain("readFileSync(");
	});

	test("nagłówek każdego pliku to pełna ścieżka, a brak pliku obsługuje sprawdzPlik(), nie osobny existsSync", () => {
		expect(kod).toContain("=== ${sciezka}");
		expect(kod).not.toMatch(/\bbasename\b/);
		// Dawna usterka: plik o tej samej nazwie w bieżącym folderze wygrywał z images/ (existsSync(argument) ? argument : …).
		const argumentyExistsSync = [...kod.matchAll(/\bexistsSync\s*\(([^)]*)\)/g)].map((m) => m[1].trim());
		expect(argumentyExistsSync.length, "existsSync zostaje dla folderu images/").toBeGreaterThan(0);
		expect(argumentyExistsSync.filter((argument) => argument !== "IMAGES_DIR"), "existsSync tylko dla folderu images/, nie dla plików").toEqual([]);
		expect(kod).not.toMatch(/\bjoin\s*\(/); // ścieżki z „/” robi sciezkaDoSprawdzenia(), także dla plików z images/
	});

	test("importuje z modułu tylko nazwy, które moduł eksportuje", () => {
		const nazwy = (kod.match(/import\s*\{([^}]*)\}\s*from\s*'\.\/sync-images-funkcje\.mjs'/)?.[1] ?? "")
			.split(",")
			.map((n) => n.trim())
			.filter(Boolean);
		expect(nazwy.length).toBeGreaterThan(0);
		for (const nazwa of nazwy) expect(Object.keys(modul), `nazwa z importu: ${nazwa}`).toContain(nazwa);
	});
});
