import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";

// .github/workflows/ci.yml: etap „wynik” jest wymaganym sprawdzeniem w regule gałęzi `main`. Jeśli jakiś etap
// nie jest w jego `needs`, GitHub go nie pilnuje: etap może paść, a „Wynik” zostanie zielony i PR da się scalić.
// Dlatego `needs` etapu „wynik” ma zawierać dokładnie wszystkie pozostałe etapy z `jobs:`, a sam „wynik” ma
// `if: always()` — bez tego po błędzie wcześniejszego etapu zostałby pominięty (a pominięty GitHub liczy jako sukces).
// Plik czytamy jako tekst (bez paczki do YAML-a), więc test zna tylko układ z tego pliku: etapy pod `jobs:`
// z wcięciem 2 spacji, ich pola z wcięciem 4 spacji. Inny układ daje czytelny błąd, a nie ciche przejście.
//
// Plik pilnuje też, żeby zielony „Wynik” znaczył, że wszystko naprawdę zostało sprawdzone:
// a) każdy etap uruchamia swoje polecenia w całości, bez dopisków w rodzaju `--project=chromium` albo `|| true`,
// b) w ci.yml nie ma `continue-on-error` (krok z nim jest zielony mimo błędu),
// c) progi wydajności i dostępności w lighthouserc.json nie są obniżone ani zamienione na ostrzeżenia,
// d) skrypty sprawdzania i testów w package.json nie gubią żadnego etapu,
// e) vitest.config.ts sprząta po każdym teście (inaczej atrapa z jednego testu przechodzi do następnych),
// f) jedyny warunek w ci.yml to `if: always()` — każdy inny po cichu pomija krok albo etap,
// g) etap „wynik” ma dokładnie te kroki, które blokują scalenie po nieudanym etapie.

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

interface Etap {
	nazwa: string;
	/** Linie pod nazwą etapu, z oryginalnym wcięciem. */
	linie: string[];
}

