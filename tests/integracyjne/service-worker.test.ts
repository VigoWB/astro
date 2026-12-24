import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Logika service workera (public/sw.js): prawdziwy plik z dysku, uruchomiony w node:vm z atrapami tego, czego worker
// używa w przeglądarce (self, caches, fetch, location, setTimeout). Bez przeglądarki da się sprawdzić to, czego
// Playwright nie złapie: cache: 'reload', skipWaiting, kolejność sprzątania w activate, spóźnione waitUntil i stronę
// offline po przekierowaniu (podgląd testowy nie przekierowuje).
// Zachowanie w Chromium (offline, limit czasu, błąd 5xx, adres bez ukośnika) sprawdza tests/offline.spec.ts.
//
// Kody w nawiasach przy nazwach testów (M1–M11, D11, D12, D17, S18) to numery uwag z przeglądu kodu z 30.11
// (raport leży poza repozytorium) — sens każdej uwagi mówi nazwa testu i komunikat błędu. K8 i K9 są z przeglądu z 24.12.
//
// Atrapy trzymają się zasad przeglądarki, na których worker stoi:
// - waitUntil po zakończeniu obsługi zdarzenia rzuca InvalidStateError, chyba że jakaś przekazana obietnica jeszcze czeka
//   (respondWith liczy się jak obietnica przedłużająca życie zdarzenia),
// - cache.put czyta treść odpowiedzi, więc oddanie przeglądarce tej samej odpowiedzi, którą zapisano bez clone(), się nie uda,
// - przeglądarka zaczyna czytać treść odpowiedzi z respondWith, gdy tylko ją dostanie,
// - pamięć (Cache API) pamięta, że odpowiedź przyszła po przekierowaniu (redirected), a nawigacja takiej nie przyjmuje —
//   przeglądarka pokazuje wtedy własny błąd.

const ORIGIN = "https://balansbieli.pl";
const KOD_WORKERA = readFileSync(join(process.cwd(), "public", "sw.js"), "utf8");

interface Zapytanie {
	url: string;
	method: string;
	mode: string;
	destination: string;
}

// Konstruktor Request w Node nie przyjmuje mode „navigate”, więc zapytania podajemy jako zwykłe obiekty.
function nawigacja(sciezka: string, method = "GET"): Zapytanie {
	return { url: `${ORIGIN}${sciezka}`, method, mode: "navigate", destination: "document" };
}

function zasob(sciezka: string, destination: string): Zapytanie {
	return { url: `${ORIGIN}${sciezka}`, method: "GET", mode: "no-cors", destination };
}

interface WpisCache {
	status: number;
	tresc: string;
	przekierowana: boolean;
	naglowki: Record<string, string>;
}

type Siec = (adres: string, opcje?: RequestInit) => Response | Promise<Response>;

class ZdarzenieAtrapa {
	// Wyjątki rzucone przez waitUntil — worker mógłby je połknąć (catch), a test ma je widzieć.
	readonly wyjatki: Error[] = [];
	odpowiedz: Promise<Response> | undefined;
	tresc: Promise<string> | undefined;
	private zakonczona = false;
	private oczekujace = 0;
	private readonly zWaitUntil: Promise<unknown>[] = [];

	constructor(readonly request?: Zapytanie) {}

	respondWith = vi.fn((wynik: Response | Promise<Response>) => {
		this.odpowiedz = Promise.resolve(wynik).then((odpowiedz) => {
			if (this.request?.mode === "navigate" && odpowiedz.redirected) {
				throw new TypeError("Nawigacja nie przyjmuje odpowiedzi po przekierowaniu (redirected).");
			}
			return odpowiedz;
		});
		this.licz(this.odpowiedz);
		this.tresc = this.odpowiedz.then((odpowiedz) => odpowiedz.text());
		this.tresc.catch(() => {});
	});

	waitUntil = (obietnica: Promise<unknown>) => {
		if (this.zakonczona && this.oczekujace === 0) {
			const blad = new DOMException("The event handler is already finished and no extend lifetime promises are outstanding.", "InvalidStateError");
			this.wyjatki.push(blad);
			throw blad;
		}
		this.licz(obietnica);
		this.zWaitUntil.push(obietnica);
	};

