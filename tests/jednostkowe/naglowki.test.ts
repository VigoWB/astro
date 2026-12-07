import { describe, expect, test } from "vitest";
import { czyNaglowekCsp, parsujNaglowki, wczytajNaglowki } from "../naglowki";

// Nagłówki bezpieczeństwa z public/_headers muszą stać pod regułą /* (cała witryna). Cloudflare przypisuje nagłówek do
// ścieżki z linijki bez wcięcia nad nim: gdyby ktoś zmienił tę ścieżkę (np. /zla/*) albo wstawił nowy wiersz reguły
// między nagłówki, strona zostałaby bez nich — a test, który czyta samą linijkę z CSP, niczego by nie zauważył
// (to dawny błąd historyczny, opisany w komentarzu na górze public/_headers).

const NAGLOWKI_CALEJ_WITRYNY = [
	"X-Content-Type-Options",
	"X-Frame-Options",
	"Referrer-Policy",
	"Permissions-Policy",
	"Strict-Transport-Security",
];

function nazwy(sciezka: string): string[] {
	const regula = wczytajNaglowki().find((r) => r.sciezka === sciezka);
	if (!regula) throw new Error(`W public/_headers nie ma reguły ${sciezka}.`);
	return regula.naglowki.map((naglowek) => naglowek.nazwa.toLowerCase());
}

describe("public/_headers (prawdziwy plik)", () => {
	test("reguła /* ma nagłówki bezpieczeństwa", () => {
		const nazwyReguly = nazwy("/*");
		for (const wymagany of NAGLOWKI_CALEJ_WITRYNY) {
			expect(nazwyReguly, `Reguła /* w public/_headers nie ma nagłówka ${wymagany} — stoi pod inną ścieżką albo go usunięto`).toContain(
				wymagany.toLowerCase()
			);
		}
	});

	test("reguła /* ma politykę CSP (docelową albo próbną)", () => {
		expect(
			nazwy("/*").some(czyNaglowekCsp),
			"Reguła /* w public/_headers nie ma Content-Security-Policy (ani wersji -Report-Only) — polityka stoi pod inną ścieżką albo ją usunięto"
		).toBe(true);
	});

	test("żadna inna reguła nie ma nagłówka CSP", () => {
		const innePoCsp = wczytajNaglowki()
			.filter((regula) => regula.sciezka !== "/*")
			.filter((regula) => regula.naglowki.some((naglowek) => czyNaglowekCsp(naglowek.nazwa)))
			.map((regula) => regula.sciezka);
		expect(innePoCsp, `CSP w public/_headers stoi pod regułą inną niż /*: ${innePoCsp.join(", ")} — dotyczyłaby tylko tych ścieżek`).toEqual([]);
	});
});

describe("parsujNaglowki", () => {
	test("przypisuje nagłówek do reguły, pod którą stoi (CSP pod /fonts/* należy do /fonts/*, nie do /*)", () => {
		const tekst = [
			"# komentarz na górze",
			"/*",
			"  X-Frame-Options: DENY",
			"",
			"# komentarz między regułami",
			"/fonts/*",
			"  Cache-Control: public, max-age=604800",
			"  Content-Security-Policy: default-src 'self'; img-src 'self'",
		].join("\n");

		const reguly = parsujNaglowki(tekst);

		expect(reguly).toEqual([
			{ sciezka: "/*", naglowki: [{ nazwa: "X-Frame-Options", wartosc: "DENY" }] },
			{
				sciezka: "/fonts/*",
				naglowki: [
					{ nazwa: "Cache-Control", wartosc: "public, max-age=604800" },
					{ nazwa: "Content-Security-Policy", wartosc: "default-src 'self'; img-src 'self'" },
				],
			},
		]);
	});

	test("komentarz „#” nie jest ani ścieżką, ani nagłówkiem, a wartość może mieć dwukropek", () => {
		const reguly = parsujNaglowki(["# /ukryta/*", "/*", "  # Referrer-Policy: no-referrer", "  Link: <https://example.com/a>; rel=preload"].join("\r\n"));

		expect(reguly).toEqual([{ sciezka: "/*", naglowki: [{ nazwa: "Link", wartosc: "<https://example.com/a>; rel=preload" }] }]);
	});

	test("nagłówek przed pierwszą ścieżką to błąd z numerem linijki", () => {
		expect(() => parsujNaglowki("  X-Frame-Options: DENY")).toThrow(/linijka 1/);
	});
});
