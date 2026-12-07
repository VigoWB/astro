import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

// .github/workflows/ci.yml: etap „wynik” jest wymaganym sprawdzeniem w regule gałęzi `main`. Jeśli jakiś etap
// nie jest w jego `needs`, GitHub go nie pilnuje: etap może paść, a „Wynik” zostanie zielony i PR da się scalić.
// Dlatego `needs` etapu „wynik” ma zawierać dokładnie wszystkie pozostałe etapy z `jobs:`, a sam „wynik” ma
// `if: always()` — bez tego po błędzie wcześniejszego etapu zostałby pominięty (a pominięty GitHub liczy jako sukces).
// Plik czytamy jako tekst (bez paczki do YAML-a), więc test zna tylko układ z tego pliku: etapy pod `jobs:`
// z wcięciem 2 spacji, ich pola z wcięciem 4 spacji. Inny układ daje czytelny błąd, a nie ciche przejście.

const SCIEZKA_CI = ".github/workflows/ci.yml";
const ETAP_KONCOWY = "wynik";

interface UkladCi {
	/** Wszystkie etapy z `jobs:` poza „wynik”. */
	etapy: string[];
	/** Etapy wymienione w `needs` etapu „wynik”. */
	needsWyniku: string[];
	wynikMaIfAlways: boolean;
}

