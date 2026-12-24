import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { describe, expect, test } from "vitest";
import PorownanieSuwak from "../../src/components/PorownanieSuwak.astro";

// PorownanieSuwak.astro w obu trybach (suwak z linią i zwykły przełącznik „Pokaż przed”), renderowany
// w izolacji (Container API Astro). Sprawdzamy tylko klasy napisów leżących na zdjęciu, nie zachowanie:
// zasada z konwencji — biały napis na zdjęciu stoi na co najmniej bg-cien/75 (kontrast 7:1 na białym zdjęciu).

function wersja(nazwa: string) {
	return {
		src: `/_astro/${nazwa}.webp`,
		srcset: `/_astro/${nazwa}.webp 1280w`,
		sizes: "100vw",
		szerokosc: 1920,
		wysokosc: 1280,
	};
}

// Domyślnie zdjęcie ma wersję „przed”, opis „Złoty zegarek” i wymiary 1920×1280 (3:2); `przed: null` to zdjęcie
// bez wersji „przed”. Inne wymiary oryginału wybierają inny limit szerokości (klasa lg:max-w-… i sizes).
async function wyrenderuj(
	trybSuwaka: boolean,
	{
		przed = wersja("przed"),
		opis = "Złoty zegarek",
		szerokosc = 1920,
		wysokosc = 1280,
	}: { przed?: ReturnType<typeof wersja> | null; opis?: string; szerokosc?: number; wysokosc?: number } = {}
) {
	const kontener = await AstroContainer.create({ astroConfig: { site: "https://balansbieli.pl" } });
	return kontener.renderToString(PorownanieSuwak, {
		props: {
			po: wersja("po"),
			przed: przed ?? undefined,
			opis,
			szerokoscOryginalu: szerokosc,
			wysokoscOryginalu: wysokosc,
			trybSuwaka,
		},
		request: new Request("https://balansbieli.pl/"),
	});
}

// Elementy, które zaczynają się od tekstu (etykiety, podpowiedź, przycisk): tekst i klasy.
function elementyZTekstem(html: string): { tekst: string; klasy: string }[] {
	return [...html.matchAll(/<(\w+)\s([^>]*)>\s*([^<\s][^<]*?)\s*<\/\1>/g)].map((m) => ({
		tekst: m[3],
		klasy: /class="([^"]*)"/.exec(m[2])?.[1] ?? "",
	}));
}

function klasyElementu(html: string, tekst: string): string {
	const element = elementyZTekstem(html).find((e) => e.tekst === tekst);
	expect(element, `w HTML nie ma elementu z tekstem „${tekst}”`).toBeDefined();
	return element!.klasy;
}

describe("PorownanieSuwak.astro: napisy na zdjęciu stoją na bg-cien/75", () => {
	test("tryb suwaka: etykiety „Przed” i „Po” oraz podpowiedź", async () => {
		const html = await wyrenderuj(true);

		for (const tekst of ["Przed", "Po", "Przesuń linię, żeby porównać"]) {
			expect(klasyElementu(html, tekst), tekst).toContain("bg-cien/75");
		}
	});

	test("tryb przełącznika: przycisk „Pokaż przed”", async () => {
		const html = await wyrenderuj(false);

		expect(klasyElementu(html, "Pokaż przed")).toContain("bg-cien/75");
	});

	test.each([
		["suwaka", true],
		["przełącznika", false],
	])("tryb %s: żaden element z tekstem nie ma nakładki słabszej niż /75", async (_nazwa, trybSuwaka) => {
		const html = await wyrenderuj(trybSuwaka);

		const zNakladka = elementyZTekstem(html).filter((e) => /bg-cien\/\d+/.test(e.klasy));
		expect(zNakladka.length).toBeGreaterThan(0);
		for (const element of zNakladka) {
			expect(element.klasy, element.tekst).not.toContain("bg-cien/70");
			expect(element.klasy, element.tekst).toContain("bg-cien/75");
		}
	});
});

// Struktura HTML w obu trybach: które elementy są na stronie, a których nie ma. Zachowanie w przeglądarce
// (przeciąganie, klawiatura) sprawdzają testy e2e na danych testowych, które mają parę do suwaka —
// dlatego tryb przełącznika sprawdzamy tutaj, na samym HTML-u.

// Wszystkie znaczniki otwierające, np. `<img src="…" alt="">` (komentarze i teksty pomijamy).
function znaczniki(html: string): string[] {
	return html.match(/<[a-z][^>]*>/g) ?? [];
}

