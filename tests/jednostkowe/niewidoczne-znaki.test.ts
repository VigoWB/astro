import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { describe, expect, test } from "vitest";

// Po co ten test: narzędzia edycji potrafią zamienić w kodzie zapis znaku (ukośnik, „u” i cztery cyfry)
// na dosłowny, niewidoczny znak (AGENTS.md, pułapka 9). Test przegląda pliki tekstowe repo i takich znaków nie przepuszcza.
// Znaki do prób powstają tu tylko z numerów, żeby narzędzie edycji nie zepsuło samego testu.

// Pliki binarne pomijamy tylko po rozszerzeniu. Nowy rodzaj pliku da czerwony test, zamiast po cichu wypaść ze sprawdzania.
const BINARNE = new Set([".avif", ".gif", ".ico", ".jpeg", ".jpg", ".png", ".webp", ".woff", ".woff2"]);

// Znaki sterujące, formatujące, separatory linii i akapitu oraz wszystkie domyślnie niewyświetlane.
const NIEWIDOCZNY = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
// Wyjątki: tabulator, koniec linii (także z Windowsa) i selektor emoji.
const DOZWOLONE = new Set([0x09, 0x0a, 0x0d, 0xfe0f]);

/**
 * Pliki śledzone przez gita i nowe, jeszcze niedodane. Plików z .gitignore (.env, images/, data/*.db) git nie podaje,
 * więc test nigdy ich nie czyta — dlatego nie chodzimy tu sami po dysku.
 * Katalogi (np. zagnieżdżone repozytorium, które git podaje jako jedną pozycję) pomijamy.
 */
function plikiRepo(): string[] {
	const wynik = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
	return [...new Set(wynik.split("\0"))].filter((nazwa) => nazwa !== "" && existsSync(nazwa) && statSync(nazwa).isFile());
}

/** Miejsca niewidocznych znaków jako „linia:kolumna U+XXXX”, liczone od 1. */
function niewidoczneZnaki(tekst: string): string[] {
	return tekst.split("\n").flatMap((linia, numerLinii) =>
		// [...linia] dzieli po znakach, więc znak spoza podstawowego zakresu nie rozpada się na dwa.
		[...linia].flatMap((znak, numerZnaku) => {
			const kod = znak.codePointAt(0)!;
			if (!NIEWIDOCZNY.test(znak) || DOZWOLONE.has(kod)) return [];
			return [`${numerLinii + 1}:${numerZnaku + 1} U+${kod.toString(16).toUpperCase().padStart(4, "0")}`];
		})
	);
}

describe("niewidoczne znaki", () => {
	const pliki = plikiRepo();

	test("lista plików działa: widzi pliki repo, a nie czyta pominiętych przez .gitignore", () => {
		// Bez tego pusta lista plików przechodziłaby po cichu.
		expect(pliki).toEqual(
			expect.arrayContaining([
				"AGENTS.md",
				"package.json",
				"public/sw.js",
				"src/lib/zapytanie.ts",
				"tests/jednostkowe/niewidoczne-znaki.test.ts",
			])
		);
		expect(pliki).not.toContain(".env");
		expect(pliki.filter((p) => /^(node_modules|images|dist|dist-testy)\//.test(p))).toEqual([]);
	});

	test.each([0x00, 0x07, 0xad, 0x200b, 0x2028, 0x2029, 0x2066, 0x3164, 0xfeff, 0xfff9, 0xe0041])("wykrywa znak o kodzie %i", (kod) => {
		const tekst = "pierwsza linia\nab" + String.fromCodePoint(kod) + "c";
		expect(niewidoczneZnaki(tekst)).toEqual([`2:3 U+${kod.toString(16).toUpperCase().padStart(4, "0")}`]);
	});

	test("zwykły tekst przechodzi", () => {
		const emoji = String.fromCodePoint(0x2764, 0xfe0f);
		expect(niewidoczneZnaki(`Zażółć gęślą jaźń „cudzysłowy” – — →\tdalej\r\nnastępna linia ${emoji}\r\n`)).toEqual([]);
	});

	test("żaden plik tekstowy repo nie ma niewidocznego znaku", () => {
		// Bez ignoreBOM: true dekoder po cichu usuwa BOM z początku pliku i test by go nie zobaczył.
		const dekoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
		const nieUtf8: string[] = [];
		const miejsca: string[] = [];
		for (const plik of pliki) {
			if (BINARNE.has(extname(plik).toLowerCase())) continue;
			const bajty = readFileSync(plik);
			let tekst: string;
			try {
				tekst = dekoder.decode(bajty);
			} catch {
				nieUtf8.push(`${plik}: to nie jest tekst w UTF-8 — jeśli to plik binarny, dopisz jego rozszerzenie do BINARNE w tym teście`);
				continue;
			}
			miejsca.push(...niewidoczneZnaki(tekst).map((miejsce) => `${plik}:${miejsce}`));
		}
		expect.soft(nieUtf8, nieUtf8.join("\n")).toEqual([]);
		expect(
			miejsca,
			`Niewidoczne znaki w plikach (plik:linia:kolumna kod). Usuń znak, a jeśli kod go potrzebuje, zapisz go kodem (AGENTS.md, pułapka 9):\n${miejsca.join("\n")}`
		).toEqual([]);
	});
});