	private licz(obietnica: Promise<unknown>) {
		this.oczekujace++;
		const koniec = () => {
			this.oczekujace--;
		};
		Promise.resolve(obietnica).then(koniec, koniec);
	}

	/** Obsługa zdarzenia (synchroniczna część) się skończyła — od teraz waitUntil bez czekającej obietnicy rzuca wyjątek. */
	zakoncz() {
		this.zakonczona = true;
	}

	/** Czeka na obietnice przekazane do waitUntil; odrzucona obietnica odrzuca też to wywołanie. */
	czekaj() {
		return Promise.all(this.zWaitUntil);
	}
}

function odlozona<T>() {
	let rozwiaz!: (wartosc: T) => void;
	const obietnica = new Promise<T>((resolve) => {
		rozwiaz = resolve;
	});
	return { obietnica, rozwiaz };
}

function adresAbsolutny(adres: string | Zapytanie): string {
	return new URL(typeof adres === "string" ? adres : adres.url, ORIGIN).href;
}

// Odpowiedź, która przyszła po przekierowaniu. W Node `redirected` jest tylko do odczytu, więc ustawiamy je na samym
// obiekcie — clone() tej wartości nie przenosi.
function poPrzekierowaniu(odpowiedz: Response): Response {
	return Object.defineProperty(odpowiedz, "redirected", { value: true });
}

