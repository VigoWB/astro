import { readFileSync } from "node:fs";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import sharp from "sharp";
import { describe, expect, test } from "vitest";
import Schema from "../../src/components/Schema.astro";
import SEO from "../../src/components/SEO.astro";

// Komponenty z <head> renderowane w izolacji (Container API Astro).
// Domena w kontenerze (`site`) jest celowo inna niż produkcyjna: gdyby ktoś wpisał w komponencie na sztywno
// https://balansbieli.pl zamiast Astro.site, adresy w testach przestałyby się zgadzać. Domena produkcyjna
// jest wpisana tylko w astro.config.mjs (sprawdza ją tests/sitemapa.spec.ts).
const DOMENA = "https://domena-testu.example";
// Domena, spod której przychodzi zapytanie w teście „adres z Astro.site, a nie z Astro.url”.
const INNA_DOMENA = "https://inna-domena.example";

async function wyrenderuj(komponent: Parameters<AstroContainer["renderToString"]>[0], props: Record<string, unknown>, adres: string) {
	const kontener = await AstroContainer.create({ astroConfig: { site: DOMENA } });
	return kontener.renderToString(komponent, { props, request: new Request(adres) });
}

function daneJsonLd(html: string): Record<string, unknown>[] {
	return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

// Atrybuty każdego znacznika <meta …> albo <link …> jako obiekt { nazwaAtrybutu: wartość }. Dzięki temu sprawdzenia
// nie zależą od kolejności atrybutów w komponencie (SEO.astro może ją zmienić, a znacznik dalej będzie poprawny).
// Ograniczenie: wartości są w postaci z HTML-a, bez zdekodowanych encji (Astro zapisuje & < > " ' jako &amp; &lt; &gt; &quot; &#39;),
// więc opisy i tytuły używane w tych testach nie mogą zawierać tych pięciu znaków — porównanie byłoby fałszywie czerwone.
function znaczniki(html: string, nazwa: "meta" | "link"): Record<string, string>[] {
	return [...html.matchAll(new RegExp(`<${nazwa}\\s+([^>]*?)\\s*/?>`, "g"))].map(([, atrybuty]) =>
		Object.fromEntries([...atrybuty.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, klucz, wartosc]) => [klucz, wartosc]))
	);
}

/** Wartość `content` jedynego znacznika <meta> o danym `name` albo `property` (brak albo dwa takie znaczniki to błąd). */
function trescMeta(html: string, klucz: "name" | "property", nazwa: string): string {
	const trafienia = znaczniki(html, "meta").filter((znacznik) => znacznik[klucz] === nazwa);
	expect(trafienia, `Ma być dokładnie jeden znacznik <meta ${klucz}="${nazwa}">`).toHaveLength(1);
	return trafienia[0].content;
}

/** Adres z jedynego znacznika <link rel="canonical">. */
function adresKanoniczny(html: string): string {
	const trafienia = znaczniki(html, "link").filter((znacznik) => znacznik.rel === "canonical");
	expect(trafienia, 'Ma być dokładnie jeden znacznik <link rel="canonical">').toHaveLength(1);
	return trafienia[0].href;
}

/** Kolor tokenu `--color-<nazwa>` z src/styles/global.css, małymi literami. */
function kolorTokenu(nazwa: string): string {
	const css = readFileSync(new URL("../../src/styles/global.css", import.meta.url), "utf8");
	const token = css.match(new RegExp(`--color-${nazwa}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`));
	expect(
		token,
		`Nie znalazłem tokenu --color-${nazwa} w src/styles/global.css (oczekuję zapisu \`--color-${nazwa}: #rrggbb;\`) — popraw wyrażenie w tym teście`
	).not.toBeNull();
	return token![1].toLowerCase();
}