function bezKomentarza(linia: string): string {
	return linia.replace(/\s+#.*$/, "").trim();
}

function bezCudzyslowu(tekst: string): string {
	return tekst.trim().replace(/^['"]|['"]$/g, "").trim();
}

/** Rozbiera tekst pliku ci.yml. Gdy układ jest inny niż oczekiwany, rzuca błąd z opisem, co poprawić. */
function rozbierzCi(tekst: string): UkladCi {
	const linie = tekst.split(/\r?\n/);

	const start = linie.findIndex((linia) => /^jobs:\s*(#.*)?$/.test(linia));
	if (start === -1) {
		throw new Error(
			`${SCIEZKA_CI}: nie znalazłem sekcji „jobs:” na początku linii. Test oczekuje etapów pod „jobs:” (wcięcie 2 spacje) — popraw układ pliku albo ten test.`
		);
	}

	// Sekcja jobs: kończy się na następnym kluczu najwyższego poziomu (komentarze na początku linii jej nie kończą).
	const sekcja: string[] = [];
	for (const linia of linie.slice(start + 1)) {
		if (/^\S/.test(linia) && !linia.startsWith("#")) break;
		sekcja.push(linia);
	}

	const etapy: { nazwa: string; linie: string[] }[] = [];
	for (const linia of sekcja) {
		const klucz = linia.match(/^ {2}([\w-]+):\s*(#.*)?$/);
		if (klucz) etapy.push({ nazwa: klucz[1], linie: [] });
		else etapy.at(-1)?.linie.push(linia);
	}

	const wynik = etapy.find((etap) => etap.nazwa === ETAP_KONCOWY);
	if (!wynik) {
		throw new Error(
			`${SCIEZKA_CI}: pod „jobs:” nie ma etapu „${ETAP_KONCOWY}” (wcięcie 2 spacje). To on jest wymaganym sprawdzeniem w regule gałęzi main. Znalezione etapy: ${etapy.map((e) => e.nazwa).join(", ") || "—"}.`
		);
	}
	const pozostale = etapy.filter((etap) => etap.nazwa !== ETAP_KONCOWY).map((etap) => etap.nazwa);
	if (pozostale.length === 0) {
		throw new Error(`${SCIEZKA_CI}: pod „jobs:” nie ma żadnego etapu poza „${ETAP_KONCOWY}” — plik wygląda inaczej, niż test oczekuje.`);
	}

	const liniaNeeds = wynik.linie.findIndex((linia) => /^ {4}needs:/.test(linia));
	if (liniaNeeds === -1) {
		throw new Error(`${SCIEZKA_CI}: etap „${ETAP_KONCOWY}” nie ma pola „needs:” (wcięcie 4 spacje) — nie pilnuje żadnego etapu.`);
	}
	const reszta = bezKomentarza(wynik.linie[liniaNeeds].replace(/^ {4}needs:/, ""));
	let needsWyniku: string[];
	if (reszta.startsWith("[")) {
		if (!reszta.endsWith("]")) {
			throw new Error(`${SCIEZKA_CI}: lista „needs:” etapu „${ETAP_KONCOWY}” w nawiasach [ ] musi mieścić się w jednej linii (test tego nie czyta).`);
		}
		needsWyniku = reszta.slice(1, -1).split(",").map(bezCudzyslowu).filter(Boolean);
	} else if (reszta) {
		needsWyniku = [bezCudzyslowu(reszta)];
	} else {
		// Lista w kolejnych liniach: „- etap”.
		needsWyniku = [];
		for (const linia of wynik.linie.slice(liniaNeeds + 1)) {
			if (/^\s*(#.*)?$/.test(linia)) continue;
			const pozycja = linia.match(/^\s+-\s+(\S.*)$/);
			if (!pozycja) break;
			needsWyniku.push(bezCudzyslowu(bezKomentarza(pozycja[1])));
		}
	}
	if (needsWyniku.length === 0) {
		throw new Error(`${SCIEZKA_CI}: pole „needs:” etapu „${ETAP_KONCOWY}” jest puste albo w układzie, którego test nie czyta.`);
	}

	const wynikMaIfAlways = wynik.linie.some((linia) => /^ {4}if:\s*(always\(\)|\$\{\{\s*always\(\)\s*\}\})\s*(#.*)?$/.test(linia));
	return { etapy: pozostale, needsWyniku, wynikMaIfAlways };
}

describe(`${SCIEZKA_CI}: etap „${ETAP_KONCOWY}”`, () => {
	const uklad = rozbierzCi(readFileSync(join(process.cwd(), SCIEZKA_CI), "utf8"));

	test("`needs` to dokładnie wszystkie pozostałe etapy z jobs:", () => {
		const brakuje = uklad.etapy.filter((etap) => !uklad.needsWyniku.includes(etap));
		const nadmiarowe = uklad.needsWyniku.filter((etap) => !uklad.etapy.includes(etap));
		const opisy = [
			...brakuje.map((etap) => `Etapu „${etap}” brakuje w needs etapu „${ETAP_KONCOWY}” — GitHub go nie pilnuje (dopisz go do needs).`),
			...nadmiarowe.map((etap) => `Etap „${etap}” jest w needs etapu „${ETAP_KONCOWY}”, ale nie ma go w jobs: (nadmiarowy wpis).`),
		];
		expect(opisy, `${SCIEZKA_CI}:\n${opisy.join("\n")}`).toEqual([]);
	});

	test("etap „wynik” ma `if: always()`, żeby nie został pominięty po błędzie wcześniejszego etapu", () => {
		expect(
			uklad.wynikMaIfAlways,
			`${SCIEZKA_CI}: etap „${ETAP_KONCOWY}” nie ma „if: always()” (wcięcie 4 spacje). Bez niego po błędzie wcześniejszego etapu zostałby pominięty, a pominięty etap GitHub liczy jako sukces.`
		).toBe(true);
	});
});

// Parser sprawdzony na krótkich próbkach: zły układ pliku ma dać czytelny błąd, a nie cichy sukces.
describe("czytanie ci.yml (próbki)", () => {
	const PROBKA = (needs: string, resztaWyniku = "    if: always()\n") =>
		`name: CI\njobs:\n  a:\n    name: A\n  b:\n    needs: a\n  # komentarz przed wynikiem\n  wynik:\n${needs}${resztaWyniku}    runs-on: x\n`;

	test("czyta `needs` w nawiasach, w kolejnych liniach i jako jedno słowo — z komentarzami i cudzysłowami", () => {
		const wTrzechFormach = [
			PROBKA("    needs: [a, 'b']  # komentarz\n"),
			PROBKA("    needs:\n      - a  # komentarz\n      # przerwa\n      - \"b\"\n"),
			PROBKA("    needs: a\n").replace("  b:\n    needs: a\n", ""),
		];
		expect(rozbierzCi(wTrzechFormach[0])).toEqual({ etapy: ["a", "b"], needsWyniku: ["a", "b"], wynikMaIfAlways: true });
		expect(rozbierzCi(wTrzechFormach[1])).toEqual({ etapy: ["a", "b"], needsWyniku: ["a", "b"], wynikMaIfAlways: true });
		expect(rozbierzCi(wTrzechFormach[2])).toEqual({ etapy: ["a"], needsWyniku: ["a"], wynikMaIfAlways: true });
	});

	test("widzi brakujący i nadmiarowy etap oraz brak `if: always()`", () => {
		const bezB = rozbierzCi(PROBKA("    needs: [a]\n"));
		expect(bezB.etapy.filter((etap) => !bezB.needsWyniku.includes(etap))).toEqual(["b"]);
		const zNadmiarowym = rozbierzCi(PROBKA("    needs: [a, b, c]\n"));
		expect(zNadmiarowym.needsWyniku.filter((etap) => !zNadmiarowym.etapy.includes(etap))).toEqual(["c"]);
		expect(rozbierzCi(PROBKA("    needs: [a, b]\n", "    if: success()\n")).wynikMaIfAlways).toBe(false);
		expect(rozbierzCi(PROBKA("    needs: [a, b]\n", "    if: ${{ always() }}\n")).wynikMaIfAlways).toBe(true);
	});

	test.each([
		{ opis: "bez sekcji jobs:", tekst: "name: CI\non: push\n", blad: /jobs:/ },
		{ opis: "bez etapu „wynik”", tekst: "jobs:\n  a:\n    name: A\n", blad: /nie ma etapu „wynik”/ },
		{ opis: "tylko etap „wynik”", tekst: "jobs:\n  wynik:\n    needs: [a]\n", blad: /nie ma żadnego etapu poza/ },
		{ opis: "„wynik” bez needs", tekst: "jobs:\n  a:\n    name: A\n  wynik:\n    if: always()\n", blad: /nie ma pola „needs:”/ },
		{ opis: "„wynik” z pustym needs", tekst: "jobs:\n  a:\n    name: A\n  wynik:\n    needs:\n    if: always()\n", blad: /jest puste/ },
		{ opis: "lista w nawiasach w kilku liniach", tekst: "jobs:\n  a:\n    name: A\n  wynik:\n    needs: [a,\n      b]\n", blad: /w jednej linii/ },
	])("zły układ ($opis) daje czytelny błąd", ({ tekst, blad }) => {
		expect(() => rozbierzCi(tekst)).toThrow(blad);
	});
});
