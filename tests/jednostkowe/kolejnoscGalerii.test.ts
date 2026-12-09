import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { PORCJA_GALERII, tasuj, ulozGalerie } from "../../src/lib/kolejnoscGalerii";

// Kolejność galerii (src/lib/kolejnoscGalerii.ts): tasowanie Fishera–Yatesa od końca i układ „najlepsze na górze”.
// Losowość steruje parametr `losuj`, więc testy są deterministyczne: stała albo ciąg wartości, a do sprawdzania własności
// na wielu przebiegach — mały generator z ziarnem. Oczekiwane kolejności dla stałej 0 są wyliczone ręcznie w komentarzach.

// Największa liczba, jaką build testowy zwraca z losowaLiczba() — nic się wtedy nie przestawia (j = i). Test niżej
// sprawdza, że to ta sama wartość, która jest wpisana w scripts/build-testowy.mjs.
const PRAWIE_JEDEN = 0.9999999;

interface Z {
	id: string;
	najlepsze: boolean;
}
const z = (id: string, najlepsze = false): Z => ({ id, najlepsze });
const ids = (lista: readonly Z[]) => lista.map((element) => element.id);

const stala = (wartosc: number) => () => wartosc;

// Kolejne wartości z podanego ciągu; po wyczerpaniu od początku.
function ciag(...wartosci: number[]) {
	let i = 0;
	return () => wartosci[i++ % wartosci.length];
}

// Prosty generator liczb z przedziału [0, 1) z ziarnem (LCG) — te same ziarno i wynik przy każdym uruchomieniu.
function zZiarna(ziarno: number) {
	let stan = ziarno >>> 0;
	return () => {
		stan = (Math.imul(stan, 1664525) + 1013904223) >>> 0;
		return stan / 2 ** 32;
	};
}

const ZIARNA = Array.from({ length: 40 }, (_, i) => i + 1);

// 20 zdjęć: id „0”…„19”, najlepsze są te z listy.
const dwadziescia = (najlepsze: number[]): Z[] => Array.from({ length: 20 }, (_, i) => z(String(i), najlepsze.includes(i)));

describe("PORCJA_GALERII", () => {
	test("to 8 zdjęć (tyle widać na start galerii i tyle najlepszych stoi na górze)", () => {
		expect(PORCJA_GALERII).toBe(8);
	});
});

describe("tasuj()", () => {
	test("losuj zawsze prawie 1 (0.9999999): kolejność bez zmian, ale to nowa tablica", () => {
		const lista = ["a", "b", "c", "d"];
		const wynik = tasuj(lista, stala(PRAWIE_JEDEN));
		expect(wynik).toEqual(["a", "b", "c", "d"]);
		expect(wynik).not.toBe(lista);
	});

	// Ręcznie, od końca: [a,b,c,d] → i=3, j=0: [d,b,c,a] → i=2, j=0: [c,b,d,a] → i=1, j=0: [b,c,d,a].
	test("losuj zawsze 0: pierwszy element ląduje na końcu, reszta przesuwa się o jedno miejsce (ręcznie wyliczone)", () => {
		expect(tasuj(["a", "b", "c", "d"], stala(0))).toEqual(["b", "c", "d", "a"]);
		expect(tasuj(["a", "b", "c", "d", "e"], stala(0))).toEqual(["b", "c", "d", "e", "a"]);
	});

	// Ręcznie, losuj → 0.5, 0.5, 0.5: i=3: j=floor(0.5·4)=2, zamiana 3↔2: [a,b,d,c]; i=2: j=floor(0.5·3)=1, zamiana 2↔1: [a,d,b,c];
	// i=1: j=floor(0.5·2)=1, bez zmiany. Ten test przypina dokładny sposób liczenia j (floor(losuj·(i+1)), od końca).
	test("ciąg 0.5, 0.5, 0.5 daje [a, d, b, c] (przypięty dokładny wzór na j)", () => {
		expect(tasuj(["a", "b", "c", "d"], ciag(0.5, 0.5, 0.5))).toEqual(["a", "d", "b", "c"]);
	});

	// Ręcznie, losuj → 0.9, 0.1, 0.6: i=3: j=floor(3.6)=3, bez zmiany; i=2: j=floor(0.3)=0, zamiana 2↔0: [c,b,a,d]; i=1: j=floor(1.2)=1, bez zmiany.
	test("ciąg 0.9, 0.1, 0.6 daje [c, b, a, d]", () => {
		expect(tasuj(["a", "b", "c", "d"], ciag(0.9, 0.1, 0.6))).toEqual(["c", "b", "a", "d"]);
	});

	test.each([
		[0, 0],
		[1, 0],
		[2, 1],
		[4, 3],
		[12, 11],
	])("lista o %i elementach losuje %i razy (n − 1)", (ile, razy) => {
		let wywolania = 0;
		tasuj(Array.from({ length: ile }, (_, i) => i), () => {
			wywolania++;
			return 0.3;
		});
		expect(wywolania).toBe(razy);
	});

	test("pusta lista i jeden element: bez zmian", () => {
		expect(tasuj([], stala(0))).toEqual([]);
		expect(tasuj(["a"], stala(0))).toEqual(["a"]);
	});

	test("każdy element dokładnie raz, niezależnie od losowości", () => {
		const wejscie = Array.from({ length: 12 }, (_, i) => `e${i}`);
		for (const ziarno of ZIARNA) {
			const wynik = tasuj(wejscie, zZiarna(ziarno));
			expect(wynik, `ziarno ${ziarno}`).toHaveLength(wejscie.length);
			expect([...wynik].sort(), `ziarno ${ziarno}`).toEqual([...wejscie].sort());
		}
	});

	test("różne wartości losuj dają różne kolejności", () => {
		const kolejnosci = new Set(ZIARNA.map((ziarno) => tasuj(["a", "b", "c", "d", "e"], zZiarna(ziarno)).join("")));
		expect(kolejnosci.size).toBeGreaterThan(1);
	});

	test("nie zmienia listy wejściowej (zamrożona tablica nie rzuca błędu i zostaje taka sama)", () => {
		const wejscie = Object.freeze(["a", "b", "c", "d", "e"]);
		expect(() => tasuj(wejscie, stala(0))).not.toThrow();
		expect(wejscie).toEqual(["a", "b", "c", "d", "e"]);
	});
});