// Nowy worker w nowym kontekście vm (czyste atrapy, pusta pamięć) — każdy test dostaje własny.
function uruchomWorkera() {
	const obslugi = new Map<string, Array<(zdarzenie: ZdarzenieAtrapa) => void>>();
	const magazyn = new Map<string, Map<string, WpisCache>>();
	const wywolania: Array<{ adres: string; opcje?: RequestInit }> = [];
	let siec: Siec = () => {
		throw new TypeError("Failed to fetch");
	};

	let zapisPada = false;

	const skipWaiting = vi.fn();
	const claim = vi.fn();

	const fetchAtrapa = vi.fn((wejscie: string | Zapytanie, opcje?: RequestInit) => {
		const adres = adresAbsolutny(wejscie);
		wywolania.push({ adres, opcje });
		try {
			return Promise.resolve(siec(adres, opcje));
		} catch (blad) {
			return Promise.reject(blad);
		}
	});

	const kopie = (nazwa: string) => {
		let wpisy = magazyn.get(nazwa);
		if (!wpisy) {
			wpisy = new Map();
			magazyn.set(nazwa, wpisy);
		}
		return wpisy;
	};

	const caches = {
		// Otwarcie pamięci kończy się dopiero w następnym zadaniu, jak odczyt z dysku w przeglądarce. Dzięki temu odpowiedź z sieci
		// zdąży trafić do przeglądarki (która zaczyna czytać treść), zanim worker dostanie pamięć — clone() zrobione dopiero po
		// caches.open() rozbiłoby się wtedy o zajętą treść („body already used”), a nie przeszło przypadkiem.
		open: async (nazwa: string) => {
			await new Promise((resolve) => setImmediate(resolve));
			return {
				// Jak prawdziwe Cache.put: czyta treść odpowiedzi (druga próba odczytu skończyłaby się błędem).
				put: async (zapytanie: string | Zapytanie, odpowiedz: Response) => {
					if (zapisPada) throw new DOMException("Brak miejsca w pamięci przeglądarki.", "QuotaExceededError");
					kopie(nazwa).set(adresAbsolutny(zapytanie), {
						status: odpowiedz.status,
						przekierowana: odpowiedz.redirected,
						naglowki: Object.fromEntries(odpowiedz.headers),
						tresc: await odpowiedz.text(),
					});
				},
			};
		},
		keys: async () => [...magazyn.keys()],
		delete: async (nazwa: string) => magazyn.delete(nazwa),
		match: async (zapytanie: string | Zapytanie) => {
			const klucz = adresAbsolutny(zapytanie);
			for (const wpisy of magazyn.values()) {
				const wpis = wpisy.get(klucz);
				if (!wpis) continue;
				const odpowiedz = new Response(wpis.tresc, { status: wpis.status, headers: wpis.naglowki });
				return wpis.przekierowana ? poPrzekierowaniu(odpowiedz) : odpowiedz;
			}
			return undefined;
		},
	};

	const sandbox = {
		self: {
			addEventListener: (typ: string, obsluga: (zdarzenie: ZdarzenieAtrapa) => void) => {
				obslugi.set(typ, [...(obslugi.get(typ) ?? []), obsluga]);
			},
			skipWaiting,
			clients: { claim },
		},
		location: { origin: ORIGIN },
		caches,
		fetch: fetchAtrapa,
		Response,
		URL,
		// Liczy się setTimeout z chwili wywołania, żeby fałszywe zegary włączone w teście działały też w workerze.
		setTimeout: (funkcja: (...argumenty: unknown[]) => void, ms: number, ...argumenty: unknown[]) => globalThis.setTimeout(funkcja, ms, ...argumenty),
	};
	vm.createContext(sandbox);
	// Stałe workera bierzemy z kontekstu vm (wyrażenie na końcu kodu), a nie z tekstu pliku.
	const stale = vm.runInContext(`${KOD_WORKERA}\n;({ CACHE_NAME, WAZNE, POZOSTALE, LIMIT_SIECI_MS });`, sandbox, {
		filename: "public/sw.js",
	}) as { CACHE_NAME: string; WAZNE: string[]; POZOSTALE: string[]; LIMIT_SIECI_MS: number };

	function wyslij(typ: string, zapytanie?: Zapytanie) {
		const zdarzenie = new ZdarzenieAtrapa(zapytanie);
		for (const obsluga of obslugi.get(typ) ?? []) obsluga(zdarzenie);
		zdarzenie.zakoncz();
		return zdarzenie;
	}

	return {
		stale,
		skipWaiting,
		claim,
		fetch: fetchAtrapa,
		wywolania,
		ustawSiec(nowa: Siec) {
			siec = nowa;
		},
		/** Od teraz zapis do pamięci kończy się błędem (np. brak miejsca). */
		zepsujZapis() {
			zapisPada = true;
		},
		install: () => wyslij("install"),
		activate: () => wyslij("activate"),
		fetchZdarzenie: (zapytanie: Zapytanie) => wyslij("fetch", zapytanie),
		/** Wstawia kopię prosto do pamięci (bez udziału workera). */
		wstawKopie(adres: string, tresc: string, nazwa = stale.CACHE_NAME, status = 200) {
			kopie(nazwa).set(adresAbsolutny(adres), { status, tresc, przekierowana: false, naglowki: {} });
		},
		kopia: (adres: string, nazwa = stale.CACHE_NAME) => magazyn.get(nazwa)?.get(adresAbsolutny(adres))?.tresc,
		/** Cały wpis z bieżącej pamięci: status, treść, nagłówki i ślad przekierowania. */
		wpis: (adres: string) => magazyn.get(stale.CACHE_NAME)?.get(adresAbsolutny(adres)),
		adresyWCache: (nazwa = stale.CACHE_NAME) => [...(magazyn.get(nazwa)?.keys() ?? [])],
		nazwyCache: () => [...magazyn.keys()],
	};
}

// Stałe do tabel testów (test.each liczy się przy wczytaniu pliku, przed pierwszym testem).
const STALE = uruchomWorkera().stale;

beforeEach(() => {
	// Tylko setTimeout i clearTimeout: LIMIT_SIECI_MS przechodzi bez czekania, a mikrozadania idą normalnie.
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
	vi.useRealTimers();
});

