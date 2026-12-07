import { describe, expect, test } from "vitest";
import { odczytajAdres } from "../../astro.config.mjs";

// odczytajAdres() z astro.config.mjs zamienia PUBLIC_R2_URL na adres, z którego config buduje image.remotePatterns.
// Ma przyjąć tylko adres z protokołem http: albo https: i niepustym hostem. Wszystko inne to null — wtedy
// sprawdzZmienneSrodowiskowe() przerywa build komunikatem „PUBLIC_R2_URL ma niepoprawną wartość”.
// http: zostaje dozwolone, bo build testowy używa atrapy R2 pod http://127.0.0.1:4324 (scripts/build-testowy.mjs).

describe("odczytajAdres() z astro.config.mjs", () => {
	test.each([
		{ tekst: "https://pub-abc.r2.dev", protokol: "https:", host: "pub-abc.r2.dev" },
		{ tekst: "http://127.0.0.1:4324", protokol: "http:", host: "127.0.0.1" },
	])("przyjmuje $tekst", ({ tekst, protokol, host }) => {
		const adres = odczytajAdres(tekst);
		expect(adres).toBeInstanceOf(URL);
		expect(adres?.protocol).toBe(protokol);
		expect(adres?.hostname).toBe(host);
	});

	// `new URL()` potrafi sparsować „localhost:4324” i „host:443” (protokół „localhost:” i „host:”, pusty host),
	// więc sam try/catch ich nie odrzuca — bez sprawdzenia protokołu remotePatterns dostałoby pusty host.
	test.each([
		{ opis: "host z portem, bez protokołu", tekst: "localhost:4324" },
		{ opis: "host z portem 443, bez protokołu", tekst: "host:443" },
		{ opis: "inny protokół (ftp)", tekst: "ftp://przyklad.pl" },
		{ opis: "inny protokół (mailto)", tekst: "mailto:a@przyklad.pl" },
		{ opis: "adres bez protokołu, którego URL nie przetworzy", tekst: "pub-abc.r2.dev" },
		{ opis: "pusty tekst", tekst: "" },
		{ opis: "brak wartości", tekst: undefined },
	])("odrzuca: $opis", ({ tekst }) => {
		expect(odczytajAdres(tekst)).toBeNull();
	});
});