function maAtrybut(znacznik: string, atrybut: string): boolean {
	return new RegExp(`\\s${atrybut}(?=[\\s=>])`).test(znacznik);
}

function wartosc(znacznik: string, atrybut: string): string | null {
	return new RegExp(`\\s${atrybut}="([^"]*)"`).exec(znacznik)?.[1] ?? null;
}

// Wartość alt. Pusty alt zapisany w wyrażeniu Astro (`alt={…}`) wychodzi jako goły atrybut `alt` — w HTML-u to też
// pusty tekst, więc zwracamy "". `null` oznacza brak atrybutu (to by było przeoczenie, a nie pusty alt).
function alt(znacznik: string): string | null {
	return wartosc(znacznik, "alt") ?? (maAtrybut(znacznik, "alt") ? "" : null);
}

function zAtrybutem(html: string, atrybut: string): string[] {
	return znaczniki(html).filter((z) => maAtrybut(z, atrybut));
}

function jedenZAtrybutem(html: string, atrybut: string): string {
	const znalezione = zAtrybutem(html, atrybut);
	expect(znalezione, `w HTML ma być dokładnie jeden element z atrybutem ${atrybut}`).toHaveLength(1);
	return znalezione[0];
}

function klasy(znacznik: string): string[] {
	return (wartosc(znacznik, "class") ?? "").split(/\s+/).filter(Boolean);
}

function zdjeciePo(html: string): string | undefined {
	return znaczniki(html).find((z) => z.startsWith("<img") && wartosc(z, "src") === "/_astro/po.webp");
}

