// Źródło losowości dla kolejności galerii (src/lib/kolejnoscGalerii.ts, wywołanie w src/pages/galeria.astro).
// To osobny plik tylko po to, żeby build testowy mógł go podmienić na stałą (scripts/build-testowy.mjs) —
// wtedy kolejność galerii na stronie testowej jest zawsze taka sama. Nie dopisuj tu niczego poza tą funkcją.

/**
 * Liczba z przedziału [0, 1).
 * @returns `Math.random()`
 */
export function losowaLiczba(): number {
	return Math.random();
}
