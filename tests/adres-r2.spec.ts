import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test, expect } from './pomocnicze';

// Na stronie i w danych dla Google mogą być tylko pliki z /_astro/. Adres R2 prowadzi do czystych oryginałów bez znaku
// wodnego (bucket jest publiczny), więc nie może trafić do żadnego pliku gotowej strony. W buildzie testowym R2 udaje
// atrapa pod http://127.0.0.1:4324 (scripts/build-testowy.mjs) — szukamy jej hosta we wszystkich plikach z dist-testy/,
// bez wybierania po rozszerzeniu. Sam host, bez portu: dzięki temu widać też adres zakodowany (127.0.0.1%3A4324).

const HOST_ATRAPY_R2 = '127.0.0.1';

/** Wszystkie pliki z katalogu i podkatalogów: ścieżki względem niego, z „/” także na Windowsie. */
function wszystkiePliki(katalog: string): string[] {
	return readdirSync(katalog, { recursive: true, withFileTypes: true })
		.filter((wpis) => wpis.isFile())
		.map((wpis) => relative(katalog, join(wpis.parentPath, wpis.name)).split(sep).join('/'));
}

test('adres R2: w żadnym pliku gotowej strony (dist-testy/) nie ma adresu atrapy R2', () => {
	const katalog = join(process.cwd(), 'dist-testy');
	const pliki = wszystkiePliki(katalog);

	// Bez tych sprawdzeń test przeszedłby na pusto: gdyby nie było czego przeszukać albo build testowy brał zdjęcia spod innego adresu.
	expect(pliki, 'W dist-testy/ brakuje plików strony — czy build testowy (npm run build:testy) się udał?').toEqual(
		expect.arrayContaining(['index.html', 'galeria/index.html', 'sitemap-0.xml', 'manifest.webmanifest'])
	);
	expect(
		pliki.some((plik) => /^_astro\/.+\.js$/.test(plik)),
		'W dist-testy/_astro/ nie ma żadnego pliku .js — test przeszukuje nie tę stronę, której się spodziewa'
	).toBe(true);
	const poczatekAdresuR2 = readFileSync(join(process.cwd(), 'scripts', 'build-testowy.mjs'), 'utf8').match(
		/^process\.env\.PUBLIC_R2_URL\s*=\s*[`'"](http:\/\/[^:/`'"]+:)/m
	)?.[1];
	expect(
		poczatekAdresuR2,
		`PUBLIC_R2_URL w scripts/build-testowy.mjs nie zaczyna się od http://${HOST_ATRAPY_R2}: — ten test szuka wtedy nie tego adresu (popraw HOST_ATRAPY_R2)`
	).toBe(`http://${HOST_ATRAPY_R2}:`);

	const zAdresem = pliki.filter((plik) => readFileSync(join(katalog, plik)).includes(HOST_ATRAPY_R2));
	expect(
		zAdresem,
		`Te pliki z dist-testy/ mają w sobie adres R2 (${HOST_ATRAPY_R2}): ${zAdresem.join(', ')}. Adres R2 prowadzi do czystych oryginałów bez znaku wodnego — na stronie i w danych dla Google mogą być tylko pliki z /_astro/.`
	).toEqual([]);
});