describe("SEO.astro", () => {
	test("noindex tylko na stronie-szkicu (bezIndeksowania)", async () => {
		const szkic = await wyrenderuj(SEO, { title: "T", description: "O", bezIndeksowania: true }, `${DOMENA}/oferta/`);
		const zwykla = await wyrenderuj(SEO, { title: "T", description: "O" }, `${DOMENA}/galeria/`);
		expect(szkic).toMatch(/<meta name="robots" content="noindex"/);
		expect(zwykla).not.toContain("noindex");
	});

	test("adres kanoniczny i obrazek Open Graph to pełne adresy w domenie strony", async () => {
		const html = await wyrenderuj(SEO, { title: "T", description: "O" }, `${DOMENA}/galeria/`);
		expect(html).toContain(`<link rel="canonical" href="${DOMENA}/galeria/"`);
		expect(html).toContain(`content="${DOMENA}/og-default.jpg"`);
	});

	// Zapytanie idzie spod innej domeny niż `site`, więc test odróżnia Astro.site od Astro.url (domena z zapytania)
	// i od domeny wpisanej w komponencie na sztywno (AGENTS.md, pułapka 2: adresy absolutne przez Astro.site).
	test("adres kanoniczny i obrazek Open Graph mają domenę z Astro.site, nie z adresu zapytania", async () => {
		const html = await wyrenderuj(SEO, { title: "T", description: "O" }, `${INNA_DOMENA}/galeria/`);
		expect(adresKanoniczny(html)).toBe(`${DOMENA}/galeria/`);
		expect(trescMeta(html, "property", "og:url")).toBe(`${DOMENA}/galeria/`);
		expect(trescMeta(html, "property", "og:image")).toBe(`${DOMENA}/og-default.jpg`);
		expect(trescMeta(html, "name", "twitter:image")).toBe(`${DOMENA}/og-default.jpg`);
		expect(html).not.toContain(INNA_DOMENA);
		expect(html).not.toContain("balansbieli.pl");
	});

	test("język Open Graph to pl_PL, a karta Twittera pokazuje duży obrazek", async () => {
		const html = await wyrenderuj(SEO, { title: "T", description: "O" }, `${DOMENA}/galeria/`);
		expect(trescMeta(html, "property", "og:locale")).toBe("pl_PL");
		expect(trescMeta(html, "name", "twitter:card")).toBe("summary_large_image");
	});

	test("meta description to dokładnie opis przekazany do komponentu", async () => {
		const opis = "Retusz zdjęć produktowych: czyste tło, wierne kolory i szczegóły.";
		const html = await wyrenderuj(SEO, { title: "T", description: opis }, `${DOMENA}/galeria/`);
		expect(trescMeta(html, "name", "description")).toBe(opis);
	});

	test("og:url jest równy adresowi kanonicznemu — na zwykłej stronie i z przekazanym canonicalURL", async () => {
		const zwykla = await wyrenderuj(SEO, { title: "T", description: "O" }, `${DOMENA}/galeria/`);
		expect(trescMeta(zwykla, "property", "og:url")).toBe(adresKanoniczny(zwykla));

		const zWlasnym = await wyrenderuj(
			SEO,
			{ title: "T", description: "O", canonicalURL: "/inna-strona/" },
			`${DOMENA}/galeria/`
		);
		// Własny adres wygrywa z adresem bieżącej strony (inaczej test nie sprawdzałby propa)…
		expect(adresKanoniczny(zWlasnym)).toBe(`${DOMENA}/inna-strona/`);
		// …a og:url idzie za nim.
		expect(trescMeta(zWlasnym, "property", "og:url")).toBe(adresKanoniczny(zWlasnym));
	});

	test("theme-color to kolor tła strony: taki sam jak token --color-paper w global.css", async () => {
		const paper = kolorTokenu("paper");
		const html = await wyrenderuj(SEO, { title: "T", description: "O" }, `${DOMENA}/galeria/`);
		expect(
			trescMeta(html, "name", "theme-color").toLowerCase(),
			"theme-color w SEO.astro nie zgadza się z tokenem --color-paper z global.css — kolor tła wpisany na sztywno w SEO.astro musi iść za tokenem (przepis „Zmiana kolorów” w .claude/rules/przepisy.md)"
		).toBe(paper);
	});

	test("og:image:width i og:image:height to prawdziwe wymiary pliku z og:image, a opis obrazka jest niepusty i taki sam w Open Graph i Twitterze", async () => {
		const html = await wyrenderuj(SEO, { title: "T", description: "O" }, `${DOMENA}/galeria/`);

		// Plik leży w public/ pod ścieżką z adresu og:image (adres ma być w domenie strony).
		const adres = new URL(trescMeta(html, "property", "og:image"));
		expect(adres.origin).toBe(DOMENA);
		const plik = new URL(`../../public${adres.pathname}`, import.meta.url);
		const { width, height } = await sharp(readFileSync(plik)).metadata();

		expect(
			Number(trescMeta(html, "property", "og:image:width")),
			"og:image:width w SEO.astro nie zgadza się z szerokością pliku z og:image (public/) — popraw OBRAZEK_OG w SEO.astro albo plik"
		).toBe(width);
		expect(
			Number(trescMeta(html, "property", "og:image:height")),
			"og:image:height w SEO.astro nie zgadza się z wysokością pliku z og:image (public/) — popraw OBRAZEK_OG w SEO.astro albo plik"
		).toBe(height);

		const opisOg = trescMeta(html, "property", "og:image:alt");
		expect(opisOg.trim(), "og:image:alt ma być niepusty").not.toBe("");
		expect(trescMeta(html, "name", "twitter:image:alt"), "twitter:image:alt ma być taki sam jak og:image:alt").toBe(opisOg);
		expect(trescMeta(html, "name", "twitter:image"), "twitter:image ma wskazywać ten sam plik co og:image").toBe(adres.toString());
	});
});