/** Dzieli sekcję `jobs:` na etapy. Gdy sekcji nie ma, rzuca błąd. */
function podzielNaEtapy(tekst: string): Etap[] {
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

	const etapy: Etap[] = [];
	for (const linia of sekcja) {
		const klucz = linia.match(/^ {2}([\w-]+):\s*(#.*)?$/);
		if (klucz) etapy.push({ nazwa: klucz[1], linie: [] });
		else etapy.at(-1)?.linie.push(linia);
	}
	return etapy;
}

/**
 * Dalsze linie wartości pola z linii `indeks`: wcięte głębiej niż jego klucz (puste i same komentarze są pomijane).
 * YAML dokleja je do wartości, więc bez nich dopisek w następnej linii zostałby niezauważony.
 */
function dalszeLinie(linie: string[], indeks: number, kolumnaKlucza: number): string[] {
	const dalsze: string[] = [];
	for (const nastepna of linie.slice(indeks + 1)) {
		if (/^\s*(#.*)?$/.test(nastepna)) continue;
		if (nastepna.search(/\S/) <= kolumnaKlucza) break;
		dalsze.push(nastepna.trim());
	}
	return dalsze;
}

/** Całe wartości pól `run:` w etapie, bez komentarza z tej samej linii (np. z dopisanym niżej `--project=chromium`). */
function poleceniaEtapu(linie: string[]): string[] {
	return linie.flatMap((linia, numer) => {
		const pole = linia.match(/^(\s*(?:- )?)run:(.*)$/);
		if (!pole) return [];
		return [[bezKomentarza(pole[2]), ...dalszeLinie(linie, numer, pole[1].length)].join(" ")];
	});
}

/** Warunki `if:` z całego ci.yml (etapów i kroków): numer linii i całe pole, bez komentarza z tej samej linii. */
function warunkiIf(tekst: string): { numer: number; warunek: string }[] {
	const linie = tekst.split(/\r?\n/);
	return linie.flatMap((linia, indeks) => {
		if (/^\s*#/.test(linia)) return [];
		const pole = bezKomentarza(linia).replace(/^-\s+/, "");
		if (!/^["']?if["']?\s*:/.test(pole)) return [];
		const calosc = [pole, ...dalszeLinie(linie, indeks, linia.search(/[^\s-]/))].join(" ");
		return [{ numer: indeks + 1, warunek: calosc }];
	});
}

/** Rozbiera tekst pliku ci.yml. Gdy układ jest inny niż oczekiwany, rzuca błąd z opisem, co poprawić. */
function rozbierzCi(tekst: string): UkladCi {
	const etapy = podzielNaEtapy(tekst);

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

/** Plik z katalogu głównego projektu jako tekst. */
const czytajPlik = (sciezka: string) => readFileSync(join(process.cwd(), sciezka), "utf8");

// Polecenia, które każdy etap musi uruchomić. Każde ma być całą wartością pola `run:`.
const POLECENIA_ETAPOW: Record<string, string[]> = {
	jednostkowe: ["npm run check", "npm run test:jednostkowe"],
	integracyjne: ["npm run test:integracyjne"],
	e2e: ["npm run build:testy", "npx playwright test"],
	build: ["npm run build", "npx lhci autorun"],
};

// Kroki etapu „wynik” co do znaku: od nich zależy, czy nieudany etap zablokuje scalenie. Zwykłe teksty, nie szablony
// z grawisami, bo `${{` w szablonie JS próbowałoby wstawić wartość.
const KROKI_WYNIKU = [
	"    steps:",
	"      - name: Sprawdzenie wszystkich etapów",
	"        env:",
	"          WYNIKI: ${{ join(needs.*.result, ' ') }}",
	"        run: |",
	'          echo "Wyniki etapów: $WYNIKI"',
	"          for wynik in $WYNIKI; do",
	'            if [ "$wynik" != "success" ]; then',
	'              echo "::error::Co najmniej jeden etap CI nie przeszedł — szczegóły w etapie oznaczonym na czerwono."',
	"              exit 1",
	"            fi",
	"          done",
];

describe(`${SCIEZKA_CI}: etapy naprawdę sprawdzają`, () => {
	test("każdy etap uruchamia swoje polecenia w całości, bez dopisków", () => {
		const etapy = podzielNaEtapy(czytajPlik(SCIEZKA_CI));
		const braki = Object.entries(POLECENIA_ETAPOW).flatMap(([nazwa, wymagane]) => {
			const sa = poleceniaEtapu(etapy.find((etap) => etap.nazwa === nazwa)?.linie ?? []);
			const spis = sa.map((polecenie) => `„${polecenie}”`).join(", ") || "—";
			return wymagane
				.filter((polecenie) => !sa.includes(polecenie))
				.map((polecenie) => `Etap „${nazwa}”: brakuje „run: ${polecenie}”. Są tam: ${spis}.`);
		});
		expect(braki, `${SCIEZKA_CI}:\n${braki.join("\n")}`).toEqual([]);
	});

	test("nie ma `continue-on-error`", () => {
		const linie = czytajPlik(SCIEZKA_CI)
			.split(/\r?\n/)
			.filter((linia) => !/^\s*#/.test(linia))
			.map(bezKomentarza)
			.filter((linia) => /\bcontinue-on-error["']?\s*:/.test(linia));
		expect(linie, `${SCIEZKA_CI}: krok albo etap z „continue-on-error” jest zielony mimo błędu — usuń ten klucz`).toEqual([]);
	});

	test("jedyny warunek w ci.yml to `if: always()`", () => {
		const warunki = warunkiIf(czytajPlik(SCIEZKA_CI));
		expect(
			warunki.length,
			`${SCIEZKA_CI}: nie znalazłem żadnego warunku „if:”, a etap „${ETAP_KONCOWY}” ma mieć „if: always()” — test czyta plik inaczej, niż wygląda`
		).toBeGreaterThan(0);
		const inne = warunki
			.filter(({ warunek }) => warunek !== "if: always()")
			.map(
				({ numer, warunek }) =>
					`Linia ${numer}: „${warunek}” — inny warunek niż „if: always()” po cichu pomija krok albo etap (dozwolony jest tylko ten zapis, bez „\${{ }}”).`
			);
		expect(inne, `${SCIEZKA_CI}:\n${inne.join("\n")}`).toEqual([]);
	});

	test("warunek ciągnący się w następnych liniach czytany jest w całości (próbka)", () => {
		const probka = [
			"    if: always()",
			"    steps:",
			"      - if: always()   # komentarz",
			"        run: a",
			"      - name: B",
			"        if: always()",
			"",
			"          && github.event_name == 'push'",
			"        run: b",
		].join("\n");
		expect(warunkiIf(probka).map(({ warunek }) => warunek)).toEqual([
			"if: always()",
			"if: always()",
			"if: always() && github.event_name == 'push'",
		]);
	});

	test("etap „wynik” ma dokładnie te kroki, które blokują scalenie po nieudanym etapie", () => {
		const linie = podzielNaEtapy(czytajPlik(SCIEZKA_CI)).find((etap) => etap.nazwa === ETAP_KONCOWY)?.linie ?? [];
		const poczatek = linie.findIndex((linia) => linia.trimEnd() === "    steps:");
		const kroki = (poczatek === -1 ? [] : linie.slice(poczatek))
			.filter((linia) => !/^\s*(#.*)?$/.test(linia))
			.map((linia) => linia.trimEnd());
		expect(
			kroki,
			`${SCIEZKA_CI}: kroki etapu „${ETAP_KONCOWY}” są inne niż KROKI_WYNIKU w tym teście. Od nich zależy, czy nieudany etap zablokuje scalenie — świadoma zmiana etapu to też zmiana w teście.`
		).toEqual(KROKI_WYNIKU);
	});

	test("polecenie ciągnące się w następnych liniach czytane jest w całości (próbka)", () => {
		const etap = [
			"    steps:",
			"      - run: npm run check   # komentarz",
			"      - name: Testy",
			"        run: npx playwright test",
			"          --project=chromium",
			"        env:",
			"          A: b",
		];
		expect(poleceniaEtapu(etap)).toEqual(["npm run check", "npx playwright test --project=chromium"]);
	});
});

describe("lighthouserc.json: progi blokują scalenie", () => {
	const { assertions } = JSON.parse(czytajPlik("lighthouserc.json")).ci.assert as {
		assertions: Record<string, [string, { minScore: number }] | undefined>;
	};

	test("wydajność: „error” i co najmniej 0.9", () => {
		const [poziom, opcje] = assertions["categories:performance"] ?? [];
		expect(poziom, "lighthouserc.json, categories:performance: poziom ma być „error” (ostrzeżenie nie blokuje scalenia)").toBe("error");
		expect(opcje?.minScore, "lighthouserc.json, categories:performance: minScore ma być co najmniej 0.9").toBeGreaterThanOrEqual(0.9);
	});

	test("dostępność: „error” i 1", () => {
		const [poziom, opcje] = assertions["categories:accessibility"] ?? [];
		expect(poziom, "lighthouserc.json, categories:accessibility: poziom ma być „error” (ostrzeżenie nie blokuje scalenia)").toBe("error");
		expect(opcje?.minScore, "lighthouserc.json, categories:accessibility: minScore ma być 1").toBe(1);
	});
});

describe("package.json: skrypty testów", () => {
	const SKRYPTY = {
		check: "astro check",
		"test:jednostkowe": "vitest run --project jednostkowe",
		"test:integracyjne": "vitest run --project integracyjne",
		"test:e2e": "npm run build:testy && playwright test",
		test: "npm run check && npm run test:jednostkowe && npm run test:integracyjne && npm run test:e2e",
	};

	test("`npm test` i jego etapy to dokładnie te polecenia", () => {
		const { scripts } = JSON.parse(czytajPlik("package.json")) as { scripts: Record<string, string | undefined> };
		const sa = Object.fromEntries(Object.keys(SKRYPTY).map((nazwa) => [nazwa, scripts[nazwa]]));
		expect(sa, "package.json, „scripts”: polecenie sprawdzania albo testów jest inne — etap mógł wypaść z `npm test` albo z CI").toEqual(SKRYPTY);
	});
});

// Kolejność tych dwóch testów ma znaczenie: pierwszy celowo zostawia po sobie atrapy, a drugi sprawdza,
// że vitest.config.ts je posprzątał. Stoją na końcu pliku, żeby bez sprzątania nie zepsuły innych testów.
describe("vitest.config.ts: sprzątanie po teście", () => {
	test("zostawia po sobie zmienną, atrapę globalną i atrapę console.warn", () => {
		vi.stubEnv("ZMIENNA_DO_SPRZATNIECIA", "1");
		vi.stubGlobal("atrapaDoSprzatniecia", "1");
		vi.spyOn(console, "warn").mockImplementation(() => {});
	});

	test("w następnym teście nie ma po nich śladu", () => {
		expect.soft(process.env.ZMIENNA_DO_SPRZATNIECIA, "Zmienna z poprzedniego testu została — vitest.config.ts: `unstubEnvs: true`").toBeUndefined();
		expect.soft("atrapaDoSprzatniecia" in globalThis, "Atrapa globalna z poprzedniego testu została — vitest.config.ts: `unstubGlobals: true`").toBe(false);
		expect.soft(vi.isMockFunction(console.warn), "console.warn to dalej atrapa z poprzedniego testu — vitest.config.ts: `restoreMocks: true`").toBe(false);
	});
});
