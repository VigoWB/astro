import { describe, expect, test, vi } from "vitest";
import { ostrzezenieOLimicieWyroznionych } from "../../scripts/sync-images-funkcje.mjs";
import type { Zdjecie } from "../../src/lib/galeria";
import { proporcjeZgodne, wybierzBohatera, wybierzWyroznione } from "../../src/lib/stronaGlowna";

// Wybór zdjęć na stronę główną (src/lib/stronaGlowna.ts): para do suwaka na pierwszym ekranie
// i sekcja „Wybrane prace”. Dane podstawiamy w teście, bez galeria.json i bez astro:assets.
// Ostrzeżenia idą przez console.warn (restoreMocks w vitest.config.ts przywraca go po każdym teście).

type Wymiary = { szerokosc: number; wysokosc: number };

interface Opcje {
	nazwa?: string;
	/** Wymiary „po” (oryginał z R2). */
	po?: Wymiary;
	/** Wymiary „przed” z lightboxa; bez tego zdjęcie nie ma wersji „przed”. */
	przed?: Wymiary;
	opis?: string;
	kategoria?: string[];
	wyroznione?: boolean;
	paraSuwaka?: boolean;
}

function wersja(nazwa: string, { szerokosc, wysokosc }: Wymiary) {
	return {
		src: `/_astro/${nazwa}.webp`,
		srcset: `/_astro/${nazwa}.webp ${szerokosc}w`,
		sizes: "100vw",
		szerokosc,
		wysokosc,
	};
}

function zdjecie({
	nazwa = "zdjecie",
	po = { szerokosc: 1500, wysokosc: 1000 },
	przed,
	opis = "",
	kategoria = [],
	wyroznione = false,
	paraSuwaka = false,
}: Opcje = {}): Zdjecie {
	return {
		po: { src: `https://r2.test/zdjecia/${nazwa}.jpg`, width: po.szerokosc, height: po.wysokosc },
		lightbox: {
			po: wersja(`${nazwa}-po`, po),
			...(przed ? { przed: wersja(`${nazwa}-przed`, przed) } : {}),
		},
		opis,
		kategoria,
		wyroznione,
		paraSuwaka,
		najlepsze: false, // pole typu Zdjecie; strona główna go nie używa
		exif: { iso: null, przyslona: null, ogniskowa: null, czasNaswietlania: null, dataWykonania: null, make: null, model: null, lensModel: null },
	};
}

// Lista zdjęć o nazwach z0, z1, … — wygodna do sprawdzania kolejności.
function lista(ile: number, opcje: (indeks: number) => Opcje = () => ({})): Zdjecie[] {
	return Array.from({ length: ile }, (_, i) => zdjecie({ nazwa: `z${i}`, ...opcje(i) }));
}

const nazwy = (zdjecia: Zdjecie[]) => zdjecia.map((z) => z.po.src.split("/").pop()?.replace(/\.jpg$/, ""));

function podgladOstrzezen() {
	return vi.spyOn(console, "warn").mockImplementation(() => {});
}

describe("proporcjeZgodne", () => {
	test("brak „przed” → false", () => {
		expect(proporcjeZgodne(zdjecie())).toBe(false);
	});

	test("identyczne proporcje → true", () => {
		const para = zdjecie({ po: { szerokosc: 1500, wysokosc: 1000 }, przed: { szerokosc: 3000, wysokosc: 2000 } });
		expect(proporcjeZgodne(para)).toBe(true);
	});

	// Granicę 2% sprawdzamy 1,9% i 2,1%, nie dokładnie 2,0%: przy liczbach zmiennoprzecinkowych
	// 1 − 0,98 daje 0,020000000000000018, więc wynik dla 2,0% zależałby od zaokrąglenia, a nie od logiki.
	test.each([
		["„przed” szersze o 1,9%", 1019],
		["„przed” węższe o 1,9%", 981],
	])("%s → true", (_opis, szerokoscPrzed) => {
		const para = zdjecie({ po: { szerokosc: 1000, wysokosc: 1000 }, przed: { szerokosc: szerokoscPrzed, wysokosc: 1000 } });
		expect(proporcjeZgodne(para)).toBe(true);
	});

	test.each([
		["„przed” szersze o 2,1%", 1021],
		["„przed” węższe o 2,1%", 979],
	])("%s → false", (_opis, szerokoscPrzed) => {
		const para = zdjecie({ po: { szerokosc: 1000, wysokosc: 1000 }, przed: { szerokosc: szerokoscPrzed, wysokosc: 1000 } });
		expect(proporcjeZgodne(para)).toBe(false);
	});
});