describe("install", () => {
	test("woła skipWaiting, żeby nowy worker nie czekał na zamknięcie kart (M7)", async () => {
		const worker = uruchomWorkera();
		worker.ustawSiec((adres) => new Response(`ok ${adres}`));

		await worker.install().czekaj();

		expect(
			worker.skipWaiting,
			"public/sw.js, install: brak self.skipWaiting() — po wdrożeniu nowy worker czeka na zamknięcie wszystkich kart i odwiedzający zostaje przy starej wersji"
		).toHaveBeenCalledTimes(1);
	});

	test("pobiera każdy adres z WAZNE i POZOSTALE z opcją cache: 'reload' (M9)", async () => {
		const worker = uruchomWorkera();
		worker.ustawSiec((adres) => new Response(`ok ${adres}`));

		await worker.install().czekaj();

		const oczekiwane = [...STALE.WAZNE, ...STALE.POZOSTALE].map(adresAbsolutny).sort();
		expect(worker.wywolania.map((wywolanie) => wywolanie.adres).sort(), "public/sw.js, install: nie pobrał wszystkich adresów z WAZNE i POZOSTALE").toEqual(oczekiwane);
		const bezReload = worker.wywolania.filter((wywolanie) => wywolanie.opcje?.cache !== "reload").map((wywolanie) => wywolanie.adres);
		expect(
			bezReload,
			`public/sw.js, zapiszWCache: pobiera adresy bez { cache: 'reload' } — worker zapisze starą wersję z pamięci HTTP przeglądarki zamiast świeżej: ${bezReload.join(", ")}`
		).toEqual([]);
	});

	// Cloudflare przekierowuje /offline.html na /offline. Podgląd testowy tego nie robi, więc testy e2e tego nie złapią.
	test("strona offline pobrana po przekierowaniu otwiera się bez sieci (M5)", async () => {
		const worker = uruchomWorkera();
		const adresOffline = adresAbsolutny("/offline.html");
		const csp = "default-src 'self'";
		worker.ustawSiec((adres) =>
			adres === adresOffline
				? poPrzekierowaniu(new Response("Jesteś offline", { headers: { "content-security-policy": csp } }))
				: new Response(`ok ${adres}`)
		);
		await worker.install().czekaj();

		worker.ustawSiec(() => {
			throw new TypeError("Failed to fetch");
		});
		const zdarzenie = worker.fetchZdarzenie(nawigacja("/nowa-strona/"));

		await expect(
			zdarzenie.tresc,
			"public/sw.js, zapiszWCache / bezPrzekierowania: bez sieci przeglądarka nie dostaje strony „Jesteś offline” — do pamięci trafiła odpowiedź po przekierowaniu, której nawigacja nie przyjmie"
		).resolves.toBe("Jesteś offline");
		const zapisana = worker.wpis("/offline.html");
		expect(zapisana?.status, "public/sw.js, bezPrzekierowania: kopia strony offline ma inny status niż 200").toBe(200);
		expect(zapisana?.przekierowana, "public/sw.js, bezPrzekierowania: w pamięci został ślad przekierowania (redirected) — Chromium odrzuci taką odpowiedź przy nawigacji").toBe(false);
		expect(
			zapisana?.naglowki["content-security-policy"],
			"public/sw.js, bezPrzekierowania: czysta kopia zgubiła nagłówki z serwera (m.in. CSP z public/_headers) — przekaż headers: odpowiedz.headers"
		).toBe(csp);
	});

	test.each([404, 500])("odpowiedź %i dla pliku z POZOSTALE nie trafia do pamięci, a instalacja się udaje (M10)", async (status) => {
		const worker = uruchomWorkera();
		const pomijany = adresAbsolutny(STALE.POZOSTALE[1]);
		worker.ustawSiec((adres) => (adres === pomijany ? new Response("strona błędu", { status }) : new Response(`ok ${adres}`)));

		const instalacja = worker.install();
		await expect(instalacja.czekaj(), `public/sw.js, install: brak jednego pliku z POZOSTALE (status ${status}) przerwał instalację — reszta zapisuje się „na ile się uda”`).resolves.toBeDefined();

		const zapisane = worker.adresyWCache();
		expect(zapisane, `public/sw.js, zapiszWCache: do pamięci trafiła odpowiedź ${status} dla ${pomijany}`).not.toContain(pomijany);
		expect(zapisane.length, "public/sw.js, install: pozostałe pliki nie zostały zapisane").toBe(STALE.WAZNE.length + STALE.POZOSTALE.length - 1);
	});

	const awarie: Array<[string, string]> = STALE.WAZNE.flatMap((wazny) => [
		[wazny, "sieć zawodzi"],
		[wazny, "serwer odpowiada 404"],
	]);
	test.each(awarie)("%s z WAZNE: gdy %s, instalacja kończy się błędem (M11)", async (wazny, powod) => {
		const worker = uruchomWorkera();
		const zepsuty = adresAbsolutny(wazny);
		worker.ustawSiec((adres) => {
			if (adres !== zepsuty) return new Response(`ok ${adres}`);
			if (powod === "sieć zawodzi") throw new TypeError("Failed to fetch");
			return new Response("nie ma", { status: 404 });
		});

		await expect(
			worker.install().czekaj(),
			`public/sw.js, install: instalacja udała się mimo że ${wazny} (WAZNE) nie został pobrany (${powod}) — worker bez strony offline zastąpiłby poprzednią wersję`
		).rejects.toHaveProperty("message");
	});
});

