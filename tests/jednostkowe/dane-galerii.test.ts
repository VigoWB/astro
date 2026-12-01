import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// Dane testowe (tests/dane/galeria.json) mają mieć te same pola co prawdziwa galeria (src/data/galeria.json).
// Po co: gdy sync-images dopisze nowe pole do galeria.json, a dane testowe go nie dostaną, testy e2e nie widzą
// nowej funkcji i przechodzą, choć nikt jej nie sprawdził. Ten test czerwieni się wtedy od razu i mówi, które pole dopisać.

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

function roznica(prawdziwe: Set<string>, testowe: Set<string>, gdzie: string) {
	const tylkoWPrawdziwej = [...prawdziwe].filter((pole) => !testowe.has(pole)).sort();
	const tylkoWTestowych = [...testowe].filter((pole) => !prawdziwe.has(pole)).sort();
	const komunikat =
		`Pola ${gdzie} w tests/dane/galeria.json i src/data/galeria.json się różnią. ` +
		`Pola w prawdziwej galerii, których nie ma w danych testowych (dopisz je do tests/dane/galeria.json): ${tylkoWPrawdziwej.join(", ") || "—"}. ` +
		`Pola tylko w danych testowych (usuń je z tests/dane/galeria.json albo dopisz do sync-images i prawdziwej galerii): ${tylkoWTestowych.join(", ") || "—"}.`;
	return { tylkoWPrawdziwej, tylkoWTestowych, komunikat };
}

describe("dane testowe a prawdziwa galeria", () => {
	const prawdziwe = wczytaj("src/data/galeria.json");
	const testowe = wczytaj("tests/dane/galeria.json");

	test("oba pliki mają wpisy (inaczej porównanie pól niczego nie sprawdza)", () => {
		expect(prawdziwe.length, "src/data/galeria.json jest pusty — nie ma z czym porównać pól danych testowych").toBeGreaterThan(0);
		expect(testowe.length, "tests/dane/galeria.json jest pusty").toBeGreaterThan(0);
	});

	test("wpisy mają te same pola", () => {
		const { tylkoWPrawdziwej, tylkoWTestowych, komunikat } = roznica(pola(prawdziwe), pola(testowe), "wpisów");
		expect({ tylkoWPrawdziwej, tylkoWTestowych }, komunikat).toEqual({ tylkoWPrawdziwej: [], tylkoWTestowych: [] });
	});

	test("obiekt exif ma te same pola", () => {
		const { tylkoWPrawdziwej, tylkoWTestowych, komunikat } = roznica(polaExif(prawdziwe), polaExif(testowe), "obiektu exif");
		expect({ tylkoWPrawdziwej, tylkoWTestowych }, komunikat).toEqual({ tylkoWPrawdziwej: [], tylkoWTestowych: [] });
	});
});