describe("wybierzBohatera", () => {
	const zgodnePrzed = { szerokosc: 3000, wysokosc: 2000 };

	test("pusta lista → null, bez ostrzeżeń", () => {
		const ostrzezenia = podgladOstrzezen();

		expect(wybierzBohatera([])).toBeNull();
		expect(ostrzezenia).not.toHaveBeenCalled();
	});

	test("para z paraSuwaka i zgodnymi proporcjami → ta para, tryb suwaka, bez ostrzeżeń", () => {
		const ostrzezenia = podgladOstrzezen();
		const para = zdjecie({ nazwa: "para", przed: zgodnePrzed, paraSuwaka: true });

		const wynik = wybierzBohatera([zdjecie({ nazwa: "inne" }), para]);

		expect(wynik).toEqual({ zdjecie: para, trybSuwaka: true });
		expect(wynik?.zdjecie).toBe(para);
		expect(ostrzezenia).not.toHaveBeenCalled();
	});

	test("dwie pary z paraSuwaka → pierwsza z listy i ostrzeżenie o „2 zdjęć”", () => {
		const ostrzezenia = podgladOstrzezen();
		const pierwsza = zdjecie({ nazwa: "pierwsza", przed: zgodnePrzed, paraSuwaka: true });
		const druga = zdjecie({ nazwa: "druga", przed: zgodnePrzed, paraSuwaka: true });

		const wynik = wybierzBohatera([pierwsza, druga]);

		expect(wynik?.zdjecie).toBe(pierwsza);
		expect(wynik?.trybSuwaka).toBe(true);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain("2 zdjęć");
	});

	test("para z innymi proporcjami → bez suwaka i ostrzeżenie o „inne proporcje”", () => {
		const ostrzezenia = podgladOstrzezen();
		const para = zdjecie({ przed: { szerokosc: 2000, wysokosc: 2000 }, paraSuwaka: true });

		const wynik = wybierzBohatera([para]);

		expect(wynik).toEqual({ zdjecie: para, trybSuwaka: false });
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain("inne proporcje");
	});

	test('para bez „przed” → bez suwaka, ostrzeżenie o braku wersji "przed" i bez „inne proporcje”', () => {
		const ostrzezenia = podgladOstrzezen();
		const para = zdjecie({ paraSuwaka: true });

		const wynik = wybierzBohatera([para]);

		expect(wynik).toEqual({ zdjecie: para, trybSuwaka: false });
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		const komunikat = ostrzezenia.mock.calls[0][0];
		expect(komunikat).toContain('nie ma wersji "przed"');
		expect(komunikat).not.toContain("inne proporcje");
	});

	test("para bez „przed”: komunikat podaje opis zdjęcia, a bez opisu jego adres", () => {
		const ostrzezenia = podgladOstrzezen();

		wybierzBohatera([zdjecie({ opis: "Złoty zegarek", paraSuwaka: true })]);
		wybierzBohatera([zdjecie({ nazwa: "bez-opisu", paraSuwaka: true })]);

		expect(ostrzezenia.mock.calls[0][0]).toBe(
			'index: zdjęcie oznaczone jako "paraSuwaka" (Złoty zegarek) nie ma wersji "przed" — na pierwszym ekranie jest samo zdjęcie, bez suwaka i bez przełącznika. Dodaj plik "przed" do tej pary (npm run sync-images) albo oznacz inną parę (npm run sync-images -- --wyroznij).'
		);
		expect(ostrzezenia.mock.calls[1][0]).toContain("(https://r2.test/zdjecia/bez-opisu.jpg)");
	});

	// Brak paraSuwaka: zastępczo najpierw wyróżnione z „przed”, potem dowolne z „przed”,
	// potem pierwsze wyróżnione, na końcu pierwsze z listy. Zawsze bez suwaka.
	test("brak paraSuwaka: wyróżnione bez „przed” stoi przed wyróżnionym z „przed” → wybrane wyróżnione z „przed”", () => {
		const ostrzezenia = podgladOstrzezen();
		const bezPrzed = zdjecie({ nazwa: "bez-przed", wyroznione: true });
		const zPrzed = zdjecie({ nazwa: "z-przed", przed: zgodnePrzed, wyroznione: true });

		const wynik = wybierzBohatera([bezPrzed, zPrzed]);

		expect(wynik).toEqual({ zdjecie: zPrzed, trybSuwaka: false });
		expect(wynik?.zdjecie).toBe(zPrzed);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		const komunikat = ostrzezenia.mock.calls[0][0];
		expect(komunikat).toContain('z przełącznikiem "Pokaż przed"');
		expect(komunikat).not.toContain('bez wersji "przed"');
	});

	test("brak paraSuwaka: wyróżnione z „przed” wygrywa z niewyróżnionym z „przed”, choć stoi dalej na liście", () => {
		podgladOstrzezen();
		const zwykleZPrzed = zdjecie({ nazwa: "zwykle-z-przed", przed: zgodnePrzed });
		const wyrozniona = zdjecie({ nazwa: "wyrozniona", przed: zgodnePrzed, wyroznione: true });

		const wynik = wybierzBohatera([zwykleZPrzed, wyrozniona]);

		expect(wynik?.zdjecie).toBe(wyrozniona);
		expect(wynik?.trybSuwaka).toBe(false);
	});

	test("brak paraSuwaka: żadne wyróżnione nie ma „przed”, ale niewyróżnione ma → wybrane niewyróżnione z „przed”", () => {
		const ostrzezenia = podgladOstrzezen();
		const wyrozniona = zdjecie({ nazwa: "wyrozniona", wyroznione: true });
		const zPrzed = zdjecie({ nazwa: "z-przed", przed: zgodnePrzed });

		const wynik = wybierzBohatera([wyrozniona, zPrzed]);

		expect(wynik).toEqual({ zdjecie: zPrzed, trybSuwaka: false });
		expect(wynik?.zdjecie).toBe(zPrzed);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		const komunikat = ostrzezenia.mock.calls[0][0];
		expect(komunikat).toContain('z przełącznikiem "Pokaż przed"');
		expect(komunikat).not.toContain('bez wersji "przed"');
	});

	test("brak paraSuwaka: nikt nie ma „przed”, są wyróżnione → pierwsze wyróżnione, ostrzeżenie bez obietnicy przełącznika", () => {
		const ostrzezenia = podgladOstrzezen();
		const wyrozniona = zdjecie({ nazwa: "wyrozniona", wyroznione: true });

		const wynik = wybierzBohatera([zdjecie({ nazwa: "zwykle" }), wyrozniona, zdjecie({ nazwa: "druga", wyroznione: true })]);

		expect(wynik).toEqual({ zdjecie: wyrozniona, trybSuwaka: false });
		expect(wynik?.zdjecie).toBe(wyrozniona);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		const komunikat = ostrzezenia.mock.calls[0][0];
		expect(komunikat).toContain('pokazano zastępcze zdjęcie bez wersji "przed" (bez suwaka i bez przełącznika)');
		expect(komunikat).not.toContain("przełącznikiem");
	});

	test("brak paraSuwaka: nikt nie ma „przed” ani wyróżnienia → pierwsze zdjęcie z listy", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(3);

		const wynik = wybierzBohatera(zdjecia);

		expect(wynik).toEqual({ zdjecie: zdjecia[0], trybSuwaka: false });
		expect(wynik?.zdjecie).toBe(zdjecia[0]);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain('bez wersji "przed"');
	});

	test("paraSuwaka bez „przed” zostaje bohaterem, choć inne wyróżnione zdjęcie ma „przed”", () => {
		const ostrzezenia = podgladOstrzezen();
		const para = zdjecie({ nazwa: "para", paraSuwaka: true });
		const inne = zdjecie({ nazwa: "inne", przed: zgodnePrzed, wyroznione: true });

		const wynik = wybierzBohatera([inne, para]);

		expect(wynik).toEqual({ zdjecie: para, trybSuwaka: false });
		expect(wynik?.zdjecie).toBe(para);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain('nie ma wersji "przed"');
	});
});