describe("activate", () => {
	test("usuwa wszystkie pamięci poza bieżącą i zostawia jej zawartość (M1)", async () => {
		const worker = uruchomWorkera();
		const { CACHE_NAME } = worker.stale;
		worker.wstawKopie("/stara", "z poprzedniej wersji", "foto-v0");
		worker.wstawKopie("/inna", "z cudzej pamięci", "cos-innego");
		worker.wstawKopie("/faq/", "bieżąca kopia", CACHE_NAME);

		await worker.activate().czekaj();

		expect(worker.nazwyCache(), "public/sw.js, activate: stare pamięci (poza CACHE_NAME) zostały — odwiedzający trzyma nieużywane dane i nie dostaje świeżych plików").toEqual([CACHE_NAME]);
		expect(worker.kopia("/faq/"), "public/sw.js, activate: usunięto też bieżącą pamięć (CACHE_NAME)").toBe("bieżąca kopia");
	});

	test("woła clients.claim po usunięciu starych pamięci (M8)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/stara", "z poprzedniej wersji", "foto-v0");
		worker.wstawKopie("/faq/", "bieżąca kopia");
		let pamieciPrzyClaim: string[] = [];
		worker.claim.mockImplementation(() => {
			pamieciPrzyClaim = worker.nazwyCache();
		});

		await worker.activate().czekaj();

		expect(worker.claim, "public/sw.js, activate: brak self.clients.claim() — nowy worker nie przejmuje otwartych kart, a odwiedzający zostaje przy starej wersji do ich zamknięcia").toHaveBeenCalledTimes(1);
		expect(pamieciPrzyClaim, "public/sw.js, activate: clients.claim wywołane przed usunięciem starych pamięci").toEqual([worker.stale.CACHE_NAME]);
	});
});

describe("fetch: zapytania, których worker nie obsługuje", () => {
	const obce: Array<[string, Zapytanie]> = [
		["inna domena, nawigacja", { url: "https://example.com/", method: "GET", mode: "navigate", destination: "document" }],
		["inna domena, skrypt", { url: "https://challenges.cloudflare.com/turnstile/v0/api.js", method: "GET", mode: "no-cors", destination: "script" }],
		["ta sama domena po http", { url: "http://balansbieli.pl/faq/", method: "GET", mode: "navigate", destination: "document" }],
		["subdomena", { url: "https://cdn.balansbieli.pl/zdjecie.jpg", method: "GET", mode: "no-cors", destination: "image" }],
	];
	test.each(obce)("zapytanie do innej domeny (%s) zostaje przy przeglądarce (M3)", (_opis, zapytanie) => {
		const worker = uruchomWorkera();

		const zdarzenie = worker.fetchZdarzenie(zapytanie);

		expect(zdarzenie.respondWith, `public/sw.js, fetch: worker przejął zapytanie do innej domeny (${zapytanie.url}) — analityka, Turnstile i obce zasoby mają iść prosto do przeglądarki`).not.toHaveBeenCalled();
		expect(worker.fetch, "public/sw.js, fetch: worker wysłał zapytanie do innej domeny").not.toHaveBeenCalled();
	});

	test.each(["/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js", "/cdn-cgi/challenge-platform/scripts/jsd/main.js"])(
		"skrypt Cloudflare %s zostaje przy przeglądarce (K9)",
		(sciezka) => {
			const worker = uruchomWorkera();

			const zdarzenie = worker.fetchZdarzenie(zasob(sciezka, "script"));

			expect(
				zdarzenie.respondWith,
				`public/sw.js, fetch: worker przejął ${sciezka} — obsluzZasob zapisze skrypt Cloudflare, a odwiedzający zostanie przy jego starej wersji do zmiany CACHE_NAME`
			).not.toHaveBeenCalled();
			expect(worker.fetch, `public/sw.js, fetch: worker sam pobrał ${sciezka}`).not.toHaveBeenCalled();
		}
	);

	test.each(["POST", "PUT", "DELETE"])("zapytanie %s (nawigacja z formularza) zostaje przy przeglądarce (M4)", (metoda) => {
		const worker = uruchomWorkera();

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/kontakt/", metoda));

		expect(zdarzenie.respondWith, `public/sw.js, fetch: worker przejął zapytanie ${metoda} — wysyłka formularza musi iść prosto do serwera`).not.toHaveBeenCalled();
		expect(worker.fetch, "public/sw.js, fetch: worker wysłał zapytanie, które nie jest GET").not.toHaveBeenCalled();
	});
});

