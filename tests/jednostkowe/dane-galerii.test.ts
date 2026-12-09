import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { POLA_EXIF_GALERII, POLA_GALERII } from "../../scripts/sync-images-funkcje.mjs";

// Dane testowe (tests/dane/galeria.json) mają mieć te same pola co prawdziwa galeria (src/data/galeria.json).
// Po co: gdy sync-images dopisze nowe pole do galeria.json, a dane testowe go nie dostaną, testy e2e nie widzą
// nowej funkcji i przechodzą, choć nikt jej nie sprawdził. Ten test czerwieni się wtedy od razu i mówi, które pole dopisać.
//
// Różnica pól może być dwojaka:
// 1. Pole jest w prawdziwej galerii, a brakuje go w danych testowych — zawsze czerwone (dopisz je do danych testowych).
// 2. Pole jest tylko w danych testowych — dozwolone wtedy, gdy zna je sync-images (POLA_GALERII dla wpisów,
//    POLA_EXIF_GALERII dla obiektu exif). Nowe pole trafia najpierw do skryptu i danych testowych, a do prawdziwej galerii
//    dopiero przy najbliższym uruchomieniu sync-images u Wiktora (src/data/galeria.json zmienia tylko ten skrypt), więc do tego
//    czasu prawdziwa galeria go nie ma. Pole, którego skrypt nie zna (literówka albo pole dopisane tylko do danych testowych),
//    dalej jest czerwone.

type Wpis = Record<string, unknown>;

function wczytaj(sciezka: string): Wpis[] {
	return JSON.parse(readFileSync(join(process.cwd(), sciezka), "utf8")) as Wpis[];
}

// Suma kluczy ze wszystkich wpisów — pojedynczy wpis może nie mieć pola opcjonalnego (np. wyroznione).
function pola(wpisy: Wpis[]): Set<string> {
	return new Set(wpisy.flatMap((wpis) => Object.keys(wpis)));
}

// Klucze obiektu `exif` z wszystkich wpisów (wpis bez exif albo z exif nie będącym obiektem nic nie dokłada).
function polaExif(wpisy: Wpis[]): Set<string> {
	return new Set(
		wpisy.flatMap((wpis) => (wpis.exif && typeof wpis.exif === "object" ? Object.keys(wpis.exif as object) : []))
	);
}

// Nazwy pól, które zna skrypt (klucze z POLA_GALERII / POLA_EXIF_GALERII).
function znaneSkryptowi(opisy: Record<string, string>): Set<string> {
	return new Set(Object.keys(opisy));
}

function roznica(prawdziwe: Set<string>, testowe: Set<string>, gdzie: string, znane: Set<string>) {
	const tylkoWPrawdziwej = [...prawdziwe].filter((pole) => !testowe.has(pole)).sort();
	const tylkoWTestowych = [...testowe].filter((pole) => !prawdziwe.has(pole)).sort();
	// Pole tylko w danych testowych przechodzi, gdy zna je skrypt — prawdziwa galeria dostanie je przy najbliższym eksporcie.
	const nieznaneSkryptowi = tylkoWTestowych.filter((pole) => !znane.has(pole));
	const komunikat =
		`Pola ${gdzie} w tests/dane/galeria.json i src/data/galeria.json się różnią. ` +
		`(1) Pola w prawdziwej galerii, których nie ma w danych testowych (dopisz je do tests/dane/galeria.json): ${tylkoWPrawdziwej.join(", ") || "—"}. ` +
		`(2) Pola tylko w danych testowych, których nie zna skrypt sync-images (usuń je z tests/dane/galeria.json albo dopisz do POLA_GALERII / POLA_EXIF_GALERII w scripts/sync-images-funkcje.mjs i do sync-images; ` +
		`pole znane skryptowi jest dozwolone — prawdziwa galeria dostanie je przy najbliższym uruchomieniu sync-images): ${nieznaneSkryptowi.join(", ") || "—"}.`;
	return { tylkoWPrawdziwej, tylkoWTestowych, nieznaneSkryptowi, komunikat };
}