describe("wybierzWyroznione", () => {
	test("8 wyróżnionych → dokładnie 6, pierwsze sześć w kolejności z listy", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(8, () => ({ wyroznione: true }));

		const wynik = wybierzWyroznione(zdjecia);

		expect(nazwy(wynik)).toEqual(["z0", "z1", "z2", "z3", "z4", "z5"]);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toBe(
			'index: wyróżnionych zdjęć jest 8 (bez zdjęcia z pierwszego ekranu), a w „Wybranych pracach” mieści się 6 — pokazano pierwsze 6 w kolejności z galeria.json (npm run sync-images -- --wyroznij, żeby wybrać właściwe).'
		);
	});

	test("pominięte (bohater) jest wyróżnione → nie ma go w wyniku, a wynik dalej ma 6 zdjęć", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(8, () => ({ wyroznione: true }));

		const wynik = wybierzWyroznione(zdjecia, zdjecia[0]);

		expect(wynik).not.toContain(zdjecia[0]);
		expect(nazwy(wynik)).toEqual(["z1", "z2", "z3", "z4", "z5", "z6"]);
		// Liczba w ostrzeżeniu to wyróżnione bez zdjęcia z pierwszego ekranu (8 − 1).
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain("wyróżnionych zdjęć jest 7 ");
	});

	test("dokładnie 6 wyróżnionych (także 7, z których jedno stoi na pierwszym ekranie) → 6 zdjęć, bez ostrzeżeń", () => {
		const ostrzezenia = podgladOstrzezen();
		const szesc = lista(6, () => ({ wyroznione: true }));
		const siedem = lista(7, () => ({ wyroznione: true }));

		expect(nazwy(wybierzWyroznione(szesc))).toEqual(["z0", "z1", "z2", "z3", "z4", "z5"]);
		expect(nazwy(wybierzWyroznione(siedem, siedem[0]))).toEqual(["z1", "z2", "z3", "z4", "z5", "z6"]);
		expect(ostrzezenia).not.toHaveBeenCalled();
	});

	test("pusta lista → [], bez ostrzeżeń", () => {
		const ostrzezenia = podgladOstrzezen();

		expect(wybierzWyroznione([])).toEqual([]);
		expect(ostrzezenia).not.toHaveBeenCalled();
	});

	test("bez pominiętego (undefined) → zwraca wyróżnione, bez ostrzeżeń", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(5, (i) => ({ wyroznione: i % 2 === 0 }));

		const wynik = wybierzWyroznione(zdjecia, undefined);

		expect(nazwy(wynik)).toEqual(["z0", "z2", "z4"]);
		expect(ostrzezenia).not.toHaveBeenCalled();
	});

	test("brak wyróżnionych → zastępczo zdjęcia z listy bez pominiętego, maks. 6, z ostrzeżeniem", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(8);

		const wynik = wybierzWyroznione(zdjecia, zdjecia[1]);

		expect(wynik).not.toContain(zdjecia[1]);
		expect(nazwy(wynik)).toEqual(["z0", "z2", "z3", "z4", "z5", "z6"]);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain('żadne zdjęcie nie ma ustawionego "wyroznione"');
	});

	test("razem z wybierzBohatera: bohater wybrany zastępczo spośród wyróżnionych nie trafia do „Wybranych prac”", () => {
		podgladOstrzezen();
		// Brak paraSuwaka, więc bohaterem zostaje pierwsze wyróżnione zdjęcie z „przed” (z1).
		const zdjecia = lista(4, (i) => ({ wyroznione: i >= 1, przed: i >= 1 ? { szerokosc: 3000, wysokosc: 2000 } : undefined }));

		const bohater = wybierzBohatera(zdjecia);
		const wynik = wybierzWyroznione(zdjecia, bohater?.zdjecie);

		expect(bohater?.zdjecie).toBe(zdjecia[1]);
		expect(wynik).not.toContain(bohater?.zdjecie);
		expect(nazwy(wynik)).toEqual(["z2", "z3"]);
	});

	// Zastępstwo (pierwsze zdjęcia z galerii) tylko wtedy, gdy NIKT nie jest wyróżniony. Gdy jedyne wyróżnione
	// zdjęcie stoi na pierwszym ekranie, sekcja zostaje pusta (index.astro ją ukrywa) i dostaje właściwe ostrzeżenie.
	test("jedyne wyróżnione zdjęcie jest pominięte → pusta lista i jedno ostrzeżenie o ukrytej sekcji, bez ostrzeżenia o braku „wyroznione”", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(4, (i) => ({ wyroznione: i === 0 }));

		const wynik = wybierzWyroznione(zdjecia, zdjecia[0]);

		expect(wynik).toEqual([]);
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		const komunikat = ostrzezenia.mock.calls[0][0];
		expect(komunikat).toContain("sekcja „Wybrane prace” jest ukryta");
		expect(komunikat).not.toContain('żadne zdjęcie nie ma ustawionego "wyroznione"');
		expect(komunikat).toBe(
			'index: jedyne zdjęcie z "wyroznione" stoi już na pierwszym ekranie (suwak albo „Pokaż przed”) — sekcja „Wybrane prace” jest ukryta (npm run sync-images -- --wyroznij, żeby wyróżnić więcej zdjęć).'
		);
	});

	test("razem z wybierzBohatera: jedyne wyróżnione zdjęcie jest też parą do suwaka → jest bohaterem, a „Wybrane prace” są puste", () => {
		const ostrzezenia = podgladOstrzezen();
		// „Przed” i „po” mają te same proporcje (3:2), więc para działa jako suwak i nie ma ostrzeżeń od wybierzBohatera.
		const para = zdjecie({
			nazwa: "para",
			po: { szerokosc: 1500, wysokosc: 1000 },
			przed: { szerokosc: 3000, wysokosc: 2000 },
			wyroznione: true,
			paraSuwaka: true,
		});
		const zdjecia = [zdjecie({ nazwa: "inne-1" }), para, zdjecie({ nazwa: "inne-2" })];

		const bohater = wybierzBohatera(zdjecia);
		const wynik = wybierzWyroznione(zdjecia, bohater?.zdjecie);

		expect(bohater).toEqual({ zdjecie: para, trybSuwaka: true });
		expect(bohater?.zdjecie).toBe(para);
		expect(wynik).toEqual([]);
		// Dokładnie jedno ostrzeżenie (o ukrytej sekcji): bez zastępczych zdjęć „inne-1” i „inne-2” i bez fałszywego „żadne nie jest wyróżnione”.
		expect(ostrzezenia).toHaveBeenCalledTimes(1);
		expect(ostrzezenia.mock.calls[0][0]).toContain("sekcja „Wybrane prace” jest ukryta");
	});

	test("dwa wyróżnione, jedno pominięte → zostaje drugie, bez ostrzeżeń", () => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(4, (i) => ({ wyroznione: i === 0 || i === 2 }));

		const wynik = wybierzWyroznione(zdjecia, zdjecia[0]);

		expect(nazwy(wynik)).toEqual(["z2"]);
		expect(ostrzezenia).not.toHaveBeenCalled();
	});
});