describe("PorownanieSuwak.astro: struktura HTML w obu trybach", () => {
	test("tryb przełącznika z „przed”: jeden przycisk „Pokaż przed”, ukryte „przed”, bez elementów suwaka", async () => {
		const html = await wyrenderuj(false);

		expect(html.match(/<button\b/g), "ma być dokładnie jeden <button>").toHaveLength(1);
		const przycisk = jedenZAtrybutem(html, "data-porownanie-przelacznik");
		expect(przycisk.startsWith("<button")).toBe(true);
		expect(wartosc(przycisk, "type")).toBe("button");
		expect(wartosc(przycisk, "aria-pressed")).toBe("false");
		expect(html).toMatch(/<button\b[^>]*>\s*Pokaż przed\s*<\/button>/);

		// „Przed” ma własny opis (ten sam wzór co w podglądzie galerii) i nie jest ukryte przed czytnikiem — do czasu
		// kliknięcia chowa je klasa hidden (display: none), więc czytnik go i tak nie widzi.
		const przed = jedenZAtrybutem(html, "data-porownanie-przed");
		expect(wartosc(przed, "alt")).toBe("Złoty zegarek — przed retuszem");
		expect(maAtrybut(przed, "aria-hidden")).toBe(false);
		expect(klasy(przed)).toContain("hidden");
		expect(klasy(przed)).toContain("object-contain");

		for (const atrybut of ["data-porownanie-suwak", "data-porownanie-linia", "data-porownanie-podpowiedz"]) {
			expect(zAtrybutem(html, atrybut), atrybut).toHaveLength(0);
		}
		const teksty = elementyZTekstem(html).map((e) => e.tekst);
		for (const tekst of ["Przed", "Po", "Przesuń linię, żeby porównać"]) {
			expect(teksty, tekst).not.toContain(tekst);
		}
		expect(html).not.toContain("Przesuń linię, żeby porównać");
	});

	// Trybu przełącznika nie ma na stronie testowej (tam jest suwak), więc tę klasę sprawdzamy tu, na samym HTML-u.
	test("tryb przełącznika: przycisk „Pokaż przed” ma noscript:hidden (bez JavaScriptu nic by nie robił)", async () => {
		const html = await wyrenderuj(false);

		const przycisk = jedenZAtrybutem(html, "data-porownanie-przelacznik");
		expect(klasy(przycisk)).toContain("noscript:hidden");
	});

	test("tryb suwaka z „przed”: suwak z etykietą, bez przycisku, „przed” widoczne", async () => {
		const html = await wyrenderuj(true);

		const suwak = jedenZAtrybutem(html, "data-porownanie-suwak");
		expect(suwak.startsWith("<input")).toBe(true);
		expect(wartosc(suwak, "type")).toBe("range");
		expect(wartosc(suwak, "value")).toBe("50");
		expect(wartosc(suwak, "aria-label")).toBe("Porównaj zdjęcie przed i po retuszu: Złoty zegarek");

		expect(zAtrybutem(html, "data-porownanie-przelacznik")).toHaveLength(0);
		expect(html).not.toContain("<button");

		// Opis niesie ukryty suwak, więc „przed” zostaje ozdobne dla czytnika.
		const przed = jedenZAtrybutem(html, "data-porownanie-przed");
		expect(klasy(przed)).not.toContain("hidden");
		expect(alt(przed)).toBe("");
		expect(wartosc(przed, "aria-hidden")).toBe("true");
	});

	test("tryb przełącznika, pusty opis: alt „przed” to „Zdjęcie przed retuszem”, bez aria-hidden", async () => {
		const html = await wyrenderuj(false, { opis: "" });

		const przed = jedenZAtrybutem(html, "data-porownanie-przed");
		expect(wartosc(przed, "alt")).toBe("Zdjęcie przed retuszem");
		expect(maAtrybut(przed, "aria-hidden")).toBe(false);
		expect(klasy(przed)).toContain("hidden");
	});

	// „Przed” w trybie przełącznika jest schowane do kliknięcia, więc ma niski priorytet i nie konkuruje z „po” (LCP).
	// W trybie suwaka widać je od razu — bez tego atrybutu.
	test.each([
		["suwaka", "bez fetchpriority", true, null],
		["przełącznika", "z fetchpriority low", false, "low"],
	])("tryb %s: „po” ma fetchpriority high, a „przed” jest %s", async (_nazwa, _opis, trybSuwaka, priorytetPrzed) => {
		const html = await wyrenderuj(trybSuwaka);

		expect(wartosc(zdjeciePo(html)!, "fetchpriority")).toBe("high");
		const przed = jedenZAtrybutem(html, "data-porownanie-przed");
		expect(maAtrybut(przed, "fetchpriority")).toBe(priorytetPrzed !== null);
		expect(wartosc(przed, "fetchpriority")).toBe(priorytetPrzed);
	});

	// Skrypt przełącznika dokłada zasłoniętemu „po” aria-hidden po tym atrybucie. Samego przełączania nie sprawdza
	// żaden test w przeglądarce (build testowy ma zawsze parę do suwaka), więc tu pilnujemy tylko stanu początkowego.
	test.each([
		["suwaka", true],
		["przełącznika", false],
	])("tryb %s: zdjęcie „po” ma data-porownanie-po i na początku nie jest ukryte przed czytnikiem", async (_nazwa, trybSuwaka) => {
		const html = await wyrenderuj(trybSuwaka);

		const po = zdjeciePo(html);
		expect(po, "zdjęcie „po” ma być na stronie").toBeDefined();
		expect(maAtrybut(po!, "data-porownanie-po")).toBe(true);
		expect(maAtrybut(po!, "aria-hidden")).toBe(false);
		expect(zAtrybutem(html, "data-porownanie-po"), "dokładnie jedno zdjęcie z data-porownanie-po").toHaveLength(1);
	});

	test.each([
		["suwaka", true],
		["przełącznika", false],
	])("tryb %s bez „przed”: tylko zdjęcie „po”, bez „przed”, suwaka i przycisku", async (_nazwa, trybSuwaka) => {
		const html = await wyrenderuj(trybSuwaka, { przed: null });

		for (const atrybut of ["data-porownanie-przed", "data-porownanie-suwak", "data-porownanie-przelacznik"]) {
			expect(zAtrybutem(html, atrybut), atrybut).toHaveLength(0);
		}
		expect(zdjeciePo(html), "zdjęcie „po” ma być na stronie").toBeDefined();
	});

	test.each([
		["", "Zdjęcie po retuszu"],
		["Złoty zegarek", "Złoty zegarek"],
	])("opis „%s” → alt zdjęcia „po”: „%s”", async (opis, oczekiwanyAlt) => {
		const html = await wyrenderuj(false, { opis });

		const po = zdjeciePo(html);
		expect(po, "zdjęcie „po” ma być na stronie").toBeDefined();
		expect(wartosc(po!, "alt")).toBe(oczekiwanyAlt);
	});
});

