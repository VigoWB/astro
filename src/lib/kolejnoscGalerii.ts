// Kolejność zdjęć na stronie /galeria/ (decyzja Wiktora 9.12): losowa przy każdym buildzie (wdrożeniu),
// a na górze stoi PORCJA_GALERII losowych zdjęć z oznaczonych jako „najlepsze” (pole `najlepsze`
// ustawia `npm run sync-images -- --wyroznij`).
//
// Losowanie jest przy buildzie, nie przy wejściu na stronę: galeria przeskakiwałaby po wczytaniu,
// kłóciłoby się to z animacją wejścia kart i obniżało wynik Lighthouse. Strona główna z tego nie korzysta —
// idzie po kolejności z galeria.json.

/**
 * Ile zdjęć widać na start galerii (i dochodzi po każdym kliknięciu „Załaduj więcej”) oraz ile najlepszych
 * stoi na samej górze. To jedna liczba, bo pierwsza porcja galerii ma się składać z najlepszych zdjęć.
 */
export const PORCJA_GALERII = 8;

/**
 * Kopia listy w losowej kolejności — tasowanie Fishera–Yatesa od końca: dla `i` od `n − 1` do 1 losujemy
 * `j = Math.floor(losuj() * (i + 1))` i zamieniamy elementy `i` oraz `j`. Ten dokładny sposób jest ważny:
 * `losuj` zwracające 0.9999999 daje zawsze `j = i`, czyli kolejność bez zmian — na tym opiera się build testowy
 * (`scripts/build-testowy.mjs`, który podmienia `src/lib/losowanie.ts` na taką stałą).
 * Lista wejściowa zostaje nienaruszona (patrz `ulozGalerie`).
 * @param lista elementy do potasowania
 * @param losuj zwraca liczbę z przedziału [0, 1) (na stronie: `losowaLiczba()` z `src/lib/losowanie.ts`)
 * @returns nowa tablica z tymi samymi elementami (każdy dokładnie raz)
 */
export function tasuj<T>(lista: readonly T[], losuj: () => number): T[] {
	const kopia = [...lista];
	for (let i = kopia.length - 1; i > 0; i--) {
		const j = Math.floor(losuj() * (i + 1));
		[kopia[i], kopia[j]] = [kopia[j], kopia[i]];
	}
	return kopia;
}

/**
 * Układa zdjęcia dla galerii: na górze `naGorze` losowych zdjęć z `najlepsze`, pod nimi reszta wymieszana.
 * - Najlepszych jest mniej niż `naGorze` (albo tyle samo): wszystkie najlepsze są na górze (w losowej kolejności),
 *   dalej reszta galerii.
 * - Najlepszych jest więcej: na górę trafia losowa `naGorze`-ka z nich, a pozostałe najlepsze mieszają się
 *   z resztą galerii.
 *
 * Nie zmienia tablicy wejściowej: `wczytajZdjecia()` zapamiętuje wynik na cały build i tę samą tablicę dostaje
 * strona główna, więc sortowanie albo tasowanie w miejscu zmieniłoby ją po cichu.
 * @param zdjecia zdjęcia z polem `najlepsze`
 * @param losuj zwraca liczbę z przedziału [0, 1)
 * @param naGorze ile najlepszych stoi na samej górze (liczba całkowita, co najmniej 0)
 * @returns nowa tablica ze wszystkimi zdjęciami, każde dokładnie raz
 */
export function ulozGalerie<T extends { najlepsze: boolean }>(
	zdjecia: readonly T[],
	losuj: () => number,
	naGorze: number = PORCJA_GALERII
): T[] {
	const najlepsze = tasuj(
		zdjecia.filter((zdjecie) => zdjecie.najlepsze),
		losuj
	);
	const gora = najlepsze.slice(0, naGorze);
	const dol = tasuj([...najlepsze.slice(naGorze), ...zdjecia.filter((zdjecie) => !zdjecie.najlepsze)], losuj);
	return [...gora, ...dol];
}