// `sync-images -- --wyroznij` ostrzega o limicie własną funkcją (skrypt nie importuje plików z src/lib/), więc musi
// liczyć tak samo jak strona: do limitu nie wchodzi zdjęcie z pierwszego ekranu, wybrane jak w wybierzBohatera().
describe("limit wyróżnionych: skrypt i strona liczą tak samo", () => {
	const PRZED = { szerokosc: 1500, wysokosc: 1000 };
	const odDo = (i: number, od: number, doNumeru: number) => i >= od && i <= doNumeru;
	const liczbaZOstrzezenia = (linie: string[]) => {
		const trafienie = linie.map((linia) => linia.match(/wyróżnionych zdjęć jest (\d+)/i)).find(Boolean);
		return trafienie ? Number(trafienie[1]) : null;
	};

	// Ostatnia kolumna: liczba w ostrzeżeniu, null = bez ostrzeżenia.
	test.each<[string, (i: number) => Opcje, number | null]>([
		["wyróżnione 1–6, para do suwaka 0", (i) => ({ przed: PRZED, wyroznione: odDo(i, 1, 6), paraSuwaka: i === 0 }), null],
		["wyróżnione 1–7, para 0", (i) => ({ przed: PRZED, wyroznione: odDo(i, 1, 7), paraSuwaka: i === 0 }), 7],
		["wyróżnione 0–6, para 0", (i) => ({ przed: PRZED, wyroznione: odDo(i, 0, 6), paraSuwaka: i === 0 }), null],
		["wyróżnione 0–7, para 0", (i) => ({ przed: PRZED, wyroznione: odDo(i, 0, 7), paraSuwaka: i === 0 }), 7],
		["wyróżnione 1–7, bez pary", (i) => ({ przed: PRZED, wyroznione: odDo(i, 1, 7) }), null],
		["wyróżnione 1–8, bez pary", (i) => ({ przed: PRZED, wyroznione: odDo(i, 1, 8) }), 7],
		["wyróżnione 1–7, bez pary, „przed” ma tylko zdjęcie 0", (i) => ({ przed: i === 0 ? PRZED : undefined, wyroznione: odDo(i, 1, 7) }), 7],
		["wyróżnione 1–7, bez pary, nikt nie ma „przed”", (i) => ({ wyroznione: odDo(i, 1, 7) }), null],
	])("%s", (_opis, opcje, oczekiwana) => {
		const ostrzezenia = podgladOstrzezen();
		const zdjecia = lista(9, opcje);

		const bohater = wybierzBohatera(zdjecia);
		wybierzWyroznione(zdjecia, bohater?.zdjecie);
		// Bez pary strona wypisuje jeszcze ostrzeżenie o zdjęciu zastępczym — liczy się tylko to o limicie.
		const naStronie = liczbaZOstrzezenia(ostrzezenia.mock.calls.map(([tekst]) => String(tekst)));

		const wiersze = zdjecia.map((z) => ({
			nazwa_pliku_przed: z.lightbox.przed ? "przed.jpg" : null,
			wyroznione: z.wyroznione ? 1 : 0,
			para_suwaka: z.paraSuwaka ? 1 : 0,
		}));
		const zeSkryptu = liczbaZOstrzezenia(ostrzezenieOLimicieWyroznionych(wiersze));

		expect(naStronie, "ostrzeżenie strony (src/lib/stronaGlowna.ts)").toBe(oczekiwana);
		expect(zeSkryptu, "ostrzeżenie skryptu (scripts/sync-images-funkcje.mjs)").toBe(oczekiwana);
	});
});