// Limit szerokości od lg (klasa lg:max-w-… na kontenerze) i `sizes` zdjęcia „po” liczą to samo: wolna wysokość ekranu
// (100dvh − 18rem) × proporcja wpisu, nie mniej niż minimum wpisu. `sizes` ma do tego uwzględniać pasek boczny:
// od lg kolumna ma najwyżej 100vw − 18rem (body lg:pl-64 = 16rem, Container px-4 = 2rem).
describe("PorownanieSuwak.astro: limit szerokości w klasie i w sizes", () => {
	const LICZBA = "(\\d+(?:\\.\\d+)?)";
	// lg:max-w-[max(24rem,calc((100dvh-18rem)*1.5))] albo, dla 1:1, lg:max-w-[max(24rem,calc(100dvh-18rem))] (mnożnik 1).
	const KLASA_LIMITU = new RegExp(`^lg:max-w-\\[max\\(${LICZBA}rem,calc\\(\\(?100dvh-18rem\\)?(?:\\*${LICZBA})?\\)\\)\\]$`);
	const SIZES_OD_LG = new RegExp(
		`^\\(min-width: 64rem\\) min\\(58rem, calc\\(100vw - 18rem\\), max\\(${LICZBA}rem, calc\\(\\(100dvh - 18rem\\) \\* ${LICZBA}\\)\\)\\), `
	);

	// Minimum (rem) i mnożnik z klasy limitu na kontenerze oraz z `sizes` zdjęcia „po”.
	async function limity(szerokosc: number, wysokosc: number) {
		const html = await wyrenderuj(true, { szerokosc, wysokosc });

		const kontener = jedenZAtrybutem(html, "data-porownanie");
		const klasaLimitu = klasy(kontener).filter((k) => k.startsWith("lg:max-w-"));
		expect(klasaLimitu, "kontener ma mieć dokładnie jedną klasę lg:max-w-…").toHaveLength(1);
		const wKlasie = KLASA_LIMITU.exec(klasaLimitu[0]);
		expect(wKlasie, `klasa „${klasaLimitu[0]}” nie pasuje do wzorca limitu`).not.toBeNull();

		const sizes = wartosc(zdjeciePo(html)!, "sizes") ?? "";
		const wSizes = SIZES_OD_LG.exec(sizes);
		expect(wSizes, `sizes „${sizes}” nie pasuje do wzorca od lg`).not.toBeNull();

		return {
			klasa: { minimum: Number(wKlasie![1]), mnoznik: Number(wKlasie![2] ?? 1) },
			wSizes: { minimum: Number(wSizes![1]), mnoznik: Number(wSizes![2]) },
		};
	}

	test.each([
		["16:9", 1920, 1080, 24, 1.778],
		["3:2", 1920, 1280, 24, 1.5],
		["4:3", 1600, 1200, 24, 1.333],
		["5:4", 1500, 1200, 24, 1.25],
		["1:1", 1200, 1200, 24, 1],
		["4:5", 1200, 1500, 20, 0.8],
		["2:3", 1200, 1800, 18, 0.667],
		["1:2", 1000, 2000, 16, 0.5],
		["1:3", 1000, 3000, 10, 0.333],
	])("proporcja %s: minimum i mnożnik w klasie są takie same jak w sizes", async (_nazwa, szerokosc, wysokosc, minimum, mnoznik) => {
		const wynik = await limity(szerokosc, wysokosc);

		expect(wynik.klasa, "klasa lg:max-w-… dla tej proporcji").toEqual({ minimum, mnoznik });
		expect(wynik.wSizes, "sizes od lg dla tej proporcji").toEqual(wynik.klasa);
	});

	test("sizes od lg odejmuje pasek boczny (calc(100vw - 18rem)), a poniżej lg zostają dawne wpisy", async () => {
		const html = await wyrenderuj(true);

		const sizes = wartosc(zdjeciePo(html)!, "sizes") ?? "";
		expect(sizes).toContain("calc(100vw - 18rem)");
		expect(sizes).toMatch(/, \(min-width: 60rem\) 58rem, calc\(100vw - 2rem\)$/);
	});

	// Luz przy wyborze wpisu to 0,5% (nie 2%): proporcja 1,47 jest już wyraźnie węższa niż 3:2 (1,5), więc dostaje 4:3.
	// Prawdziwa para do suwaka (4357×2905 = 1,4998) i para z danych testowych (3:2) mają dostać wpis 3:2.
	test.each([
		["1,47", 1470, 1000, 1.333],
		["4357×2905 (1,4998)", 4357, 2905, 1.5],
		["3:2 (dane testowe)", 1500, 1000, 1.5],
	])("proporcja %s dostaje wpis z mnożnikiem %s", async (_nazwa, szerokosc, wysokosc, mnoznik) => {
		const wynik = await limity(szerokosc, wysokosc);

		expect(wynik.klasa.mnoznik).toBe(mnoznik);
		expect(wynik.wSizes.mnoznik).toBe(mnoznik);
	});
});