describe("ulozGalerie()", () => {
	// A, C i E są najlepsze: [A, b, C, d, E].
	const piec = () => [z("A", true), z("b"), z("C", true), z("d"), z("E", true)];

	test("każde zdjęcie dokładnie raz, niezależnie od losowości i liczby najlepszych", () => {
		for (const najlepsze of [[], [3], [0, 5, 9, 12, 19], [0, 1, 2, 3, 4, 5, 6, 7], [2, 4, 6, 8, 10, 12, 14, 16, 18, 1, 3], Array.from({ length: 20 }, (_, i) => i)]) {
			const wejscie = dwadziescia(najlepsze);
			for (const ziarno of ZIARNA) {
				const wynik = ulozGalerie(wejscie, zZiarna(ziarno));
				expect(wynik, `najlepsze: ${najlepsze.length}, ziarno ${ziarno}`).toHaveLength(wejscie.length);
				expect(ids(wynik).sort(), `najlepsze: ${najlepsze.length}, ziarno ${ziarno}`).toEqual(ids(wejscie).sort());
			}
		}
	});

	test("nie zmienia tablicy wejściowej ani jej elementów (strona główna dostaje tę samą tablicę z wczytajZdjecia())", () => {
		const wejscie = Object.freeze(dwadziescia([0, 5, 9, 12, 19]).map((zdjecie) => Object.freeze(zdjecie)));
		const przed = [...wejscie];
		for (const losuj of [stala(0), stala(PRAWIE_JEDEN), zZiarna(7)]) {
			const wynik = ulozGalerie(wejscie, losuj);
			expect(wynik).not.toBe(wejscie);
			expect(wejscie).toHaveLength(przed.length);
			expect(wejscie.every((zdjecie, i) => zdjecie === przed[i])).toBe(true);
		}
	});

	test("mniej najlepszych niż naGorze: wszystkie najlepsze na pozycjach 0…k−1, dalej tylko reszta", () => {
		const najlepsze = [3, 8, 11, 14, 17]; // k = 5 < 8
		const wejscie = dwadziescia(najlepsze);
		for (const ziarno of ZIARNA) {
			const wynik = ulozGalerie(wejscie, zZiarna(ziarno));
			expect(ids(wynik.slice(0, 5)).sort(), `ziarno ${ziarno}`).toEqual(najlepsze.map(String).sort());
			expect(wynik.slice(5).some((zdjecie) => zdjecie.najlepsze), `ziarno ${ziarno}`).toBe(false);
		}
	});

	test("dokładnie tyle najlepszych, ile naGorze: wszystkie na górze", () => {
		const najlepsze = [1, 2, 4, 8, 9, 13, 15, 18]; // 8
		const wejscie = dwadziescia(najlepsze);
		for (const ziarno of ZIARNA) {
			const wynik = ulozGalerie(wejscie, zZiarna(ziarno));
			expect(ids(wynik.slice(0, 8)).sort(), `ziarno ${ziarno}`).toEqual(najlepsze.map(String).sort());
			expect(wynik.slice(8).some((zdjecie) => zdjecie.najlepsze), `ziarno ${ziarno}`).toBe(false);
		}
	});

	test("więcej najlepszych niż naGorze: pierwsze naGorze to same najlepsze, a pozostałe najlepsze są niżej", () => {
		const najlepsze = [0, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17]; // 12 > 8
		const wejscie = dwadziescia(najlepsze);
		for (const ziarno of ZIARNA) {
			const wynik = ulozGalerie(wejscie, zZiarna(ziarno));
			const gora = wynik.slice(0, 8);
			const dol = wynik.slice(8);
			expect(gora.every((zdjecie) => zdjecie.najlepsze), `ziarno ${ziarno}: góra to same najlepsze`).toBe(true);
			expect(dol.filter((zdjecie) => zdjecie.najlepsze), `ziarno ${ziarno}: w dole zostaje 12 − 8 najlepszych`).toHaveLength(4);
			expect(dol, `ziarno ${ziarno}: dół ma resztę galerii (4 najlepsze + 8 zwykłych)`).toHaveLength(12);
		}
	});

	test("bez podanego naGorze na górze stoi PORCJA_GALERII najlepszych", () => {
		const wejscie = dwadziescia([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]); // 12 najlepszych, 8 zwykłych
		const wynik = ulozGalerie(wejscie, stala(PRAWIE_JEDEN));
		expect(wynik.slice(0, PORCJA_GALERII).every((zdjecie) => zdjecie.najlepsze)).toBe(true);
		expect(ids(wynik.slice(0, PORCJA_GALERII))).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
	});

	test("różne losuj wybierają różne ósemki najlepszych", () => {
		const wejscie = Array.from({ length: 10 }, (_, i) => z(String(i), true)); // 10 najlepszych → na górę idzie 8 z nich
		// Ręcznie: stała 0 przesuwa listę o jedno miejsce w lewo ([1…9, 0]), więc na górze są „1”…„8”;
		// stała prawie 1 niczego nie przestawia, więc na górze są „0”…„7”.
		expect(ids(ulozGalerie(wejscie, stala(0)).slice(0, 8))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
		expect(ids(ulozGalerie(wejscie, stala(PRAWIE_JEDEN)).slice(0, 8))).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
		const osemki = new Set(ZIARNA.map((ziarno) => ids(ulozGalerie(wejscie, zZiarna(ziarno)).slice(0, 8)).sort().join(",")));
		expect(osemki.size, "różne ziarna dają różne ósemki").toBeGreaterThan(1);
	});

	// Ręcznie (stała 0), 10 najlepszych „0”…„9” i 3 zwykłe n1, n2, n3; naGorze = 8:
	// najlepsze po tasowaniu: [1,2,…,9,0]; góra: [1…8]; dół z [9, 0, n1, n2, n3] po tasowaniu: [0, n1, n2, n3, 9].
	test("pozostałe najlepsze mieszają się z resztą galerii (stoją w dole między zwykłymi)", () => {
		const wejscie = [...Array.from({ length: 10 }, (_, i) => z(String(i), true)), z("n1"), z("n2"), z("n3")];
		expect(ids(ulozGalerie(wejscie, stala(0)))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "0", "n1", "n2", "n3", "9"]);
	});

	test("zero najlepszych: cała galeria jest tasowana", () => {
		const wejscie = [z("a"), z("b"), z("c"), z("d")];
		// Ręcznie (stała 0): [a,b,c,d] → [b,c,d,a].
		expect(ids(ulozGalerie(wejscie, stala(0)))).toEqual(["b", "c", "d", "a"]);
		expect(ids(ulozGalerie(wejscie, stala(PRAWIE_JEDEN)))).toEqual(["a", "b", "c", "d"]);
		const kolejnosci = new Set(ZIARNA.map((ziarno) => ids(ulozGalerie(wejscie, zZiarna(ziarno))).join("")));
		expect(kolejnosci.size, "różne ziarna dają różne kolejności").toBeGreaterThan(1);
	});

	test("wszystkie zdjęcia najlepsze: 8 na górze, dwa pozostałe tasowane w dole", () => {
		const wejscie = Array.from({ length: 10 }, (_, i) => z(String(i), true));
		// Ręcznie (stała 0): najlepsze → [1…9, 0]; góra [1…8]; dół [9, 0] → [0, 9].
		expect(ids(ulozGalerie(wejscie, stala(0)))).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "0", "9"]);
		expect(ids(ulozGalerie(wejscie, stala(PRAWIE_JEDEN)))).toEqual(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
	});

	// A, b, C, d, E (A, C, E najlepsze), stała 0. Najlepsze po tasowaniu: [A,C,E] → [C,E,A].
	// naGorze=0: góra [], dół z [C,E,A,b,d] → [E,A,b,d,C].
	// naGorze=1: góra [C], dół z [E,A,b,d] → [A,b,d,E].
	// naGorze=2: góra [C,E], dół z [A,b,d] → [b,d,A].
	// naGorze=3 (i więcej): góra [C,E,A], dół z [b,d] → [d,b].
	test.each([
		[0, ["E", "A", "b", "d", "C"]],
		[1, ["C", "A", "b", "d", "E"]],
		[2, ["C", "E", "b", "d", "A"]],
		[3, ["C", "E", "A", "d", "b"]],
		[10, ["C", "E", "A", "d", "b"]],
	])("parametr naGorze = %i (stała 0, ręcznie wyliczona kolejność)", (naGorze, oczekiwana) => {
		expect(ids(ulozGalerie(piec(), stala(0), naGorze))).toEqual(oczekiwana);
	});

	test("bez podanego naGorze działa jak naGorze = PORCJA_GALERII", () => {
		expect(ids(ulozGalerie(piec(), stala(0)))).toEqual(ids(ulozGalerie(piec(), stala(0), PORCJA_GALERII)));
	});

	test("działa na obiektach z dodatkowymi polami i oddaje te same obiekty (nie kopie)", () => {
		const zdjecie = { id: "x", najlepsze: true, opis: "Zegarek", kategoria: ["Zegarki"] };
		const wynik = ulozGalerie([zdjecie, { ...zdjecie, id: "y", najlepsze: false }], stala(PRAWIE_JEDEN));
		expect(wynik[0]).toBe(zdjecie);
		expect(wynik[0].opis).toBe("Zegarek");
	});
});