describe("fetch: strony HTML (nawigacja)", () => {
	test("odpowiedź 200 zastępuje kopię strony (kontrola dodatnia dla M2)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/faq/", "stara wersja");
		worker.ustawSiec(() => new Response("nowa wersja", { status: 200 }));

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/faq/"));
		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: przeglądarka nie dostała treści z sieci").toBe("nowa wersja");
		await zdarzenie.czekaj();

		expect(worker.kopia("/faq/"), "public/sw.js, obsluzNawigacje: odpowiedź 200 nie zastąpiła kopii w pamięci (clone() po tym, jak przeglądarka zaczęła czytać treść?)").toBe("nowa wersja");
	});

	test("błąd zapisu kopii (np. brak miejsca) nie jest połykany, a strona i tak dochodzi do przeglądarki", async () => {
		const worker = uruchomWorkera();
		worker.zepsujZapis();
		worker.ustawSiec(() => new Response("nowa wersja", { status: 200 }));

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/faq/"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: błąd zapisu kopii zepsuł odpowiedź dla przeglądarki").toBe("nowa wersja");
		await expect(
			zdarzenie.czekaj(),
			"public/sw.js, obsluzNawigacje: błąd zapisu kopii został połknięty (catch na całym łańcuchu) — obietnica z waitUntil kończy się powodzeniem i nikt nie widzi, że kopia się nie odświeża"
		).rejects.toMatchObject({ name: "QuotaExceededError" });
	});

	test.each([404, 500])("odpowiedź %i nie nadpisuje kopii strony i nie tworzy nowej (M2)", async (status) => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/faq/", "stara wersja");
		worker.ustawSiec(() => new Response("strona błędu", { status }));

		for (const sciezka of ["/faq/", "/nowa-strona/"]) {
			const zdarzenie = worker.fetchZdarzenie(nawigacja(sciezka));
			await zdarzenie.odpowiedz;
			await zdarzenie.czekaj();
		}

		expect(worker.kopia("/faq/"), `public/sw.js, obsluzNawigacje: odpowiedź ${status} nadpisała kopię strony — strona błędu zastąpiłaby działającą`).toBe("stara wersja");
		expect(worker.kopia("/nowa-strona/"), `public/sw.js, obsluzNawigacje: odpowiedź ${status} została zapisana jako kopia strony`).toBeUndefined();
	});

	test("sieć wolniejsza niż LIMIT_SIECI_MS: przeglądarka dostaje kopię, a późna odpowiedź 200 podmienia kopię bez InvalidStateError (D11)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/faq/", "stara wersja");
		const siec = odlozona<Response>();
		worker.ustawSiec(() => siec.obietnica);

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/faq/"));
		await vi.advanceTimersByTimeAsync(worker.stale.LIMIT_SIECI_MS);
		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: po limicie czasu przeglądarka nie dostała kopii z pamięci").toBe("stara wersja");

		// Obsługa zdarzenia jest już skończona, a odpowiedź (kopia) oddana. Teraz sieć w końcu odpowiada.
		siec.rozwiaz(new Response("nowa wersja", { status: 200 }));
		await zdarzenie.czekaj();
		await vi.advanceTimersByTimeAsync(0);

		expect(
			zdarzenie.wyjatki.map((blad) => blad.name),
			"public/sw.js, obsluzNawigacje: event.waitUntil wołane po zakończeniu obsługi zdarzenia (w .then po odpowiedzi sieci) rzuca InvalidStateError — wołaj je od razu, przed pierwszym await"
		).toEqual([]);
		expect(worker.kopia("/faq/"), "public/sw.js, obsluzNawigacje: późna odpowiedź 200 z sieci nie podmieniła kopii w pamięci").toBe("nowa wersja");
	});

	test("5xx przy kopii w pamięci: przeglądarka dostaje kopię, a kopia zostaje (D17)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/faq/", "stara wersja");
		worker.ustawSiec(() => new Response("Awaria serwera", { status: 503 }));

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/faq/"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: przy błędzie serwera (5xx) worker oddał stronę błędu zamiast kopii z pamięci").toBe("stara wersja");
		await zdarzenie.czekaj();
		expect(worker.kopia("/faq/")).toBe("stara wersja");
	});

	test("5xx bez kopii w pamięci: przeglądarka dostaje odpowiedź serwera, a nie stronę offline (D17)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/offline.html", "Jesteś offline");
		worker.ustawSiec(() => new Response("Awaria serwera", { status: 503 }));

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/nowa-strona/"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: bez kopii worker ma oddać odpowiedź serwera — sieć działa, więc „Jesteś offline” byłoby nieprawdą").toBe("Awaria serwera");
		expect((await zdarzenie.odpowiedz)?.status).toBe(503);
	});

	test("404 z sieci idzie do przeglądarki mimo kopii w pamięci (D17: tylko 5xx ustępuje kopii)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/usunieta/", "stara wersja");
		worker.ustawSiec(() => new Response("Nie znaleziono", { status: 404 }));

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/usunieta/"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: usunięta strona (404) pokazała starą kopię zamiast 404").toBe("Nie znaleziono");
	});

	test("adres bez ukośnika, sieć zawodzi: przeglądarka dostaje kopię z ukośnikiem (D12)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/galeria/", "galeria z pamięci");
		worker.wstawKopie("/offline.html", "Jesteś offline");

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/galeria"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: bez sieci adres /galeria nie korzysta z kopii /galeria/").toBe("galeria z pamięci");
	});

	test("adres bez ukośnika, sieć zwleka: przeglądarka dostaje kopię z ukośnikiem (D12)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/galeria/", "galeria z pamięci");
		worker.ustawSiec(() => new Promise<Response>(() => {}));

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/galeria"));
		await vi.advanceTimersByTimeAsync(worker.stale.LIMIT_SIECI_MS);

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: gdy sieć zwleka, adres /galeria nie korzysta z kopii /galeria/").toBe("galeria z pamięci");
	});

	test("adres z parametrem i bez ukośnika też korzysta z kopii z ukośnikiem (D12)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/galeria/", "galeria z pamięci");

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/galeria?fbclid=abc"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: adres /galeria?fbclid=… nie korzysta z kopii /galeria/").toBe("galeria z pamięci");
	});

	test("ścieżka z kropką w ostatnim fragmencie (plik) nie szuka kopii z ukośnikiem (D12)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/regulamin.pdf/", "zła kopia");
		worker.wstawKopie("/offline.html", "Jesteś offline");

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/regulamin.pdf"));

		expect(await zdarzenie.tresc, "public/sw.js, obsluzNawigacje: dla pliku (kropka w ostatnim fragmencie) worker szuka kopii z ukośnikiem na końcu").toBe("Jesteś offline");
	});

	// Przy włączonym „Email Address Obfuscation” Cloudflare podmienia linki z adresem e-mail na /cdn-cgi/l/email-protection.
	test("nawigacja pod /cdn-cgi/ (link z ukrytym adresem e-mail) bez sieci dostaje stronę offline (K9)", async () => {
		const worker = uruchomWorkera();
		worker.wstawKopie("/offline.html", "Jesteś offline");

		const zdarzenie = worker.fetchZdarzenie(nawigacja("/cdn-cgi/l/email-protection"));

		expect(
			await zdarzenie.tresc,
			"public/sw.js, fetch: nawigacja pod /cdn-cgi/ omija workera — bez sieci zamiast strony „Jesteś offline” przeglądarka pokaże własny błąd"
		).toBe("Jesteś offline");
	});
});

