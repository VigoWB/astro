// Link „Zapytaj o podobny retusz” w podglądzie zdjęcia: adres formularza z opisem zdjęcia
// i tekst, który strona kontaktu wpisuje do pola „Wiadomość”. Czyste funkcje, nic przy imporcie
// (testy: tests/jednostkowe/zapytanie.test.ts). Używają ich Galeria.astro (adres linku)
// i ContactForm.astro (tekst wiadomości).
//
// Parametr ?zdjecie= to tekst od obcej osoby: każdy może podać dowolny link. Dlatego wynik
// tekstZapytania() wolno wstawić do strony TYLKO przez textarea.value — nigdy przez innerHTML,
// insertAdjacentHTML, outerHTML, document.write, szablon HTML ani atrybut. Funkcje niczego tu
// nie „uciekają” (nie zamieniają < na &lt;) i nie muszą: ochroną jest sposób wstawienia.

// Najwięcej znaków opisu, które trafia do adresu i do wiadomości (dłuższy parametr jest ucinany).
export const MAKS_DLUGOSC_OPISU = 200;

// Znaki niewidoczne, które w opisie z adresu służą tylko do oszukiwania oka (tekst wygląda inaczej, niż jest):
// U+034F (łącznik grafemów), U+061C (arabski znacznik kierunku), U+180E (mongolski separator samogłosek),
// U+200B (spacja zerowej szerokości), U+200E–U+200F (znaczniki kierunku), U+202A–U+202E (osadzanie i nadpisywanie
// kierunku), U+2060–U+2064 (łącznik słów, niewidoczne operatory), U+2066–U+2069 (izolacja kierunku),
// U+FE00–U+FE0F i U+E0100–U+E01EF (selektory wariantu) i znaki tagów U+E0000–U+E007F. To wąska lista, a nie cała kategoria \p{Cf}: ZWJ
// (U+200D, skleja emoji złożone, np. 👨\u200D👩\u200D👧), U+200C i miękki łącznik (U+00AD) zostają. Uwaga: znaki tagów są
// też w flagach Anglii i Szkocji — taka flaga w opisie traci część znaków (do przyjęcia). Selektor U+FE0F jest też w
// części emoji (np. czerwone serce) — takie emoji w opisie może wyglądać prościej (do przyjęcia).
const ZNAKI_NIEWIDOCZNE = /[\u034F\u061C\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

// Opis w jednej linii, bez znaków sterujących i niewidocznych, ucięty do MAKS_DLUGOSC_OPISU znaków.
// Znaki niewidoczne znikają NAJPIERW (zamiana na pusty tekst, a nie na spację: „Złoty\u200Bzegarek” to „Złotyzegarek”),
// a limit liczymy już po ich usunięciu. Dalej: \s łapie też nowe linie i tabulatory, \p{Cc} pozostałe znaki sterujące
// (np. \u0000, \u007F), a \p{Cs} samotne połówki znaków (przy fladze u parę zastępczą, czyli np. emoji, regex widzi
// jako jeden znak), bo encodeURIComponent rzuca na nich błąd.
export function oczyscOpis(tekst: string | null | undefined): string {
	if (!tekst) return "";
	const wJednejLinii = tekst.replace(ZNAKI_NIEWIDOCZNE, "").replace(/[\s\p{Cc}\p{Cs}]+/gu, " ").trim();
	// Array.from liczy znaki Unicode, a nie jednostki UTF-16 — emoji i polskie znaki nie rozpadają się na pół.
	// Po cięciu na końcu może zostać spacja (cięcie wypadło tuż po niej), więc obcinamy brzegi jeszcze raz.
	return Array.from(wJednejLinii).slice(0, MAKS_DLUGOSC_OPISU).join("").trim();
}

// Adres strony kontaktu z opisem zdjęcia. Bez opisu: sam /kontakt/ (link zostaje, tylko bez parametru).
export function adresZapytania(opis: string): string {
	const czysty = oczyscOpis(opis);
	return czysty ? `/kontakt/?zdjecie=${encodeURIComponent(czysty)}` : "/kontakt/";
}

// Tekst do pola „Wiadomość” na podstawie parametru ?zdjecie= (null albo pusty parametr: nic nie wpisujemy).
// Dwie nowe linie na końcu: klient pisze dalej od nowego akapitu.
export function tekstZapytania(parametr: string | null): string {
	const opis = oczyscOpis(parametr);
	return opis ? `Interesuje mnie retusz podobny do: ${opis}\n\n` : "";
}