// Build testowy podmienia src/lib/losowanie.ts na funkcję zwracającą stałą (scripts/build-testowy.mjs) i na tym opiera
// stałą kolejność strony testowej: najlepsze w kolejności z pliku, potem reszta w kolejności z pliku. Te testy pilnują
// założenia, że ta stała naprawdę niczego nie przestawia — i że to ta sama wartość, co w skrypcie.
describe("założenie buildu testowego (stała z scripts/build-testowy.mjs)", () => {
	const skrypt = readFileSync(new URL("../../scripts/build-testowy.mjs", import.meta.url), "utf8");
	const dopasowanie = skrypt.match(/export function losowaLiczba\(\) \{ return ([0-9.]+); \}/);

	test("skrypt zwraca z losowaLiczba() stałą z przedziału [0, 1), a nie losową liczbę", () => {
		expect(dopasowanie, "nie znalazłem w scripts/build-testowy.mjs modułu `export function losowaLiczba() { return …; }`").not.toBeNull();
		const stalaZeSkryptu = Number(dopasowanie![1]);
		expect(stalaZeSkryptu).toBeGreaterThanOrEqual(0);
		expect(stalaZeSkryptu).toBeLessThan(1);
		expect(stalaZeSkryptu).toBe(PRAWIE_JEDEN);
	});

	test("ze stałą ze skryptu kolejność to: najlepsze w kolejności wejścia, potem reszta w kolejności wejścia", () => {
		const stalaZeSkryptu = Number(dopasowanie?.[1]);
		// Układ jak w tests/dane/galeria.json: 12 zdjęć, najlepsze na pozycjach 0, 1, 2 i 11 (ostatnie stoi za zwykłymi).
		const wejscie = Array.from({ length: 12 }, (_, i) => z(`z${i}`, [0, 1, 2, 11].includes(i)));
		const oczekiwana = [...wejscie.filter((zdjecie) => zdjecie.najlepsze), ...wejscie.filter((zdjecie) => !zdjecie.najlepsze)];
		expect(ids(ulozGalerie(wejscie, stala(stalaZeSkryptu)))).toEqual(ids(oczekiwana));
		expect(ids(ulozGalerie(wejscie, stala(stalaZeSkryptu)))).toEqual(["z0", "z1", "z2", "z11", "z3", "z4", "z5", "z6", "z7", "z8", "z9", "z10"]);
		expect(ids(tasuj(wejscie, stala(stalaZeSkryptu)))).toEqual(ids(wejscie));
	});
});