describe("fetch: pliki (obrazki, style, skrypty, czcionki)", () => {
	const typy = ["image", "style", "script", "font"];

	test.each(typy)("plik typu %s z odpowiedzią 200 trafia do pamięci (kontrola dodatnia dla M2 i M6)", async (typ) => {
		const worker = uruchomWorkera();
		worker.ustawSiec(() => new Response("treść pliku", { status: 200 }));

		const zdarzenie = worker.fetchZdarzenie(zasob("/_astro/plik.abc123", typ));
		await zdarzenie.odpowiedz;
		await zdarzenie.czekaj();

		expect(worker.kopia("/_astro/plik.abc123"), `public/sw.js, obsluzZasob: plik typu ${typ} z odpowiedzią 200 nie trafił do pamięci`).toBe("treść pliku");
	});

	const bledy = typy.flatMap((typ) => [404, 500].map((status): [string, number] => [typ, status]));
	test.each(bledy)("plik typu %s z odpowiedzią %i nie trafia do pamięci (M2)", async (typ, status) => {
		const worker = uruchomWorkera();
		worker.ustawSiec(() => new Response("strona błędu", { status }));

		const zdarzenie = worker.fetchZdarzenie(zasob("/_astro/plik.abc123", typ));
		await zdarzenie.odpowiedz;
		await zdarzenie.czekaj();

		expect(worker.kopia("/_astro/plik.abc123"), `public/sw.js, obsluzZasob: do pamięci trafiła odpowiedź ${status} dla pliku typu ${typ}`).toBeUndefined();
		expect(await zdarzenie.tresc, "public/sw.js, obsluzZasob: przeglądarka nie dostała odpowiedzi z sieci").toBe("strona błędu");
	});

	// Do pamięci mają trafiać tylko obrazki, style, skrypty i czcionki (TYPY_DO_ZAPISU), a nie pliki innych typów,
	// np. odpowiedzi na fetch() ze strony (destination to wtedy pusty tekst).
	test.each(["", "manifest", "audio"])("plik innego typu (%j) z odpowiedzią 200 nie trafia do pamięci (M6)", async (typ) => {
		const worker = uruchomWorkera();
		worker.ustawSiec(() => new Response("treść pliku", { status: 200 }));

		const zdarzenie = worker.fetchZdarzenie(zasob("/dane.json", typ));
		await zdarzenie.odpowiedz;
		await zdarzenie.czekaj();

		expect(worker.kopia("/dane.json"), `public/sw.js, obsluzZasob: do pamięci trafił plik typu ${JSON.stringify(typ)} — zapisujemy tylko image, style, script i font (TYPY_DO_ZAPISU)`).toBeUndefined();
		expect(await zdarzenie.tresc).toBe("treść pliku");
	});
});