describe("dane testowe a prawdziwa galeria", () => {
	const prawdziwe = wczytaj("src/data/galeria.json");
	const testowe = wczytaj("tests/dane/galeria.json");

	test("oba pliki mają wpisy (inaczej porównanie pól niczego nie sprawdza)", () => {
		expect(prawdziwe.length, "src/data/galeria.json jest pusty — nie ma z czym porównać pól danych testowych").toBeGreaterThan(0);
		expect(testowe.length, "tests/dane/galeria.json jest pusty").toBeGreaterThan(0);
	});

	test("wpisy mają te same pola (pole tylko w danych testowych — dozwolone, gdy zna je skrypt)", () => {
		const { tylkoWPrawdziwej, nieznaneSkryptowi, komunikat } = roznica(pola(prawdziwe), pola(testowe), "wpisów", znaneSkryptowi(POLA_GALERII));
		expect({ tylkoWPrawdziwej, nieznaneSkryptowi }, komunikat).toEqual({ tylkoWPrawdziwej: [], nieznaneSkryptowi: [] });
	});

	test("obiekt exif ma te same pola (pole tylko w danych testowych — dozwolone, gdy zna je skrypt)", () => {
		const { tylkoWPrawdziwej, nieznaneSkryptowi, komunikat } = roznica(polaExif(prawdziwe), polaExif(testowe), "obiektu exif", znaneSkryptowi(POLA_EXIF_GALERII));
		expect({ tylkoWPrawdziwej, nieznaneSkryptowi }, komunikat).toEqual({ tylkoWPrawdziwej: [], nieznaneSkryptowi: [] });
	});

	// Strażnik strażnika: prawdziwe zbiory pól z plików i z POLA_GALERII, tylko z jednym polem dopisanym do danych testowych.
	test("pole dopisane tylko do danych testowych, którego skrypt nie zna, czerwieni test na prawdziwych zbiorach", () => {
		const zLiterowka = new Set([...pola(testowe), "najlpesze"]);
		const { nieznaneSkryptowi } = roznica(pola(prawdziwe), zLiterowka, "wpisów", znaneSkryptowi(POLA_GALERII));
		expect(nieznaneSkryptowi).toEqual(["najlpesze"]);
	});
});

describe("roznica() na sztucznych zbiorach pól", () => {
	const znane = new Set(["opis", "najlepsze"]);

	test("pole znane skryptowi tylko w danych testowych: przechodzi", () => {
		const wynik = roznica(new Set(["opis"]), new Set(["opis", "najlepsze"]), "wpisów", znane);
		expect(wynik.tylkoWTestowych).toEqual(["najlepsze"]);
		expect(wynik.tylkoWPrawdziwej).toEqual([]);
		expect(wynik.nieznaneSkryptowi).toEqual([]);
	});

	test("pole nieznane skryptowi tylko w danych testowych: nie przechodzi", () => {
		const wynik = roznica(new Set(["opis"]), new Set(["opis", "nowePole"]), "wpisów", znane);
		expect(wynik.nieznaneSkryptowi).toEqual(["nowePole"]);
	});

	test("pole w prawdziwej galerii, którego brakuje w danych testowych: nie przechodzi, nawet gdy zna je skrypt", () => {
		const wynik = roznica(new Set(["opis", "najlepsze"]), new Set(["opis"]), "wpisów", znane);
		expect(wynik.tylkoWPrawdziwej).toEqual(["najlepsze"]);
	});

	test("oba przypadki naraz: oba pola w wyniku, a komunikat opisuje oba przypadki", () => {
		const wynik = roznica(new Set(["opis", "stare"]), new Set(["opis", "nowePole"]), "wpisów", znane);
		expect(wynik.tylkoWPrawdziwej).toEqual(["stare"]);
		expect(wynik.nieznaneSkryptowi).toEqual(["nowePole"]);
		expect(wynik.komunikat).toContain("dopisz je do tests/dane/galeria.json): stare");
		expect(wynik.komunikat).toContain("których nie zna skrypt sync-images");
		expect(wynik.komunikat).toContain("): nowePole.");
	});

	test("identyczne zbiory i pole znane skryptowi po obu stronach: bez różnic", () => {
		const wynik = roznica(new Set(["opis", "najlepsze"]), new Set(["opis", "najlepsze"]), "wpisów", znane);
		expect(wynik.tylkoWPrawdziwej).toEqual([]);
		expect(wynik.tylkoWTestowych).toEqual([]);
		expect(wynik.nieznaneSkryptowi).toEqual([]);
	});
});