// Pliki z public/ nie widzą tokenów z global.css, więc kolory są w nich wpisane na sztywno — po zmianie tokenu trzeba je
// przepisać ręcznie.
describe("kolory wpisane na sztywno poza global.css", () => {
	const PRZEPIS = "kolor wpisany na sztywno musi iść za tokenem z global.css (przepis „Zmiana kolorów” w .claude/rules/przepisy.md)";
	const czytajPublic = (nazwa: string) => readFileSync(new URL(`../../public/${nazwa}`, import.meta.url), "utf8");
	const offline = () => czytajPublic("offline.css").replace(/\/\*[\s\S]*?\*\//g, "");

	// Wszystkie kolory #… z offline.css. Nowy kolor w tym pliku = nowy wiersz tutaj.
	const KOLORY_OFFLINE = [
		{ selektor: "body", wlasciwosc: "background", token: "paper" },
		{ selektor: "body", wlasciwosc: "color", token: "ink" },
		{ selektor: "h1", wlasciwosc: "color", token: "ink" },
		{ selektor: "a", wlasciwosc: "color", token: "ink" },
		{ selektor: "p", wlasciwosc: "color", token: "muted" },
	];

	/** Wartości właściwości z reguł CSS o dokładnie takim selektorze („a” to nie „a:hover”), małymi literami. */
	function wartosci(css: string, selektor: string, wlasciwosc: string): string[] {
		return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
			.filter(([, selektory]) => selektory.split(",").some((s) => s.trim() === selektor))
			.flatMap(([, , blok]) => blok.split(";").map((deklaracja) => deklaracja.split(":")))
			.filter(([nazwa]) => nazwa.trim() === wlasciwosc)
			.map(([, ...wartosc]) => wartosc.join(":").trim().toLowerCase());
	}

	test("manifest.webmanifest: theme_color i background_color to kolor tła (paper)", () => {
		const manifest = JSON.parse(czytajPublic("manifest.webmanifest")) as Record<string, string | undefined>;
		for (const pole of ["theme_color", "background_color"]) {
			expect.soft(manifest[pole]?.toLowerCase(), `public/manifest.webmanifest, ${pole}: ${PRZEPIS}`).toBe(kolorTokenu("paper"));
		}
	});

	test.each(KOLORY_OFFLINE)("offline.css: „$wlasciwosc” w „$selektor” to token $token", ({ selektor, wlasciwosc, token }) => {
		expect(wartosci(offline(), selektor, wlasciwosc), `public/offline.css, ${selektor} { ${wlasciwosc} }: ${PRZEPIS}`).toEqual([kolorTokenu(token)]);
	});

	test("offline.css: kolorów #… jest tyle, ile sprawdza ten test", () => {
		expect(
			offline().match(/#[0-9a-fA-F]{3,8}(?![\w-])/g),
			`public/offline.css ma inną liczbę kolorów #… niż lista KOLORY_OFFLINE w tym teście — nowy kolor to nowy wiersz na liście; ${PRZEPIS}`
		).toHaveLength(KOLORY_OFFLINE.length);
	});
});

describe("Schema.astro", () => {
	test("zdjęcia w ImageGallery mają autora i stronę licencji, ale bez pola license (decyzja 30.09)", async () => {
		const html = await wyrenderuj(
			Schema,
			{ zdjecia: [{ po: { src: "/_astro/zegarek.webp", width: 1920, height: 1280 }, opis: "Złoty zegarek" }] },
			`${DOMENA}/galeria/`
		);
		const galeria = daneJsonLd(html).find((dane) => dane["@type"] === "ImageGallery") as { image: Record<string, unknown>[] };
		expect(galeria).toBeDefined();
		const [obraz] = galeria.image;
		expect(obraz).toMatchObject({
			"@type": "ImageObject",
			contentUrl: `${DOMENA}/_astro/zegarek.webp`,
			name: "Złoty zegarek",
			acquireLicensePage: `${DOMENA}/kontakt/`,
		});
		expect(obraz).toHaveProperty("creditText");
		expect(obraz).not.toHaveProperty("license");
	});

	// Zapytanie idzie spod innej domeny niż `site`, więc test odróżnia Astro.site od Astro.url (domena z zapytania)
	// i od domeny wpisanej w komponencie na sztywno (AGENTS.md, pułapka 2: adresy absolutne przez Astro.site).
	// Wszystkie pola z pełnym adresem naraz: osoba, firma, WebSite, galeria, zdjęcie i okruszki.
	test("pełne adresy w JSON-LD mają domenę z Astro.site, a domeny z adresu zapytania nie ma nigdzie w HTML", async () => {
		const html = await wyrenderuj(
			Schema,
			{
				zdjecia: [{ po: { src: "/_astro/zegarek.webp", width: 1920, height: 1280 }, opis: "Złoty zegarek" }],
				breadcrumbs: [
					{ name: "Strona główna", url: "/" },
					{ name: "Galeria", url: "/galeria/" },
				],
			},
			`${INNA_DOMENA}/galeria/`
		);
		const dane = daneJsonLd(html);
		expect(dane.map((d) => d["@type"])).toEqual(["Person", "ProfessionalService", "WebSite", "ImageGallery", "BreadcrumbList"]);
		const [osoba, firma, strona, galeria, okruszki] = dane as Record<string, any>[];

		// Adresy, które komponent składa z Astro.site: oczekiwane wartości wpisane z ręki.
		expect(osoba.url).toBe(`${DOMENA}/`);
		expect(firma.url).toBe(`${DOMENA}/`);
		expect(strona.url).toBe(`${DOMENA}/`);
		expect(galeria.url).toBe(`${DOMENA}/galeria/`);
		expect(galeria.image[0].contentUrl).toBe(`${DOMENA}/_astro/zegarek.webp`);
		expect(galeria.image[0].acquireLicensePage).toBe(`${DOMENA}/kontakt/`);
		expect(okruszki.itemListElement.map((pozycja: { item: string }) => pozycja.item)).toEqual([`${DOMENA}/`, `${DOMENA}/galeria/`]);
		// Zdjęcie profilowe: adres pliku z /_astro/ (nazwa zależy od buildu), ale w domenie strony.
		expect(osoba.image).toMatch(new RegExp(`^${DOMENA.replace(/\./g, "\\.")}/`));
		expect(firma.image).toBe(osoba.image);

		// Nic nie umknęło z listy powyżej: każdy pełny adres w danych (poza @context i sameAs — to adresy cudze) jest w domenie strony.
		const adresy: string[] = [];
		const zbierz = (wartosc: unknown, klucz = ""): void => {
			if (klucz === "@context" || klucz === "sameAs") return;
			if (typeof wartosc === "string" && /^https?:\/\//.test(wartosc)) adresy.push(wartosc);
			else if (Array.isArray(wartosc)) for (const element of wartosc) zbierz(element, klucz);
			else if (wartosc && typeof wartosc === "object") for (const [k, v] of Object.entries(wartosc)) zbierz(v, k);
		};
		zbierz(dane);
		expect(adresy.length, "test nie znalazł adresów w JSON-LD — popraw zbierz()").toBeGreaterThanOrEqual(10);
		expect(adresy.filter((adres) => !adres.startsWith(`${DOMENA}/`))).toEqual([]);

		expect(html).not.toContain(INNA_DOMENA);
		expect(html).not.toContain("https://balansbieli.pl");
	});

	test("tekst z \"</script>\" w opisie zdjęcia nie zamyka znacznika, a po JSON.parse zostaje bez zmian", async () => {
		const grozny = "</script><script>alert(1)</script>";
		const html = await wyrenderuj(
			Schema,
			{ zdjecia: [{ po: { src: "/_astro/zegarek.webp", width: 1920, height: 1280 }, opis: grozny }] },
			`${DOMENA}/galeria/`
		);
		const otwarcia = html.match(/<script type="application\/ld\+json">/g) ?? [];
		const zamkniecia = html.match(/<\/script/gi) ?? [];
		// Każdy znacznik ma dokładnie jedno zamknięcie — to, które napisał komponent, a nie dane.
		expect(otwarcia).toHaveLength(4);
		expect(zamkniecia).toHaveLength(otwarcia.length);
		expect(html).not.toContain("<script>alert(1)");
		const galeria = daneJsonLd(html).find((dane) => dane["@type"] === "ImageGallery") as { image: Record<string, unknown>[] };
		expect(galeria.image[0].name).toBe(grozny);
	});

	test("bez zdjęć nie ma ImageGallery, a Person, firma i WebSite są zawsze", async () => {
		const html = await wyrenderuj(Schema, {}, `${DOMENA}/`);
		const typy = daneJsonLd(html).map((dane) => dane["@type"]);
		expect(typy).toEqual(["Person", "ProfessionalService", "WebSite"]);
	});

	test("ImageObject ma wymiary zdjęcia, gdy są znane, a bez wymiarów nie ma pól width i height", async () => {
		const html = await wyrenderuj(
			Schema,
			{
				zdjecia: [
					{ po: { src: "/_astro/z-wymiarami.webp", width: 1920, height: 1280 }, opis: "Z wymiarami" },
					{ po: { src: "/_astro/bez-wymiarow.webp" }, opis: "Bez wymiarów" },
				],
			},
			`${DOMENA}/galeria/`
		);
		const galeria = daneJsonLd(html).find((dane) => dane["@type"] === "ImageGallery") as { image: Record<string, unknown>[] };
		const [zWymiarami, bezWymiarow] = galeria.image;
		expect(zWymiarami).toMatchObject({ width: 1920, height: 1280 });
		expect(bezWymiarow).not.toHaveProperty("width");
		expect(bezWymiarow).not.toHaveProperty("height");
	});

	test("BreadcrumbList: pozycje numerowane od 1, nazwy z propsów, adresy pełne w domenie strony", async () => {
		const html = await wyrenderuj(
			Schema,
			{
				breadcrumbs: [
					{ name: "Strona główna", url: "/" },
					{ name: "Galeria", url: "/galeria/" },
				],
			},
			`${DOMENA}/galeria/`
		);
		const lista = daneJsonLd(html).find((dane) => dane["@type"] === "BreadcrumbList") as { itemListElement: Record<string, unknown>[] };
		expect(lista, "Brak BreadcrumbList w danych strukturalnych").toBeDefined();
		expect(lista.itemListElement).toHaveLength(2);
		// toMatchObject na tablicy sprawdza też kolejność pozycji.
		expect(lista.itemListElement).toMatchObject([
			{ "@type": "ListItem", position: 1, name: "Strona główna", item: `${DOMENA}/` },
			{ "@type": "ListItem", position: 2, name: "Galeria", item: `${DOMENA}/galeria/` },
		]);
	});

	test("BreadcrumbList od 2 pozycji: jedna pozycja i pusta tablica nie dają listy, a Person, firma i WebSite zostają", async () => {
		// Google wymaga co najmniej dwóch pozycji (jedna zdarza się na stronie głównej i w ArticleLayout bez tytułu).
		for (const breadcrumbs of [[{ name: "Strona główna", url: "/" }], []]) {
			const html = await wyrenderuj(Schema, { breadcrumbs }, `${DOMENA}/`);
			const typy = daneJsonLd(html).map((dane) => dane["@type"]);
			expect(typy, `Lista breadcrumbs o długości ${breadcrumbs.length} nie może dać BreadcrumbList`).not.toContain("BreadcrumbList");
			expect(typy).toEqual(expect.arrayContaining(["Person", "ProfessionalService", "WebSite"]));
		}
	});
});
