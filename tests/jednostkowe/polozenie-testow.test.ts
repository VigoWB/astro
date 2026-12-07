import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, test } from "vitest";

// Dwa narzędzia, dwa wzorce nazw (vitest.config.ts, playwright.config.ts):
// - Vitest bierze tylko tests/jednostkowe/**/*.test.ts i tests/integracyjne/**/*.test.ts. Plik „.test.ts” gdzie indziej
//   nie uruchomi się nigdy, a `npm test` zostanie zielony;
// - Playwright bierze **/*.spec.ts z całego tests/, więc „.spec.ts” w tests/jednostkowe/ uruchomiłby się w złym narzędziu
//   i wywaliłby na imporcie. Dlatego pliki „.spec.ts” leżą bezpośrednio w tests/.
// Test przechodzi po repozytorium (bez node_modules, .git i folderów z wynikami z .gitignore) i wypisuje pliki w złym miejscu.

const KORZEN = process.cwd();
const FOLDERY_VITESTA = ["tests/jednostkowe/", "tests/integracyjne/"];

/** Foldery, w które nie wchodzimy: node_modules, .git i wszystkie foldery z .gitignore (dist, dist-testy, .astro, test-results…). */
function pominieteFoldery(): { nazwy: Set<string>; sciezki: Set<string> } {
	const nazwy = new Set(["node_modules", ".git"]);
	const sciezki = new Set<string>();
	const gitignore = readFileSync(join(KORZEN, ".gitignore"), "utf8");
	for (const linia of gitignore.split(/\r?\n/)) {
		const wpis = linia.trim();
		if (!wpis.endsWith("/") || /[*?!\[]/.test(wpis)) continue; // tylko zwykłe nazwy folderów (dist/, /images/, .claude/worktrees/)
		const bezUkosnikow = wpis.replace(/^\/+|\/+$/g, "");
		if (!bezUkosnikow) continue;
		// Nazwa bez ukośnika w środku (dist/) dotyczy folderu o tej nazwie na każdej głębokości, z ukośnikiem — ścieżki od korzenia.
		if (bezUkosnikow.includes("/") || wpis.startsWith("/")) sciezki.add(bezUkosnikow);
		else nazwy.add(bezUkosnikow);
	}
	return { nazwy, sciezki };
}

/** Ścieżki plików w repo względem korzenia, zawsze z „/” (także na Windowsie). */
function plikiRepo(): string[] {
	const { nazwy, sciezki } = pominieteFoldery();
	const wynik: string[] = [];
	const przejdz = (folder: string) => {
		for (const wpis of readdirSync(folder, { withFileTypes: true })) {
			const pelna = join(folder, wpis.name);
			const wzgledna = relative(KORZEN, pelna).split(sep).join("/");
			if (wpis.isDirectory()) {
				if (!nazwy.has(wpis.name) && !sciezki.has(wzgledna)) przejdz(pelna);
			} else {
				wynik.push(wzgledna);
			}
		}
	};
	przejdz(KORZEN);
	return wynik;
}

const nazwaPliku = (sciezka: string) => sciezka.slice(sciezka.lastIndexOf("/") + 1);

describe("położenie plików testów", () => {
	const pliki = plikiRepo();

	test("przeszukanie repo działa: widzi ten plik i nie wchodzi do node_modules ani .git", () => {
		// Bez tego zepsute przeszukanie (np. zły korzeń) znajdowałoby zero plików i oba testy niżej przechodziłyby po cichu.
		expect(pliki).toContain("tests/jednostkowe/polozenie-testow.test.ts");
		expect(pliki).toContain("tests/sitemapa.spec.ts");
		expect(pliki.filter((p) => p.startsWith("node_modules/") || p.startsWith(".git/"))).toEqual([]);
	});

	test("każdy plik „.test.” leży w tests/jednostkowe/ albo tests/integracyjne/ i kończy się na .test.ts", () => {
		const zleUmieszczone = pliki.filter(
			(p) => nazwaPliku(p).includes(".test.") && !(FOLDERY_VITESTA.some((folder) => p.startsWith(folder)) && p.endsWith(".test.ts"))
		);
		expect(
			zleUmieszczone,
			`Vitest nie uruchomi tych plików (bierze tylko tests/jednostkowe/**/*.test.ts i tests/integracyjne/**/*.test.ts): ${zleUmieszczone.join(", ")}`
		).toEqual([]);
	});

	test("każdy plik „.spec.” leży bezpośrednio w tests/ i kończy się na .spec.ts", () => {
		const zleUmieszczone = pliki.filter(
			(p) => nazwaPliku(p).includes(".spec.") && !(p.startsWith("tests/") && !p.slice("tests/".length).includes("/") && p.endsWith(".spec.ts"))
		);
		expect(
			zleUmieszczone,
			`Pliki Playwrighta (.spec.ts) mają leżeć bezpośrednio w tests/ — w podfolderze uruchomiłby je Playwright, a w tests/jednostkowe/ albo tests/integracyjne/ padłyby na imporcie: ${zleUmieszczone.join(", ")}`
		).toEqual([]);
	});
});
