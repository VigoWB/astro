// Czytanie public/_headers reguła po regule. Plik celowo nie importuje niczego z @playwright/test:
// czyta go i Vitest (tests/jednostkowe/naglowki.test.ts), i Playwright (tests/csp.spec.ts) — a Vitest
// nie może wczytać @playwright/test. Wolno tu tylko node:fs i node:path.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Naglowek {
	nazwa: string;
	wartosc: string;
}

/** Jedna reguła z _headers: ścieżka (np. `/*`, `/fonts/*`) i nagłówki, które dostają strony pasujące do niej. */
export interface RegulaNaglowkow {
	sciezka: string;
	naglowki: Naglowek[];
}

/** Czy to nagłówek polityki CSP — docelowy albo próbny („-Report-Only”). */
export function czyNaglowekCsp(nazwa: string): boolean {
	return /^content-security-policy(-report-only)?$/i.test(nazwa);
}

/**
 * Z tekstu pliku _headers robi listę reguł, w kolejności z pliku:
 * - linijka bez wcięcia i bez „#” to ścieżka nowej reguły,
 * - linijka z wcięciem to nagłówek (`Nazwa: wartość`) ostatniej reguły,
 * - linijka zaczynająca się od „#” (także z wcięciem) to komentarz, a pusta linijka jest pomijana.
 * Nagłówek przed pierwszą ścieżką albo linijka z wcięciem bez dwukropka to błąd — plik ma nieznany układ.
 */
export function parsujNaglowki(tekst: string): RegulaNaglowkow[] {
	const reguly: RegulaNaglowkow[] = [];
	for (const [numer, linia] of tekst.split(/\r?\n/).entries()) {
		if (linia.trim() === '' || linia.trim().startsWith('#')) continue;

		if (!/^\s/.test(linia)) {
			reguly.push({ sciezka: linia.trim(), naglowki: [] });
			continue;
		}

		const regula = reguly.at(-1);
		if (!regula) {
			throw new Error(`public/_headers, linijka ${numer + 1}: nagłówek „${linia.trim()}” stoi przed pierwszą ścieżką reguły.`);
		}
		const dwukropek = linia.indexOf(':');
		if (dwukropek === -1) {
			throw new Error(`public/_headers, linijka ${numer + 1}: „${linia.trim()}” (reguła ${regula.sciezka}) nie ma postaci „Nazwa: wartość”.`);
		}
		regula.naglowki.push({ nazwa: linia.slice(0, dwukropek).trim(), wartosc: linia.slice(dwukropek + 1).trim() });
	}
	return reguly;
}

/** Czyta public/_headers (z katalogu, w którym uruchomiono testy) i dzieli go na reguły. */
export function wczytajNaglowki(): RegulaNaglowkow[] {
	return parsujNaglowki(readFileSync(join(process.cwd(), 'public', '_headers'), 'utf8'));
}