// Wpisy z WAZNE i POZOSTALE, które nie są podstronami (nie kończą się na „/”), to pliki z public/. Podstrony sprawdza
// tests/jednostkowe/strony.test.ts. Literówka w nazwie pliku nie wywala niczego: zapiszWCache dla POZOSTALE idzie przez
// Promise.allSettled, więc instalacja się udaje, a plik po prostu nie trafia do trybu offline.
describe("lista plików w public/sw.js (S18)", () => {
	const pliki = [...STALE.WAZNE, ...STALE.POZOSTALE].filter((wpis) => !wpis.endsWith("/"));

	test("zawiera pliki do sprawdzenia", () => {
		expect(pliki.length, "WAZNE i POZOSTALE w public/sw.js nie mają żadnego wpisu z plikiem — czy ktoś zmienił ich układ? Popraw tests/integracyjne/service-worker.test.ts").toBeGreaterThan(0);
	});

	test("nie ma plików PNG ani JPG (K8)", () => {
		const obrazki = pliki.filter((wpis) => /\.(png|jpe?g)$/i.test(wpis));
		expect(
			obrazki,
			`public/sw.js (WAZNE / POZOSTALE): ${obrazki.join(", ")} — strona tych obrazków nie wyświetla, a każdy odwiedzający pobierałby je na zapas`
		).toEqual([]);
	});

	test.each(pliki)("%s istnieje jako plik w public/", (wpis) => {
		const sciezka = join(process.cwd(), "public", wpis);
		expect(
			existsSync(sciezka) && statSync(sciezka).isFile(),
			`public/sw.js (WAZNE / POZOSTALE): wpis „${wpis}” nie istnieje jako plik w public/ — literówka? Instalacja workera połknie ten błąd, a plik nie trafi do trybu offline`
		).toBe(true);
	});
});
