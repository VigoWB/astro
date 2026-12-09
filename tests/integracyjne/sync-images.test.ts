import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { imageMetadata } from "astro/assets/utils";
import exifr from "exifr";
import piexif from "piexifjs";
import sharp from "sharp";
import { describe, expect, test, vi } from "vitest";
import {
	dekoderPikseli,
	listaZBazy,
	ostrzezenieOdczytuExif,
	pikseleIObrotBezZmian,
	plikiDoWgrania,
	POLA_EXIF_DO_BAZY,
	POLA_EXIF_GALERII,
	POLA_GALERII,
	segmentyJpeg,
	sprawdzCzyszczenie,
	sprawdzPlik,
	tekstGalerii,
	wczytajListe,
	wyczyscExifDoR2,
	zapiszListeWBazie,
	zapiszPodmianeWBazie,
} from "../../scripts/sync-images-funkcje.mjs";

// Funkcje sync-images razem z prawdziwymi bibliotekami: czyszczenie plików do R2 na prawdziwych JPG-ach
// (sharp + piexifjs + exifr) i obieg galeria.json → baza SQLite → galeria.json.
// Baza jest w pamięci (":memory:") — test nie dotyka data/galeria.db, src/data/galeria.json ani R2.

// --- Pliki testowe do czyszczenia ---
// Składane z sharp (obraz), piexifjs (EXIF) i ręcznie doklejonych segmentów. W każdym polu, które ma
// zniknąć, leży napis-wartownik — po czyszczeniu żadnego nie może być w pliku. Bajty zapisane kodami.

const KLUCZ = "zdjecia/DSC_1.jpg";
// Wersja i nazwa pliku, które skrypt podaje do plikiDoWgrania() (przygotujDoWgrania w sync-images.mjs) — trafiają do komunikatu błędu.
const WERSJA_I_NAZWA = { wersja: "po" as const, nazwa: "DSC_1.jpg" };
// Koniec każdego komunikatu o pliku, którego nie da się wyczyścić (bladCzyszczenia w module), wpisany z ręki.
const DOPISEK_CZYSZCZENIA =
	" — nie wysyłam pliku, w którym mogłyby zostać dane prywatne (GPS, numer seryjny, autor). Wyeksportuj zdjęcie jeszcze raz jako JPG i spróbuj ponownie.";

const WARTOWNICY = [
	"SERIAL-AB12CD", // BodySerialNumber
	"OBIEKTYW-998877", // LensSerialNumber
	"SERIAL-DNG-C62F", // CameraSerialNumber
	"MAKERNOTE-SEKRET", // MakerNote
	"WLASCICIEL-JAN", // CameraOwnerName
	"UNIKALNE-ID-42", // ImageUniqueID
	"AUTOR-ARTIST", // Artist
	"PRAWA-COPYRIGHT", // Copyright
	"KOMENTARZ-USERCOMMENT", // UserComment
	"OPIS-IMAGEDESCRIPTION", // ImageDescription
	"KOMPUTER-HOST", // HostComputer
	"PROGRAM-SOFTWARE", // Software
	"2026:10:27 10:00:00", // DateTime (data zapisu przez program)
	"MINIATURA-EXIF", // miniatura z 1st IFD
	"XMP-SERIAL-777", // XMP: aux:SerialNumber
	"XMP-AUTOR", // XMP: dc:creator
	"XMP-ROZSZERZONY", // rozszerzony XMP
	"IPTC-AUTOR", // IPTC: By-line
	"IPTC-MIASTO", // IPTC: City
	"KOMENTARZ-COM", // COM
	"MPF-DANE", // APP2 MPF
	"C2PA-MANIFEST", // APP11 (Content Credentials)
	"MINIATURA-JFXX", // APP0 JFXX
	"PODGLAD-PO-EOI", // drugi JPEG doklejony za końcem obrazu (podgląd z aparatu)
	"MOTION-PHOTO", // film doklejony za końcem obrazu (Motion Photo z telefonu)
];

// Pola z białej listy pod nazwami z exifr (posortowane).
const POLA_EXIFR = {
	ifd0: ["Make", "Model", "Orientation"],
	exif: ["CreateDate", "DateTimeOriginal", "ExposureTime", "FNumber", "FocalLength", "ISO", "LensInfo", "LensMake", "LensModel"],
};

// Bez DNL: plik z tym znacznikiem czyszczenie odrzuca (testy R2-DNL niżej).
const SEGMENTY_Z_LISTY = /^(SOI|APP0 JFIF|APP1 Exif|APP2 ICC_PROFILE|APP14 Adobe|DQT|DHT|DRI|DAC|SOF\d+|SOS|EOI)$/;

const binarnie = (b: Buffer) => b.toString("binary");
const zBinarnego = (s: string) => Buffer.from(s, "binary");
const zExif = (jpeg: Buffer, exif: object) => zBinarnego(piexif.insert(piexif.dump(exif), binarnie(jpeg)));

function segment(znacznik: number, dane: Buffer | string): Buffer {
	const d = typeof dane === "string" ? Buffer.from(dane, "latin1") : dane;
	return Buffer.concat([Buffer.from([0xff, znacznik, (d.length + 2) >> 8, (d.length + 2) & 0xff]), d]);
}

const wstaw = (b: Buffer, pozycja: number, ...czesci: Buffer[]) =>
	Buffer.concat([b.subarray(0, pozycja), ...czesci, b.subarray(pozycja)]);

// Pozycja tuż za segmentami APPn na początku pliku (przed DQT).
function zaSegmentamiApp(b: Buffer): number {
	let i = 2;
	while (b[i] === 0xff && b[i + 1] >= 0xe0 && b[i + 1] <= 0xef) i += 2 + b.readUInt16BE(i + 2);
	return i;
}

// Pozycja pierwszego SOS — po długościach segmentów, bo miniatura w EXIF-ie też ma bajty FF DA.
function pierwszySos(b: Buffer): number {
	let i = 2;
	while (b[i + 1] !== 0xda) i += 2 + b.readUInt16BE(i + 2);
	return i;
}

// Obraz z gradientem i szumem: dużo bajtów FF w danych skanu i bogate tabele Huffmana.
function obraz(szerokosc: number, wysokosc: number, ziarno = 1) {
	const piksele = Buffer.alloc(szerokosc * wysokosc * 3);
	let s = ziarno;
	for (let i = 0; i < piksele.length; i += 3) {
		const x = (i / 3) % szerokosc;
		const y = Math.floor(i / 3 / szerokosc);
		s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
		const szum = (s >> 16) & 63;
		piksele[i] = ((x * 255) / szerokosc + szum) & 255;
		piksele[i + 1] = ((y * 255) / wysokosc + szum) & 255;
		piksele[i + 2] = ((x + y) & 255) ^ szum;
	}
	return sharp(piksele, { raw: { width: szerokosc, height: wysokosc, channels: 3 } });
}

const GPS_POZNAN = {
	[piexif.GPSIFD.GPSLatitudeRef]: "N",
	[piexif.GPSIFD.GPSLatitude]: [
		[52, 1],
		[24, 1],
		[0, 1],
	],
	[piexif.GPSIFD.GPSLongitudeRef]: "E",
	[piexif.GPSIFD.GPSLongitude]: [
		[16, 1],
		[55, 1],
		[0, 1],
	],
};

// XMP z GPS, numerem seryjnym i autorem — tak potrafi zapisać Lightroom.
const XMP =
	"http://ns.adobe.com/xap/1.0/\x00" +
	'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
	'<rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" xmlns:aux="http://ns.adobe.com/exif/1.0/aux/" ' +
	'xmlns:dc="http://purl.org/dc/elements/1.1/" exif:GPSLatitude="52,24.0N" exif:GPSLongitude="16,55.0E" aux:SerialNumber="XMP-SERIAL-777">' +
	"<dc:creator><rdf:Seq><rdf:li>XMP-AUTOR</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>";

function rozszerzonyXmp(): Buffer {
	const tresc = Buffer.from('<x:xmpmeta xmlns:x="adobe:ns:meta/"><!-- XMP-ROZSZERZONY --></x:xmpmeta>');
	const dlugosci = Buffer.alloc(8); // pełna długość rozszerzonego XMP i przesunięcie tej części
	dlugosci.writeUInt32BE(tresc.length, 0);
	return Buffer.concat([Buffer.from("http://ns.adobe.com/xmp/extension/\x00" + "0".repeat(32), "latin1"), dlugosci, tresc]);
}

// APP13 "Photoshop 3.0" z blokiem IPTC (8BIM 0x0404): autor (2:80) i miasto (2:90).
function iptc(): Buffer {
	const pole = (numer: number, tekst: string) =>
		Buffer.concat([Buffer.from([0x1c, 0x02, numer, 0x00, tekst.length]), Buffer.from(tekst)]);
	const dane = Buffer.concat([pole(80, "IPTC-AUTOR"), pole(90, "IPTC-MIASTO")]);
	const dlugosc = Buffer.alloc(4);
	dlugosc.writeUInt32BE(dane.length);
	return Buffer.concat([Buffer.from("Photoshop 3.0\x008BIM\x04\x04\x00\x00", "latin1"), dlugosc, dane, Buffer.alloc(dane.length % 2)]);
}

// Zdjęcie „jak z aparatu i Lightrooma naraz”: EXIF (MM) ze wszystkim, co ma zniknąć, JFIF z miniaturą,
// XMP, rozszerzony XMP, IPTC, COM, MPF, C2PA i JFXX, a za końcem obrazu podgląd z aparatu i „Motion Photo”.
async function zdjecieZAparatu({ progresywny = false, icc }: { progresywny?: boolean; icc?: string } = {}): Promise<Buffer> {
	let bazowy = obraz(320, 240);
	if (icc) bazowy = bazowy.withIccProfile(icc);
	const miniatura = wstaw(await obraz(16, 12, 7).jpeg().toBuffer(), 2, segment(0xfe, "MINIATURA-EXIF"));
	let plik = zExif(await bazowy.jpeg({ quality: 90, progressive: progresywny }).toBuffer(), {
		"0th": {
			[piexif.ImageIFD.Make]: "NIKON CORPORATION",
			[piexif.ImageIFD.Model]: "NIKON D7500",
			[piexif.ImageIFD.Orientation]: 6,
			[piexif.ImageIFD.XResolution]: [300, 1],
			[piexif.ImageIFD.YResolution]: [300, 1],
			[piexif.ImageIFD.ResolutionUnit]: 2,
			[piexif.ImageIFD.Software]: "PROGRAM-SOFTWARE",
			[piexif.ImageIFD.DateTime]: "2026:10:27 10:00:00",
			[piexif.ImageIFD.Artist]: "AUTOR-ARTIST",
			[piexif.ImageIFD.Copyright]: "PRAWA-COPYRIGHT",
			[piexif.ImageIFD.ImageDescription]: "OPIS-IMAGEDESCRIPTION",
			[piexif.ImageIFD.HostComputer]: "KOMPUTER-HOST",
			[piexif.ImageIFD.CameraSerialNumber]: "SERIAL-DNG-C62F",
		},
		Exif: {
			[piexif.ExifIFD.ExposureTime]: [1, 250],
			[piexif.ExifIFD.FNumber]: [56, 10],
			[piexif.ExifIFD.ISOSpeedRatings]: 200,
			[piexif.ExifIFD.DateTimeOriginal]: "2026:10:26 12:00:00",
			[piexif.ExifIFD.DateTimeDigitized]: "2026:10:26 12:00:00",
			[piexif.ExifIFD.FocalLength]: [50, 1],
			[piexif.ExifIFD.LensSpecification]: [
				[50, 1],
				[50, 1],
				[14, 10],
				[14, 10],
			],
			[piexif.ExifIFD.LensMake]: "NIKKOR", // 7 bajtów razem z zerem — następna wartość wymaga dopełnienia
			[piexif.ExifIFD.LensModel]: "50.0 mm f/1.4",
			[piexif.ExifIFD.BodySerialNumber]: "SERIAL-AB12CD",
			[piexif.ExifIFD.LensSerialNumber]: "OBIEKTYW-998877",
			[piexif.ExifIFD.CameraOwnerName]: "WLASCICIEL-JAN",
			[piexif.ExifIFD.ImageUniqueID]: "UNIKALNE-ID-42",
			[piexif.ExifIFD.UserComment]: "ASCII\x00\x00\x00KOMENTARZ-USERCOMMENT",
			[piexif.ExifIFD.MakerNote]: "MAKERNOTE-SEKRET",
		},
		GPS: GPS_POZNAN,
		Interop: { [piexif.InteropIFD.InteroperabilityIndex]: "R03" },
		"1st": { [piexif.ImageIFD.XResolution]: [72, 1], [piexif.ImageIFD.YResolution]: [72, 1], [piexif.ImageIFD.ResolutionUnit]: 2 },
		thumbnail: binarnie(miniatura),
	});
	// JFIF z miniaturą 2×1 (6 bajtów RGB) na samym początku, jak w starych programach.
	const jfif = Buffer.concat([Buffer.from("JFIF\x00\x01\x02\x01\x00\x48\x00\x48\x02\x01", "latin1"), Buffer.from([10, 20, 30, 40, 50, 60])]);
	plik = wstaw(plik, 2, segment(0xe0, jfif));
	const jfxx = Buffer.concat([
		Buffer.from("JFXX\x00\x10", "latin1"),
		wstaw(await obraz(8, 8, 3).jpeg().toBuffer(), 2, segment(0xfe, "MINIATURA-JFXX")),
	]);
	plik = wstaw(
		plik,
		zaSegmentamiApp(plik),
		segment(0xe1, XMP),
		segment(0xe1, rozszerzonyXmp()),
		segment(0xed, iptc()),
		segment(0xfe, "KOMENTARZ-COM"),
		segment(0xe2, "MPF\x00MM\x00\x2a\x00\x00\x00\x08MPF-DANE"),
		segment(0xeb, "JP\x00\x00\x00\x00\x00\x01C2PA-MANIFEST"),
		segment(0xe0, jfxx)
	);
	// Za końcem obrazu: podgląd z aparatu (drugi JPEG z własnym EXIF-em i GPS) i "Motion Photo" (MP4).
	const podglad = zExif(await obraz(32, 24, 5).jpeg().toBuffer(), { "0th": { [piexif.ImageIFD.Make]: "PODGLAD-PO-EOI" }, GPS: GPS_POZNAN });
	return Buffer.concat([plik, podglad, Buffer.from("\x00\x00\x00\x18ftypmp42MOTION-PHOTO", "latin1")]);
}

// Przed drugim SOS dodatkowa tabela DHT (nieużywana: AC nr 3) z bajtami FF D9 w danych.
function zTabelaFfD9MiedzySkanami(b: Buffer): Buffer {
	const drugiSos = b.indexOf(Buffer.from([0xff, 0xda]), pierwszySos(b) + 2);
	const bity = Buffer.alloc(16);
	bity[0] = 1; // jeden kod o długości 1
	bity[1] = 1; // jeden kod o długości 2
	return wstaw(b, drugiSos, segment(0xc4, Buffer.concat([Buffer.from([0x13]), bity, Buffer.from([0xff, 0xd9])])));
}

// EXIF w kolejności bajtów II (Intel: np. Canon, Samsung) złożony ręcznie — sharp.withExif() pomija Orientation.
// Wpisy celowo nie rosnąco, a wartości pod nieparzystymi offsetami: czyszczenie ma to poprawić.
function exifII(): Buffer {
	const t = Buffer.alloc(208);
	t.write("II", 0, "latin1");
	t.writeUInt16LE(42, 2);
	t.writeUInt32LE(8, 4);
	const wpis = (p: number, pole: number, typ: number, ile: number, wartosc: number) => {
		t.writeUInt16LE(pole, p);
		t.writeUInt16LE(typ, p + 2);
		t.writeUInt32LE(ile, p + 4);
		t.writeUInt32LE(wartosc, p + 8);
	};
	// IFD0 pod 8: 6 wpisów (do 85), wartości od 87.
	t.writeUInt16LE(6, 8);
	wpis(10, 0x0112, 3, 1, 6); // Orientation = 6
	wpis(22, 0x010f, 2, 6, 87); // Make
	wpis(34, 0x0110, 2, 15, 93); // Model
	wpis(46, 0x013b, 2, 13, 108); // Artist
	wpis(58, 0x8769, 4, 1, 122); // katalog Exif
	wpis(70, 0x8825, 4, 1, 190); // katalog GPS
	t.write("Canon\x00", 87, "latin1");
	t.write("EOS R6 Mark II\x00", 93, "latin1");
	t.write("AUTOR-ARTIST\x00", 108, "latin1");
	// Katalog Exif pod 122: 2 wpisy (do 151), wartości od 153.
	t.writeUInt16LE(2, 122);
	wpis(124, 0xa434, 2, 16, 153); // LensModel
	wpis(136, 0x9003, 2, 20, 169); // DateTimeOriginal
	t.write("RF50mm F1.8 STM\x00", 153, "latin1");
	t.write("2026:10:26 12:00:00\x00", 169, "latin1");
	// Katalog GPS pod 190: GPSLatitudeRef "N" (krótka wartość w samym wpisie).
	t.writeUInt16LE(1, 190);
	wpis(192, 0x0001, 2, 2, 0);
	t.write("N\x00", 200, "latin1");
	return Buffer.concat([Buffer.from("Exif\x00\x00", "latin1"), t]);
}

async function zdjecieZExifII(): Promise<Buffer> {
	return wstaw(await obraz(60, 40, 9).jpeg().toBuffer(), 2, segment(0xe1, exifII()));
}

// EXIF z exifII() z poprawką w bajtach: uszkodzenia (L4) i powtórzone tagi (L5). Położenia w TIFF-ie (patrz exifII()):
// IFD0 pod 8 (liczba wpisów w 8–9, wpisy co 12 B od 10), kolejno: Orientation, Make, Model, Artist, wskaźnik Exif i wskaźnik GPS,
// za nimi 4 B „następny katalog” (pod 82, tam zaczynałby się 1st IFD z miniaturą). Katalog Exif pod 122 (LensModel w 124,
// DateTimeOriginal w 136), katalog GPS pod 190. Wpis ma: numer pola @0, typ @2, liczbę wartości @4, wartość albo jej offset @8.
// Napisy w pliku: „Canon” pod 87 (6 B), „EOS R6 Mark II” pod 93 (15 B), „AUTOR-ARTIST” pod 108 (13 B), „RF50mm F1.8 STM” pod 153,
// „2026:10:26 12:00:00” pod 169 (20 B). Koniec danych: 208.
const WPIS = { orientation: 10, make: 22, model: 34, artist: 46, wskaznikExif: 58, wskaznikGps: 70 } as const;
const NASTEPNY_PO_IFD0 = 82;
const KATALOG_EXIF = 122;
const WPIS_LENS_MODEL = 124;
const WPIS_DATA_ORYGINALU = 136;
const KATALOG_GPS = 190;
const TEKST_CANON = 87; // „Canon” (6 B)
const TEKST_OBIEKTYWU = 153; // „RF50mm F1.8 STM” (16 B)
const TEKST_DATY = 169; // „2026:10:26 12:00:00” (20 B)
const KONIEC_TIFF = 208;

type PoprawkaExif = (tiff: Buffer) => Buffer | void;

// Poprawka zmienia bajty w miejscu (tiff to widok na te same bajty) albo zwraca dłuższy TIFF, który zastępuje oryginalny.
async function zdjecieZPoprawionymExif(popraw: PoprawkaExif): Promise<Buffer> {
	const exif = exifII();
	const nowy = popraw(exif.subarray(6));
	const segmentExif = nowy ? Buffer.concat([exif.subarray(0, 6), nowy]) : exif;
	return wstaw(await obraz(60, 40, 9).jpeg().toBuffer(), 2, segment(0xe1, segmentExif));
}

// Wpis katalogu zapisany od nowa pod offsetem `p` (kolejność bajtów II, jak w exifII()).
function ustawWpis(t: Buffer, p: number, pole: number, typ: number, ile: number, wartosc: number) {
	t.writeUInt16LE(pole, p);
	t.writeUInt16LE(typ, p + 2);
	t.writeUInt32LE(ile, p + 4);
	t.writeUInt32LE(wartosc, p + 8);
}

// Wpis `p` zapisany od nowa z wartością dopisaną za końcem danych exifII() (pod KONIEC_TIFF) — na wartości, które nie mieszczą się
// w miejscu starych napisów. Tylko wartości dłuższe niż 4 B: krótsza leży w samym wpisie, a offset zostałby odczytany jako wartość.
const zDopisanaWartoscia =
	(p: number, pole: number, typ: number, ile: number, wartosc: Buffer): PoprawkaExif =>
	(tiff) => {
		if (wartosc.length <= 4) throw new Error("wartość do 4 B leży w samym wpisie — zapisz ją przez ustawWpis()");
		const t = Buffer.concat([tiff, wartosc]);
		ustawWpis(t, p, pole, typ, ile, KONIEC_TIFF);
		return t;
	};

// Make „NIKON”, a za znakiem NUL schowany tekst (E2: przed zmianą czyszczenia trafiał do R2 razem z polem).
const MAKE_Z_TEKSTEM_ZA_NUL = Buffer.from("NIKON\x00SEKRET-PO-NUL\x00", "latin1");
const zMakeZTekstemZaNul = () =>
	zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS.make, 0x010f, 2, MAKE_Z_TEKSTEM_ZA_NUL.length, MAKE_Z_TEKSTEM_ZA_NUL));

// Mały JPEG złożony ręcznie: szary 16×8, 2 bloki, DRI = 1, więc w danych skanu jest znacznik RST0.
// Tabele Huffmana standardowe (luminancja, z normy JPEG).
function jpegZRst(): Buffer {
	const dqt = segment(0xdb, Buffer.from([0x00, ...Array<number>(64).fill(1)]));
	const sof = segment(0xc0, Buffer.from([8, 0, 8, 0, 16, 1, 1, 0x11, 0]));
	const dc = segment(0xc4, Buffer.from([0x00, 0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, ...Array.from({ length: 12 }, (_, k) => k)]));
	const acBity = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
	const acWartosci = [
		0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91,
		0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a,
		0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53,
		0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79,
		0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
		0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9,
		0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2,
		0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
	];
	const ac = segment(0xc4, Buffer.from([0x10, ...acBity, ...acWartosci]));
	const dri = segment(0xdd, Buffer.from([0, 1]));
	const sos = segment(0xda, Buffer.from([1, 1, 0x00, 0, 63, 0]));
	// Blok: różnica DC 0 (kod "00"), koniec bloku (kod "1010"), dopełnienie jedynkami → 0b00101011 = 0x2B.
	const skan = Buffer.from([0x2b, 0xff, 0xd0, 0x2b]);
	return Buffer.concat([Buffer.from([0xff, 0xd8]), dqt, sof, dc, ac, dri, sos, skan, Buffer.from([0xff, 0xd9])]);
}

// Katalogi IFD0 i Exif z segmentu APP1 Exif (w czystym pliku jest jeden): numery pól, typ i liczba wartości każdego pola,
// offsety wartości dłuższych niż 4 bajty, położenie katalogu Exif i wskaźnik następnego katalogu po IFD0.
function katalogiExif(jpeg: Buffer) {
	const s = jpeg.indexOf("Exif\x00\x00");
	const tiff = jpeg.subarray(s + 6, s - 2 + jpeg.readUInt16BE(s - 2));
	const kolejnosc = tiff.toString("latin1", 0, 2);
	const u16 = (o: number) => (kolejnosc === "II" ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
	const u32 = (o: number) => (kolejnosc === "II" ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
	const rozmiarTypu: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
	const czytaj = (offset: number) =>
		Array.from({ length: u16(offset) }, (_, k) => {
			const p = offset + 2 + k * 12;
			const [typ, ile] = [u16(p + 2), u32(p + 4)];
			return { pole: u16(p), typ, ile, dlugosc: rozmiarTypu[typ] * ile, wartosc: u32(p + 8) };
		});
	const ifd0Offset = u32(4);
	const ifd0 = czytaj(ifd0Offset);
	const exifOffset = ifd0.find((w) => w.pole === 0x8769)?.wartosc ?? null;
	const exif = exifOffset === null ? [] : czytaj(exifOffset);
	return {
		kolejnosc,
		ifd0Offset,
		exifOffset,
		nastepnyPoIfd0: u32(ifd0Offset + 2 + ifd0.length * 12),
		pola: { ifd0: ifd0.map((w) => w.pole), exif: exif.map((w) => w.pole) },
		wpisy: [...ifd0, ...exif].map(({ pole, typ, ile }) => ({ pole, typ, ile })),
		offsetyDlugichWartosci: [...ifd0, ...exif].filter((w) => w.dlugosc > 4).map((w) => w.wartosc),
	};
}

// Typ i liczba wartości pola w katalogach IFD0 i Exif (pierwszy wpis z tym numerem) albo undefined, gdy pola nie ma.
const wpisExif = (jpeg: Buffer, pole: number) => katalogiExif(jpeg).wpisy.find((w) => w.pole === pole);

// Segmenty APP2 ICC_PROFILE przed pierwszym SOS, w całości (ze znacznikiem i długością).
function segmentyIcc(b: Buffer): Buffer[] {
	const wynik: Buffer[] = [];
	for (let i = 2; b[i + 1] !== 0xda; i += 2 + b.readUInt16BE(i + 2)) {
		const s = b.subarray(i, i + 2 + b.readUInt16BE(i + 2));
		if (s[1] === 0xe2 && s.toString("latin1", 4, 16) === "ICC_PROFILE\x00") wynik.push(s);
	}
	return wynik;
}

// Pozycja pierwszego segmentu o podanym znaczniku (po długościach segmentów, jak pierwszySos).
function pozycjaSegmentu(b: Buffer, znacznik: number): number {
	let i = 2;
	while (b[i + 1] !== znacznik) i += 2 + b.readUInt16BE(i + 2);
	return i;
}

// Trzy główne pliki testowe, każdy z kompletem danych do usunięcia.
const WARIANTY: [string, Buffer][] = [
	["z aparatu", await zdjecieZAparatu()],
	["z profilem ICC Display P3", await zdjecieZAparatu({ icc: "p3" })],
	["progresywny z FF D9 w tabeli między skanami", zTabelaFfD9MiedzySkanami(await zdjecieZAparatu({ progresywny: true }))],
];
const [[, Z_APARATU], [, Z_ICC], [, PROGRESYWNY]] = WARIANTY;
const PNG = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#ffffff" } }).png().toBuffer();
// Profil Display P3, który sharp wkłada do pliku przy withIccProfile("p3") (E4: 480 B, 10 tagów) — na części tnie go test.
const PROFIL_P3 = (await sharp(await obraz(8, 8).withIccProfile("p3").jpeg().toBuffer()).metadata()).icc as Buffer;

// --- Czyszczenie pliku do R2 ---

describe("wyczyscExifDoR2()", () => {
	test.each(WARIANTY)("%s: plik testowy naprawdę ma wszystko, co trzeba usunąć", async (_, plik) => {
		expect(WARTOWNICY.filter((w) => !plik.includes(w))).toEqual([]);
		expect((await exifr.gps(plik)).latitude).toBeCloseTo(52.4, 1);
		const dane = await exifr.parse(plik, { ifd1: true, interop: true, xmp: true, iptc: true, mergeOutput: false });
		expect(dane.exif.GPSLatitude).toBe("52,24.0N"); // GPS z XMP (exifr wkłada XMP pod klucze przestrzeni nazw)
		expect(dane.aux.SerialNumber).toBe("XMP-SERIAL-777");
		expect(dane.iptc.Byline).toBe("IPTC-AUTOR");
		expect(dane.interop.InteropIndex).toBe("R03");
		expect(dane.ifd1).toBeDefined();
		expect(await exifr.thumbnail(plik)).toBeDefined();
		expect(segmentyJpeg(plik).at(-1)).toMatch(/^\(po EOI: \d+ B\)$/);
	});

	test.each(WARIANTY)("%s: exifr nie znajduje nic spoza białej listy", async (_, plik) => {
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const dane = await exifr.parse(czysty, {
			tiff: true,
			ifd1: true,
			gps: true,
			interop: true,
			makerNote: true,
			userComment: true,
			xmp: true,
			iptc: true,
			icc: true,
			jfif: true,
			multiSegment: true,
			mergeOutput: false,
		});
		// Przy mergeOutput: false XMP trafia pod klucze przestrzeni nazw (exif, aux, dc…), więc warunek
		// „w exif tylko pola z listy” łapie też GPS i numer seryjny z XMP.
		expect(Object.keys(dane).filter((blok) => !["ifd0", "exif", "icc", "jfif"].includes(blok))).toEqual([]);
		expect(Object.keys(dane.ifd0).sort()).toEqual(POLA_EXIFR.ifd0);
		expect(Object.keys(dane.exif).sort()).toEqual(POLA_EXIFR.exif);
		expect(await exifr.gps(czysty)).toBeUndefined();
		expect(await exifr.thumbnail(czysty)).toBeUndefined();
	});

	test.each(WARIANTY)("%s: nie zostaje żaden napis-wartownik ani nic za końcem obrazu", (_, plik) => {
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		// exifr nie czyta danych za EOI, więc sprawdzamy sam bufor.
		expect(WARTOWNICY.filter((w) => czysty.includes(w))).toEqual([]);
		expect([...czysty.subarray(-2)]).toEqual([0xff, 0xd9]);
		expect(segmentyJpeg(czysty).at(-1)).toBe("EOI");
	});

	test.each(WARIANTY)("%s: zostają tylko segmenty z białej listy", (_, plik) => {
		const segmenty = segmentyJpeg(wyczyscExifDoR2(plik, KLUCZ));
		expect(segmenty.filter((s) => !SEGMENTY_Z_LISTY.test(s))).toEqual([]);
		expect(segmenty).toContain("APP1 Exif");
	});

	test.each(WARIANTY)("%s: piksele, wymiary i obrót bez zmian, miniatura jak w Astro identyczna", async (_, plik) => {
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const surowe = (b: Buffer) => sharp(b).raw().toBuffer();
		const poObrocie = (b: Buffer) => sharp(b).rotate().raw().toBuffer();
		const miniatura = (b: Buffer) => sharp(b).rotate().resize({ width: 160 }).webp().toBuffer(); // jak serwis sharp w Astro
		expect((await surowe(czysty)).equals(await surowe(plik))).toBe(true);
		expect((await poObrocie(czysty)).equals(await poObrocie(plik))).toBe(true);
		expect((await miniatura(czysty)).equals(await miniatura(plik))).toBe(true);
		expect(await pikseleIObrotBezZmian(plik, czysty, dekoderPikseli(sharp))).toBe(true);
	});

	test.each(WARIANTY)("%s: Astro widzi te same wymiary i obrót (imageMetadata, z niego korzysta inferRemoteSize)", async (_, plik) => {
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		expect(await imageMetadata(czysty)).toEqual(await imageMetadata(plik));
		expect(await imageMetadata(czysty)).toMatchObject({ width: 240, height: 320, orientation: 6 });
	});

	test.each(WARIANTY)("%s: drugie czyszczenie nic nie zmienia", (_, plik) => {
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		expect(wyczyscExifDoR2(czysty, KLUCZ).equals(czysty)).toBe(true);
	});

	test("zostają pola z białej listy i profil ICC bajt w bajt", async () => {
		const czysty = wyczyscExifDoR2(Z_ICC, KLUCZ);
		const dane = await exifr.parse(czysty, { translateValues: false });
		expect(dane).toMatchObject({
			Make: "NIKON CORPORATION",
			Model: "NIKON D7500",
			Orientation: 6,
			LensMake: "NIKKOR",
			LensModel: "50.0 mm f/1.4",
			LensInfo: [50, 50, 1.4, 1.4],
			ExposureTime: 0.004,
			FNumber: 5.6,
			ISO: 200,
			FocalLength: 50,
		});
		expect(new Date(dane.DateTimeOriginal).getFullYear()).toBe(2026);
		expect(new Date(dane.CreateDate).getFullYear()).toBe(2026);
		const [przed, po] = await Promise.all([sharp(Z_ICC).metadata(), sharp(czysty).metadata()]);
		expect(przed.icc).toBeDefined();
		expect(po.icc).toEqual(przed.icc);
	});

	test("progresywny: FF D9 w tabeli DHT między skanami nie kończy obrazu", () => {
		const czysty = wyczyscExifDoR2(PROGRESYWNY, KLUCZ);
		// Strażnik: pierwsze FF D9 za pierwszym SOS leży w dodatkowej tabeli, daleko przed końcem pliku.
		expect(czysty.indexOf(Buffer.from([0xff, 0xd9]), pierwszySos(czysty)) + 2).toBeLessThan(czysty.length);
		expect(segmentyJpeg(czysty).filter((s) => s === "SOS").length).toBeGreaterThan(1);
	});

	test("EXIF w kolejności II: obrót zostaje, autor i GPS znikają", async () => {
		const plik = await zdjecieZExifII();
		expect(plik.includes("AUTOR-ARTIST")).toBe(true); // strażnik
		expect((await exifr.parse(plik, { gps: true, mergeOutput: false })).gps).toBeDefined(); // strażnik
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const dane = await exifr.parse(czysty, { gps: true, translateValues: false, mergeOutput: false });
		expect(dane.ifd0).toEqual({ Make: "Canon", Model: "EOS R6 Mark II", Orientation: 6 });
		expect(dane.exif.LensModel).toBe("RF50mm F1.8 STM");
		expect(dane.gps).toBeUndefined();
		expect(czysty.includes("AUTOR-ARTIST")).toBe(false);
		expect((await sharp(czysty).metadata()).orientation).toBe(6);
		expect(await imageMetadata(czysty)).toEqual(await imageMetadata(plik));
		expect(await pikseleIObrotBezZmian(plik, czysty, dekoderPikseli(sharp))).toBe(true);
	});

	test.each([
		["MM (piexifjs)", () => zdjecieZAparatu(), "MM", [0x010f, 0x0110, 0x0112, 0x8769], [0x829a, 0x829d, 0x8827, 0x9003, 0x9004, 0x920a, 0xa432, 0xa433, 0xa434]],
		["II (złożony ręcznie)", () => zdjecieZExifII(), "II", [0x010f, 0x0110, 0x0112, 0x8769], [0x9003, 0xa434]],
	] as [string, () => Promise<Buffer>, string, number[], number[]][])(
		"EXIF %s: wpisy rosnąco, IFD0 pod offsetem 8, długie wartości pod parzystym offsetem",
		async (_, zrob, kolejnosc, polaIfd0, polaExif) => {
			const k = katalogiExif(wyczyscExifDoR2(await zrob(), KLUCZ));
			expect(k.kolejnosc).toBe(kolejnosc);
			expect(k.ifd0Offset).toBe(8);
			expect(k.nastepnyPoIfd0).toBe(0); // bez 1st IFD z miniaturą
			expect(k.pola).toEqual({ ifd0: polaIfd0, exif: polaExif }); // dokładnie biała lista, rosnąco
			expect(k.offsetyDlugichWartosci.length).toBeGreaterThan(0);
			expect(k.offsetyDlugichWartosci.filter((o) => o % 2 !== 0)).toEqual([]);
			expect((k.exifOffset ?? 1) % 2).toBe(0);
		}
	);

	test("JFIF z miniaturą: zostaje APP0 o długości 16 z miniaturą 0×0", () => {
		const odJfif = (b: Buffer) => b.subarray(b.indexOf("JFIF\x00") - 4); // od znacznika FF E0
		expect([...odJfif(Z_APARATU).subarray(0, 4)]).toEqual([0xff, 0xe0, 0x00, 22]); // strażnik: nagłówek + 6 bajtów miniatury
		expect([odJfif(Z_APARATU)[16], odJfif(Z_APARATU)[17]]).toEqual([2, 1]);
		const jfif = odJfif(wyczyscExifDoR2(Z_APARATU, KLUCZ));
		expect([...jfif.subarray(0, 4)]).toEqual([0xff, 0xe0, 0x00, 16]);
		expect([jfif[16], jfif[17]]).toEqual([0, 0]); // szerokość i wysokość miniatury
	});

	test("EXIF z samym GPS i Software: segment APP1 Exif wypada", async () => {
		const plik = zExif(await obraz(64, 48).jpeg().toBuffer(), { "0th": { [piexif.ImageIFD.Software]: "PROGRAM-SOFTWARE" }, GPS: GPS_POZNAN });
		expect(segmentyJpeg(plik)).toContain("APP1 Exif"); // strażnik
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		expect(segmentyJpeg(czysty)).not.toContain("APP1 Exif");
		expect(czysty.includes("PROGRAM-SOFTWARE")).toBe(false);
		expect(await exifr.gps(czysty)).toBeUndefined();
	});

	test("bez pól z katalogu Exif z białej listy: IFD0 bez wskaźnika Exif", async () => {
		const plik = zExif(await obraz(64, 48).jpeg().toBuffer(), {
			"0th": { [piexif.ImageIFD.Make]: "NIKON CORPORATION", [piexif.ImageIFD.Orientation]: 6 },
			Exif: { [piexif.ExifIFD.BodySerialNumber]: "SERIAL-AB12CD", [piexif.ExifIFD.ImageUniqueID]: "UNIKALNE-ID-42" },
		});
		const k = katalogiExif(wyczyscExifDoR2(plik, KLUCZ));
		expect(k.pola).toEqual({ ifd0: [0x010f, 0x0112], exif: [] });
		expect(k.exifOffset).toBeNull();
	});

	test("czyści też plik .JPG wielkimi literami", () => {
		const czysty = wyczyscExifDoR2(Z_APARATU, "zdjecia/DSC_1.JPG");
		expect(czysty.includes("SERIAL-AB12CD")).toBe(false);
	});

	test("JPEG bez EXIF-u przechodzi bez zmian", async () => {
		const plik = await obraz(64, 48).jpeg().toBuffer();
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		expect(czysty.equals(plik)).toBe(true);
		const meta = await sharp(czysty).metadata();
		expect([meta.width, meta.height]).toEqual([64, 48]);
	});

	test("JPEG z DRI i znacznikiem RST0 w danych skanu: przechodzi bajt w bajt", async () => {
		const plik = jpegZRst();
		expect(segmentyJpeg(plik)).toEqual(["SOI", "DQT", "SOF0", "DHT", "DHT", "DRI", "SOS", "EOI"]);
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		expect(czysty.equals(plik)).toBe(true);
		expect(await pikseleIObrotBezZmian(plik, czysty, dekoderPikseli(sharp))).toBe(true); // sharp go dekoduje
	});

	test("PNG odrzuca — po nazwie i po treści", () => {
		expect(() => wyczyscExifDoR2(PNG, "zdjecia/DSC_2.png")).toThrow("(to nie JPG — do R2 wysyłamy tylko JPG)");
		expect(() => wyczyscExifDoR2(PNG, "zdjecia/DSC_2.jpg")).toThrow("(to nie jest plik JPEG)");
	});

	test.each([
		["urwany w danych obrazu", Z_APARATU.subarray(0, pierwszySos(Z_APARATU) + 500), "plik urwany"],
		["to nie jest jpeg", Buffer.from("to nie jest jpeg"), "to nie jest plik JPEG"],
		["dwa bloki EXIF", wstaw(Z_APARATU, 2, segment(0xe1, "Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x00\x00\x00\x00\x00")), "plik ma dwa bloki EXIF"],
	] as [string, Buffer, string][])("uszkodzonego pliku nie wysyła: %s", (_, plik, powod) => {
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(powod);
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow("nie wysyłam pliku");
	});
});

// --- Uszkodzony EXIF (L4) ---
// Plik z uszkodzonym EXIF-em nie idzie do R2, a błąd mówi, co jest nie tak. Każdy przypadek psuje dokładnie jedno miejsce w EXIF-ie
// z exifII() — osobna kontrola w czyszczeniu. Powód jest w komunikacie, więc zły błąd (np. RangeError z Buffera po wyjściu poza dane)
// też zaczerwieni test. Typ pola 99 jest nieznany; typ 129 (UTF-8 z EXIF-u 3.0) czyszczenie zna — mają go testy R3 niżej.

describe("wyczyscExifDoR2(): uszkodzony EXIF", () => {
	const PRZYPADKI: [string, PoprawkaExif, string][] = [
		["L4a: nagłówek TIFF ma 43 zamiast 42", (t) => void t.writeUInt16LE(43, 2), "uszkodzony EXIF: brak nagłówka TIFF"],
		["L4b: IFD0 poza danymi", (t) => void t.writeUInt32LE(5000, 4), "uszkodzony EXIF: katalog poza danymi"],
		["L4b: IFD0 pod offsetem 4 (przed końcem nagłówka)", (t) => void t.writeUInt32LE(4, 4), "uszkodzony EXIF: katalog poza danymi"],
		["L4b: liczba wpisów IFD0 sięga za koniec danych", (t) => void t.writeUInt16LE(1000, 8), "uszkodzony EXIF: katalog poza danymi"],
		["L4b: wskaźnik katalogu Exif poza danymi", (t) => void t.writeUInt32LE(5000, WPIS.wskaznikExif + 8), "uszkodzony EXIF: katalog poza danymi"],
		["L4b: liczba wpisów katalogu Exif sięga za koniec danych", (t) => void t.writeUInt16LE(1000, KATALOG_EXIF), "uszkodzony EXIF: katalog poza danymi"],
		["L4c: wartość pola z IFD0 poza danymi", (t) => void t.writeUInt32LE(5000, WPIS.make + 8), "uszkodzony EXIF: wartość pola 0x10f poza danymi"],
		["L4c: wartość pola z IFD0 pod offsetem 4", (t) => void t.writeUInt32LE(4, WPIS.make + 8), "uszkodzony EXIF: wartość pola 0x10f poza danymi"],
		["L4c: wartość pola z katalogu Exif poza danymi", (t) => void t.writeUInt32LE(5000, WPIS_LENS_MODEL + 8), "uszkodzony EXIF: wartość pola 0xa434 poza danymi"],
		["L4d: nieznany typ pola z IFD0", (t) => void t.writeUInt16LE(99, WPIS.make + 2), "uszkodzony EXIF: pole 0x10f ma nieznany typ 99"],
		["L4d: nieznany typ pola z katalogu Exif", (t) => void t.writeUInt16LE(99, WPIS_LENS_MODEL + 2), "uszkodzony EXIF: pole 0xa434 ma nieznany typ 99"],
	];

	test("strażnik: ten sam plik bez uszkodzenia czyści się bez błędu", async () => {
		const plik = await zdjecieZPoprawionymExif(() => {});
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).not.toThrow();
	});

	test.each(PRZYPADKI)("%s: czytelny błąd czyszczenia, plik nie idzie do R2", async (_, popraw, powod) => {
		const plik = await zdjecieZPoprawionymExif(popraw);
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(`nie udało się wyczyścić pliku (${powod})`);
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow("nie wysyłam pliku");
	});

	test("skrypt się nie wysypuje: sprawdzCzyszczenie zwraca Błąd i problem, plikiDoWgrania odrzuca bez znaku wodnego", async () => {
		const plik = await zdjecieZPoprawionymExif(PRZYPADKI[0][1]);
		const wynik = await sprawdzCzyszczenie(plik, "DSC_1.jpg", { dekoduj: dekoderPikseli(sharp), exifr });
		expect(wynik.problem).toBe(true);
		expect(wynik.linie).toEqual([expect.stringMatching(/^Błąd: nie udało się wyczyścić pliku \(uszkodzony EXIF: brak nagłówka TIFF\)/)]);

		const nalozZnak = vi.fn(async (_bufor: Buffer) => Buffer.from("ZNAK-WODNY"));
		await expect(plikiDoWgrania(plik, KLUCZ, { nalozZnak, dekoduj: dekoderPikseli(sharp), ...WERSJA_I_NAZWA })).rejects.toThrow("uszkodzony EXIF: brak nagłówka TIFF");
		expect(nalozZnak).not.toHaveBeenCalled();
	});

	// Czyszczenie czyta tylko IFD0 i katalog Exif (komentarz nad polaExifZBialejListy w module): GPS i miniatura (1st IFD) mogą być
	// uszkodzone, a plik i tak się czyści — ich i tak nie zostawiamy.
	test("L4: uszkodzony katalog GPS i wskaźnik 1st IFD nie przeszkadzają", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			t.writeUInt32LE(5000, WPIS.wskaznikGps + 8); // wskaźnik GPS poza danymi
			t.writeUInt16LE(60000, KATALOG_GPS); // i liczba wpisów katalogu GPS za koniec danych
			t.writeUInt32LE(0xfffffff0, NASTEPNY_PO_IFD0); // „następny katalog” po IFD0 (miniatura) wskazuje w próżnię
		});
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const dane = await exifr.parse(czysty, { gps: true, translateValues: false, mergeOutput: false });
		expect(dane.ifd0).toEqual({ Make: "Canon", Model: "EOS R6 Mark II", Orientation: 6 });
		expect(dane.exif.LensModel).toBe("RF50mm F1.8 STM");
		expect(dane.gps).toBeUndefined();
		expect(czysty.includes("AUTOR-ARTIST")).toBe(false);
	});
});

// --- Podwójny tag: wygrywa pierwszy (L5) ---
// Ten sam tag dwa razy w jednym katalogu albo dwa wskaźniki katalogu Exif: do czystego pliku idzie wartość z pierwszego wpisu
// (tak samo czytają to programy, które czytają od początku), a drugiej nie ma w pliku.

describe("wyczyscExifDoR2(): podwójny tag", () => {
	const CANON = { offset: 87, ile: 6 }; // „Canon”
	const AUTOR = { offset: 108, ile: 13 }; // „AUTOR-ARTIST” (napis-wartownik)

	test.each([
		["L5a: Make dwa razy w IFD0, pierwszy „Canon”", CANON, AUTOR, "Canon", "AUTOR-ARTIST"],
		["L5a: Make dwa razy w IFD0, pierwszy „AUTOR-ARTIST”", AUTOR, CANON, "AUTOR-ARTIST", "Canon"],
	])("%s: zostaje pierwszy", async (_, pierwszy, drugi, oczekiwany, odrzucony) => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			ustawWpis(t, WPIS.make, 0x010f, 2, pierwszy.ile, pierwszy.offset);
			ustawWpis(t, WPIS.artist, 0x010f, 2, drugi.ile, drugi.offset); // zamiast Artist drugi Make
		});
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const dane = await exifr.parse(czysty, { translateValues: false, mergeOutput: false });
		expect(dane.ifd0).toEqual({ Make: oczekiwany, Model: "EOS R6 Mark II", Orientation: 6 });
		expect(czysty.includes(odrzucony)).toBe(false);
	});

	test("L5a: LensModel dwa razy w katalogu Exif: zostaje pierwszy", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			ustawWpis(t, WPIS_DATA_ORYGINALU, 0xa434, 2, 20, 169); // zamiast daty drugi LensModel: „2026:10:26 12:00:00”
		});
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const dane = await exifr.parse(czysty, { translateValues: false, mergeOutput: false });
		expect(dane.exif.LensModel).toBe("RF50mm F1.8 STM");
		expect(czysty.includes("2026:10:26 12:00:00")).toBe(false);
	});

	// Dwa wskaźniki katalogu Exif w IFD0: drugi katalog (pod 208) ma własny LensModel.
	const DRUGI_KATALOG_EXIF = 208;
	const zDrugimKatalogiem = (pierwszyWskaznik: number, drugiWskaznik: number): PoprawkaExif => (tiff) => {
		const t = Buffer.alloc(241);
		tiff.copy(t);
		t.writeUInt16LE(1, DRUGI_KATALOG_EXIF); // jeden wpis: LensModel „DRUGI-OBIEKTYW”, napis pod 226
		ustawWpis(t, DRUGI_KATALOG_EXIF + 2, 0xa434, 2, 15, 226);
		t.write("DRUGI-OBIEKTYW\x00", 226, "latin1");
		ustawWpis(t, WPIS.wskaznikExif, 0x8769, 4, 1, pierwszyWskaznik);
		ustawWpis(t, WPIS.wskaznikGps, 0x8769, 4, 1, drugiWskaznik); // zamiast wskaźnika GPS drugi wskaźnik Exif
		return t;
	};

	test.each([
		["L5b: pierwszy wskaźnik Exif do katalogu z „RF50mm F1.8 STM”", KATALOG_EXIF, DRUGI_KATALOG_EXIF, "RF50mm F1.8 STM", "DRUGI-OBIEKTYW", [0x9003, 0xa434]],
		["L5b: pierwszy wskaźnik Exif do katalogu z „DRUGI-OBIEKTYW”", DRUGI_KATALOG_EXIF, KATALOG_EXIF, "DRUGI-OBIEKTYW", "RF50mm F1.8 STM", [0xa434]],
	])("%s: zostaje katalog z pierwszego wskaźnika, drugiego nie ma w pliku", async (_, pierwszy, drugi, oczekiwany, odrzucony, polaExif) => {
		const plik = await zdjecieZPoprawionymExif(zDrugimKatalogiem(pierwszy, drugi));
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		const dane = await exifr.parse(czysty, { translateValues: false, mergeOutput: false });
		expect(dane.exif.LensModel).toBe(oczekiwany);
		expect(czysty.includes(odrzucony)).toBe(false);
		expect(katalogiExif(czysty).pola.exif).toEqual(polaExif); // pola tylko z jednego katalogu, bez domieszki z drugiego
	});
});

// --- Pola EXIF tylko w zapisie z normy (R2-EXIF) ---
// Pole z białej listy w innym zapisie niż w normie EXIF wypada z czystego pliku — strona bierze EXIF z galeria.json, liczonego
// z oryginału — a uwaga o tym trafia do listy z trzeciego parametru wyczyscExifDoR2(). Wyjątek: nietypowy zapis obrotu odrzuca
// plik, bo sharp, exifr i Astro czytają go różnie (E2). Pliki z exifII() z poprawką; oczekiwane uwagi i liczby wartości z danych testu.

describe("wyczyscExifDoR2(): pola EXIF w zapisie z normy", () => {
	const opcje = { translateValues: false, mergeOutput: false };
	const KOMUNIKAT_OBROTU = (typ: number, ile: number, wartosc: number) =>
		`nietypowy zapis obrotu w EXIF-ie (Orientation: typ ${typ}, liczba ${ile}, wartość ${wartosc}) — programy obróciłyby to zdjęcie różnie`;

	test("strażnik: plik bez poprawek czyści się bez uwag, a pola tekstowe mają typ ASCII", async () => {
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(await zdjecieZPoprawionymExif(() => {}), KLUCZ, uwagi);
		expect(uwagi).toEqual([]);
		expect(wpisExif(czysty, 0x010f)).toEqual({ pole: 0x010f, typ: 2, ile: "Canon".length + 1 });
	});

	test("Make z tekstem za znakiem NUL: zostaje tekst do NUL, schowanego tekstu nie ma w pliku", async () => {
		const plik = await zMakeZTekstemZaNul();
		expect(plik.includes("SEKRET-PO-NUL")).toBe(true); // strażnik
		expect((await exifr.parse(plik, opcje)).ifd0.Make).toBe("NIKON\u0000SEKRET-PO-NUL"); // strażnik (E2): exifr oddaje tekst za NUL
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(czysty.includes("SEKRET-PO-NUL")).toBe(false);
		expect((await exifr.parse(czysty, opcje)).ifd0).toEqual({ Make: "NIKON", Model: "EOS R6 Mark II", Orientation: 6 });
		expect(wpisExif(czysty, 0x010f)).toEqual({ pole: 0x010f, typ: 2, ile: "NIKON".length + 1 });
		expect(uwagi).toEqual(["Make: obcięty za znakiem NUL"]);
	});

	// Zera za NUL to zwykłe dopełnienie pola, a spacje na końcu i brak NUL — częsty zapis aparatów: tekst zostaje, bez uwagi.
	test.each([
		["zera za NUL", "Canon\x00\x00\x00\x00"],
		["spacje na końcu", "Canon   \x00"],
		["bez NUL na końcu", "Canon"],
	])("Make „Canon” — %s: zostaje „Canon” z jednym NUL, bez uwagi", async (_, tekst) => {
		const wartosc = Buffer.from(tekst, "latin1");
		const plik = await zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS.make, 0x010f, 2, wartosc.length, wartosc));
		expect(wpisExif(plik, 0x010f)).toEqual({ pole: 0x010f, typ: 2, ile: tekst.length }); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect((await exifr.parse(czysty, opcje)).ifd0.Make).toBe("Canon");
		expect(wpisExif(czysty, 0x010f)).toEqual({ pole: 0x010f, typ: 2, ile: "Canon".length + 1 });
		expect(uwagi).toEqual([]);
	});

	test.each([
		["same spacje", Buffer.from("        \x00", "latin1"), "pusty"],
		["znak sterujący", Buffer.from("EOS\x01R6\x00", "latin1"), "znaki spoza ASCII"],
		["129 znaków", Buffer.from("M".repeat(129) + "\x00", "latin1"), "dłuższy niż 128 znaków"],
	])("Model — %s: pole wypada", async (_, wartosc, powod) => {
		const plik = await zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS.model, 0x0110, 2, wartosc.length, wartosc));
		expect(wpisExif(plik, 0x0110)).toEqual({ pole: 0x0110, typ: 2, ile: wartosc.length }); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(wpisExif(czysty, 0x0110)).toBeUndefined();
		expect((await exifr.parse(czysty, opcje)).ifd0).toEqual({ Make: "Canon", Orientation: 6 });
		expect(uwagi).toEqual([`Model: pominięty (${powod})`]);
	});

	test("Model ze 128 znakami: zostaje (granica długości)", async () => {
		const model = "M".repeat(128);
		const plik = await zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS.model, 0x0110, 2, model.length + 1, Buffer.from(model + "\x00", "latin1")));
		expect(plik.includes(model)).toBe(true); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect((await exifr.parse(czysty, opcje)).ifd0.Model).toBe(model);
		expect(uwagi).toEqual([]);
	});

	test("Make typu UNDEFINED (3000 B): pole wypada", async () => {
		const dane = Buffer.from("MAKE-UNDEFINED-".repeat(200), "latin1");
		const plik = await zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS.make, 0x010f, 7, dane.length, dane));
		expect(plik.includes(dane)).toBe(true); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(czysty.includes("MAKE-UNDEFINED-")).toBe(false);
		expect(wpisExif(czysty, 0x010f)).toBeUndefined();
		expect((await exifr.parse(czysty, opcje)).ifd0).toEqual({ Model: "EOS R6 Mark II", Orientation: 6 });
		expect(uwagi).toEqual([`Make: pominięty (typ 7, liczba ${dane.length} — wg normy ASCII, dowolna)`]);
	});

	// Wartość w samym wpisie (4 B w kolejności II); w komunikacie pierwsza wartość według typu, wpisana z ręki.
	const OBROTY: [string, number, number, number, number][] = [
		["LONG 6", 4, 1, 6, 6],
		["SHORT 9", 3, 1, 9, 9],
		["SHORT 0", 3, 1, 0, 0],
		["SHORT z liczbą 2 (6 i 1)", 3, 2, 6 + (1 << 16), 6],
	];

	test.each(OBROTY)("Orientation %s: plik odrzucony z komunikatem o obrocie", async (_, typ, ile, bajty, pierwsza) => {
		const plik = await zdjecieZPoprawionymExif((t) => ustawWpis(t, WPIS.orientation, 0x0112, typ, ile, bajty));
		expect(wpisExif(plik, 0x0112)).toEqual({ pole: 0x0112, typ, ile }); // strażnik
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(`nie udało się wyczyścić pliku (${KOMUNIKAT_OBROTU(typ, ile, pierwsza)}) — nie wysyłam pliku`);
	});

	test("strażnik (E2): Orientation LONG 6 — sharp obraca zdjęcie, a Astro nie", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => ustawWpis(t, WPIS.orientation, 0x0112, 4, 1, 6));
		expect((await sharp(plik).metadata()).orientation).toBe(6);
		expect((await imageMetadata(plik)).orientation).not.toBe(6);
	});

	test("Orientation LONG 6: plikiDoWgrania odrzuca bez znaku wodnego", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => ustawWpis(t, WPIS.orientation, 0x0112, 4, 1, 6));
		const nalozZnak = vi.fn(async (_bufor: Buffer) => Buffer.from("ZNAK-WODNY"));
		await expect(plikiDoWgrania(plik, KLUCZ, { nalozZnak, dekoduj: dekoderPikseli(sharp), ...WERSJA_I_NAZWA })).rejects.toThrow(KOMUNIKAT_OBROTU(4, 1, 6));
		expect(nalozZnak).not.toHaveBeenCalled();
	});

	test("ISO z dwiema wartościami [100, 0]: zostaje pierwsza", async () => {
		// Zamiast daty ISO typu SHORT z 2 wartościami w samym wpisie (kolejność II: 100, potem 0).
		const plik = await zdjecieZPoprawionymExif((t) => ustawWpis(t, WPIS_DATA_ORYGINALU, 0x8827, 3, 2, 100));
		expect([...(await exifr.parse(plik, opcje)).exif.ISO]).toEqual([100, 0]); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect((await exifr.parse(czysty, opcje)).exif.ISO).toBe(100);
		expect(wpisExif(czysty, 0x8827)).toEqual({ pole: 0x8827, typ: 3, ile: 1 });
		expect(uwagi).toEqual(["ISO: zostawiona pierwsza z 2 wartości"]);
	});

	test("LensSpecification z 3 wartościami zamiast 4: pole wypada", async () => {
		const ulamki = Buffer.alloc(24); // 3 × RATIONAL (kolejność II): 50/1, 50/1, 14/10
		[50, 1, 50, 1, 14, 10].forEach((v, k) => ulamki.writeUInt32LE(v, k * 4));
		const plik = await zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS_DATA_ORYGINALU, 0xa432, 5, 3, ulamki));
		expect((await exifr.parse(plik, opcje)).exif.LensInfo).toEqual([50, 50, 1.4]); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(wpisExif(czysty, 0xa432)).toBeUndefined();
		expect(katalogiExif(czysty).pola.exif).toEqual([0xa434]);
		expect(uwagi).toEqual(["LensSpecification: pominięty (typ 5, liczba 3 — wg normy RATIONAL, 4)"]);
	});

	test("DateTimeOriginal w złym formacie („2026-11-30 12:00”): pole wypada", async () => {
		const data = "2026-11-30 12:00\x00";
		const plik = await zdjecieZPoprawionymExif((t) => {
			t.write(data, TEKST_DATY, "latin1");
			ustawWpis(t, WPIS_DATA_ORYGINALU, 0x9003, 2, data.length, TEKST_DATY);
		});
		expect(plik.includes("2026-11-30 12:00")).toBe(true); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(wpisExif(czysty, 0x9003)).toBeUndefined();
		expect(czysty.includes("2026-11-30")).toBe(false);
		expect(uwagi).toEqual(["DateTimeOriginal: pominięty (zły format daty)"]);
	});

	test("FNumber typu SRATIONAL: pole wypada", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			t.writeInt32LE(56, TEKST_DATY); // 56/10 = 5,6 na miejscu daty
			t.writeInt32LE(10, TEKST_DATY + 4);
			ustawWpis(t, WPIS_DATA_ORYGINALU, 0x829d, 10, 1, TEKST_DATY);
		});
		expect((await exifr.parse(plik, opcje)).exif.FNumber).toBe(5.6); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(wpisExif(czysty, 0x829d)).toBeUndefined();
		expect(uwagi).toEqual(["FNumber: pominięty (typ 10, liczba 1 — wg normy RATIONAL, 1)"]);
	});

	test("Make dwa razy, pierwszy w złym zapisie (UNDEFINED), drugi „Canon”: pola nie ma", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			ustawWpis(t, WPIS.make, 0x010f, 7, 6, TEKST_CANON); // pierwszy Make: „Canon” jako UNDEFINED
			ustawWpis(t, WPIS.artist, 0x010f, 2, 6, TEKST_CANON); // zamiast Artist drugi Make: „Canon” jako ASCII
		});
		const makeWPliku = katalogiExif(plik).wpisy.filter((w) => w.pole === 0x010f);
		expect(makeWPliku).toEqual([
			{ pole: 0x010f, typ: 7, ile: 6 },
			{ pole: 0x010f, typ: 2, ile: 6 },
		]); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(wpisExif(czysty, 0x010f)).toBeUndefined();
		expect(czysty.includes("Canon")).toBe(false);
		expect(uwagi).toEqual(["Make: pominięty (typ 7, liczba 6 — wg normy ASCII, dowolna)"]);
	});
});

// --- EXIF 3.0: tekst typu 129 (UTF-8) (R3) ---
// exifr nie czyta pól typu 129 i przestaje na nich czytać katalog (E1): przy Make oddaje same błędy, bez żadnego pola, a przy
// LensModel gubi to pole i pola za nim w tym samym katalogu (w exifII() LensModel stoi pierwszy, więc ginie też DateTimeOriginal).
// Tekst z samych znaków ASCII czyszczenie zapisuje jako ASCII (typ 2), a tekst z innymi znakami wypada.

describe("wyczyscExifDoR2(): EXIF 3.0 — tekst typu 129 (UTF-8)", () => {
	const opcje = { translateValues: false, mergeOutput: false };

	test("Make typu 129 z samym ASCII: zapisany jako ASCII, exifr czyta wszystkie pola", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			t.write("NIKON\x00", TEKST_CANON, "latin1"); // na miejscu „Canon” (6 B)
			ustawWpis(t, WPIS.make, 0x010f, 129, 6, TEKST_CANON);
		});
		expect((await exifr.parse(plik, opcje)).ifd0).toBeUndefined(); // strażnik (E1): exifr gubi cały IFD0
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(wpisExif(czysty, 0x010f)).toEqual({ pole: 0x010f, typ: 2, ile: "NIKON".length + 1 });
		const dane = await exifr.parse(czysty, opcje);
		expect(dane.ifd0).toEqual({ Make: "NIKON", Model: "EOS R6 Mark II", Orientation: 6 });
		expect(Object.keys(dane.exif).sort()).toEqual(["DateTimeOriginal", "LensModel"]);
		expect(dane.exif.LensModel).toBe("RF50mm F1.8 STM");
		expect(uwagi).toEqual(["Make: zapisany jako ASCII (był UTF-8)"]);
	});

	test("Make typu 129 z tekstem za NUL: dwie uwagi — najpierw obcięcie, potem zapis jako ASCII", async () => {
		const plik = await zdjecieZPoprawionymExif(zDopisanaWartoscia(WPIS.make, 0x010f, 129, MAKE_Z_TEKSTEM_ZA_NUL.length, MAKE_Z_TEKSTEM_ZA_NUL));
		expect(plik.includes("SEKRET-PO-NUL")).toBe(true); // strażnik
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(czysty.includes("SEKRET-PO-NUL")).toBe(false);
		expect((await exifr.parse(czysty, opcje)).ifd0.Make).toBe("NIKON");
		expect(uwagi).toEqual(["Make: obcięty za znakiem NUL", "Make: zapisany jako ASCII (był UTF-8)"]);
	});

	test("LensModel typu 129 z polskimi literami: pole wypada, reszta zostaje", async () => {
		const lensModel = Buffer.from("Łódź 50mm\x00", "utf8"); // 13 B — mieści się na miejscu „RF50mm F1.8 STM” (16 B)
		const plik = await zdjecieZPoprawionymExif((t) => {
			lensModel.copy(t, TEKST_OBIEKTYWU);
			ustawWpis(t, WPIS_LENS_MODEL, 0xa434, 129, lensModel.length, TEKST_OBIEKTYWU);
		});
		expect(plik.includes(lensModel)).toBe(true); // strażnik: bajty UTF-8 są w pliku
		expect((await exifr.parse(plik, opcje)).exif?.LensModel).toBeUndefined(); // strażnik (E1): exifr nie czyta tego pola
		const uwagi: string[] = [];
		const czysty = wyczyscExifDoR2(plik, KLUCZ, uwagi);
		expect(czysty.includes(lensModel.subarray(0, -1))).toBe(false);
		expect(katalogiExif(czysty).pola).toEqual({ ifd0: [0x010f, 0x0110, 0x0112, 0x8769], exif: [0x9003] });
		const dane = await exifr.parse(czysty, opcje);
		expect(dane.ifd0).toEqual({ Make: "Canon", Model: "EOS R6 Mark II", Orientation: 6 });
		expect(Object.keys(dane.exif)).toEqual(["DateTimeOriginal"]);
		expect(uwagi).toEqual(["LensModel: pominięty (znaki spoza ASCII)"]);
	});
});

// --- Profil kolorów ICC (R2-ICC) ---
// Profil idzie do R2 bajt w bajt, ale tylko kompletny i bez doklejonych danych. Części profilu P3 z sharp tnie test; oczekiwane
// liczby w komunikatach (długość profilu, nazwa tagu) liczone z PROFIL_P3. Bez profilu zdjęcie P3 zmieniłoby kolory (E4).

describe("wyczyscExifDoR2(): profil kolorów ICC", () => {
	const KOMUNIKAT_ICC = "profil kolorów ICC jest niekompletny albo ma doklejone dane";
	// Część profilu w segmencie APP2: "ICC_PROFILE\0", numer części, liczba części i kawałek profilu.
	const czescIcc = (numer: number, liczba: number, dane: Buffer) =>
		segment(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\x00", "latin1"), Buffer.from([numer, liczba]), dane]));
	// Obraz bez własnego profilu z podanymi segmentami APP2 zaraz za SOI.
	const zCzesciami = async (...czesci: Buffer[]) => wstaw(await obraz(64, 48, 11).jpeg().toBuffer(), 2, ...czesci);
	const polowa = Math.ceil(PROFIL_P3.length / 2);
	const [P3_1, P3_2] = [PROFIL_P3.subarray(0, polowa), PROFIL_P3.subarray(polowa)];
	// Kopia profilu P3 z poprawką w bajtach.
	const zmieniony = (popraw: (p: Buffer) => void) => {
		const p = Buffer.from(PROFIL_P3);
		popraw(p);
		return p;
	};
	const DOKLEJONE = Buffer.from("DOKLEJONE-".repeat(4), "latin1"); // 40 B
	const PIERWSZY_TAG = PROFIL_P3.toString("latin1", 132, 136); // sygnatura pierwszego tagu z tabeli (bajty 132–135)

	test("strażnik: profil P3 z sharp jest poprawny — rozmiar w nagłówku, „acsp” i tagi w granicach", () => {
		expect(PROFIL_P3.readUInt32BE(0)).toBe(PROFIL_P3.length);
		expect(PROFIL_P3.toString("latin1", 36, 40)).toBe("acsp");
		const liczbaTagow = PROFIL_P3.readUInt32BE(128);
		expect(liczbaTagow).toBeGreaterThan(0);
		for (let t = 0; t < liczbaTagow; t++) {
			const p = 132 + 12 * t;
			expect(PROFIL_P3.readUInt32BE(p + 4) + PROFIL_P3.readUInt32BE(p + 8)).toBeLessThanOrEqual(PROFIL_P3.length);
		}
	});

	test.each([1, 2])("profil P3 w %i częściach: segmenty ICC bajt w bajt, piksele bez zmian, sharp widzi ten sam profil", async (liczba) => {
		const rozmiar = Math.ceil(PROFIL_P3.length / liczba);
		const czesci = Array.from({ length: liczba }, (_, k) => czescIcc(k + 1, liczba, PROFIL_P3.subarray(k * rozmiar, (k + 1) * rozmiar)));
		const plik = await zCzesciami(...czesci);
		expect(segmentyIcc(plik)).toHaveLength(liczba); // strażnik
		const czysty = wyczyscExifDoR2(plik, KLUCZ);
		expect(segmentyIcc(czysty)).toEqual(czesci);
		expect(await pikseleIObrotBezZmian(plik, czysty, dekoderPikseli(sharp))).toBe(true);
		const [przed, po] = await Promise.all([sharp(plik).metadata(), sharp(czysty).metadata()]);
		expect(przed.icc?.equals(PROFIL_P3)).toBe(true); // strażnik: sharp składa profil z części
		expect(po.icc?.equals(PROFIL_P3)).toBe(true);
	});

	test.each([
		["40 B tekstu za profilem", () => [czescIcc(1, 1, Buffer.concat([PROFIL_P3, DOKLEJONE]))], `rozmiar w nagłówku ${PROFIL_P3.readUInt32BE(0)} B, a profil ma ${PROFIL_P3.length + DOKLEJONE.length} B`],
		["brak części 2 z 2", () => [czescIcc(1, 2, P3_1)], "brak części 2 z 2"],
		["części w kolejności 2, 1", () => [czescIcc(2, 2, P3_2), czescIcc(1, 2, P3_1)], "części w złej kolejności albo powtórzone"],
		["dwa razy część 1", () => [czescIcc(1, 2, P3_1), czescIcc(1, 2, P3_2)], "części w złej kolejności albo powtórzone"],
		["różna liczba części", () => [czescIcc(1, 2, P3_1), czescIcc(2, 3, P3_2)], "części podają różną albo zerową liczbę części"],
		["liczba części 0", () => [czescIcc(1, 0, PROFIL_P3)], "części podają różną albo zerową liczbę części"],
		["część bez danych profilu", () => [czescIcc(1, 2, P3_1), czescIcc(2, 2, Buffer.alloc(0))], "pusta część profilu"],
		["zepsuty znacznik „acsp”", () => [czescIcc(1, 1, zmieniony((p) => p.write("ACSP", 36, "latin1")))], "brak znacznika acsp"],
		// Liczba tagów (bajty 128–131) za duża: tabela po 12 B na tag kończy się za profilem.
		["tabela tagów poza profilem", () => [czescIcc(1, 1, zmieniony((p) => p.writeUInt32BE(PROFIL_P3.length, 128)))], "tabela tagów wychodzi poza profil"],
		// Rozmiar pierwszego tagu (bajty 140–143) = cały profil: tag kończy się za profilem.
		["tag poza profilem", () => [czescIcc(1, 1, zmieniony((p) => p.writeUInt32BE(PROFIL_P3.length, 140)))], `tag ${PIERWSZY_TAG} wychodzi poza profil`],
		// Początek pierwszego tagu (bajty 136–139) w samej tabeli tagów.
		["tag zaczyna się w tabeli tagów", () => [czescIcc(1, 1, zmieniony((p) => p.writeUInt32BE(132, 136)))], `tag ${PIERWSZY_TAG} wychodzi poza profil`],
		["profil krótszy niż 132 B", () => [czescIcc(1, 1, PROFIL_P3.subarray(0, 100))], "profil krótszy niż 132 B (100 B)"],
	] as [string, () => Buffer[], string][])("%s: plik odrzucony z dokładnym powodem", async (_, czesci, szczegol) => {
		const plik = await zCzesciami(...czesci());
		expect(segmentyJpeg(plik)).toContain("APP2 ICC_PROFILE"); // strażnik
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(`nie udało się wyczyścić pliku (${KOMUNIKAT_ICC} (${szczegol})) — nie wysyłam pliku`);
	});

	test("śmieci zamiast profilu: plik odrzucony", async () => {
		const plik = await zCzesciami(czescIcc(1, 1, Buffer.from("SMIECI-".repeat(70), "latin1")));
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(`nie udało się wyczyścić pliku (${KOMUNIKAT_ICC} (`);
	});

	test("zły profil: plikiDoWgrania odrzuca bez znaku wodnego", async () => {
		const plik = await zCzesciami(czescIcc(1, 2, P3_1));
		const nalozZnak = vi.fn(async (_bufor: Buffer) => Buffer.from("ZNAK-WODNY"));
		await expect(plikiDoWgrania(plik, KLUCZ, { nalozZnak, dekoduj: dekoderPikseli(sharp), ...WERSJA_I_NAZWA })).rejects.toThrow(`${KOMUNIKAT_ICC} (brak części 2 z 2)`);
		expect(nalozZnak).not.toHaveBeenCalled();
	});
});

// --- Znacznik DNL (R2-DNL) ---
// DNL zapisuje wysokość obrazu dopiero za danymi skanu. Przy wysokości 0 w SOF sharp takiego pliku nie odczyta, a obok zwykłej
// wysokości dekoder DNL pomija (E3) — taki segment mógłby tylko chować dane. Plik z DNL czyszczenie odrzuca, zanim zdekoduje go sharp.

describe("wyczyscExifDoR2(): znacznik DNL", () => {
	const KOMUNIKAT_DNL = "znacznik DNL (wysokość obrazu zapisana za danymi obrazu) — nieobsługiwany rodzaj JPEG-a";
	// Segment DNL (FF DC, długość 4, wysokość) tuż przed EOI, czyli za danymi jedynego skanu.
	const zDnl = (b: Buffer, wysokosc: number) => wstaw(b, b.length - 2, Buffer.from([0xff, 0xdc, 0x00, 0x04, wysokosc >> 8, wysokosc & 0xff]));

	test("strażnik (E3): DNL obok zwykłej wysokości dekoder pomija, a przy wysokości 0 w SOF sharp nie odczyta pliku", async () => {
		const bezDnl = await obraz(64, 48).jpeg().toBuffer();
		expect(await pikseleIObrotBezZmian(bezDnl, zDnl(bezDnl, 48), dekoderPikseli(sharp))).toBe(true);
		const zZerem = zDnl(bezDnl, 48);
		zZerem.writeUInt16BE(0, pozycjaSegmentu(zZerem, 0xc0) + 5); // wysokość w SOF0: za długością (2 B) i precyzją (1 B)
		await expect(sharp(zZerem).raw().toBuffer()).rejects.toThrow();
	});

	test.each([
		["za danymi obrazu, przy zwykłej wysokości w SOF", 48],
		["przy wysokości 0 w SOF", 0],
	])("DNL %s: plik odrzucony z komunikatem o DNL, a nie z błędem sharp", async (_, wysokoscWSof) => {
		const plik = zDnl(await obraz(64, 48).jpeg().toBuffer(), 48);
		plik.writeUInt16BE(wysokoscWSof, pozycjaSegmentu(plik, 0xc0) + 5);
		expect(segmentyJpeg(plik)).toContain("DNL"); // segmentyJpeg dalej pokazuje DNL (np. w sprawdz-czyszczenie)
		expect(() => wyczyscExifDoR2(plik, KLUCZ)).toThrow(`nie udało się wyczyścić pliku (${KOMUNIKAT_DNL})`);
		const nalozZnak = vi.fn(async (_bufor: Buffer) => Buffer.from("ZNAK-WODNY"));
		await expect(plikiDoWgrania(plik, KLUCZ, { nalozZnak, dekoduj: dekoderPikseli(sharp), ...WERSJA_I_NAZWA })).rejects.toThrow(KOMUNIKAT_DNL);
		expect(nalozZnak).not.toHaveBeenCalled();
	});
});

// --- Pliki do R2: czyszczenie, porównanie, znak wodny ---

describe("plikiDoWgrania()", () => {
	const dekoduj = dekoderPikseli(sharp);
	const atrapaZnaku = () => vi.fn(async (_bufor: Buffer) => Buffer.from("ZNAK-WODNY"));
	const KOMUNIKAT_POROWNANIA =
		"nie udało się wyczyścić pliku (po czyszczeniu zmieniły się piksele albo obrót — to błąd skryptu, nie zdjęcia) — nie wysyłam pliku. " +
		"Zachowaj ten plik i wklej komunikat do czatu z Claude.";

	test("pod zdjecia/ idzie czysty plik, a znak wodny powstaje z czystego", async () => {
		const nalozZnak = atrapaZnaku();
		const pliki = await plikiDoWgrania(Z_APARATU, KLUCZ, { nalozZnak, dekoduj, ...WERSJA_I_NAZWA });
		const czysty = wyczyscExifDoR2(Z_APARATU, KLUCZ);
		expect(pliki.map((p) => [p.klucz, p.typ])).toEqual([
			["zdjecia/DSC_1.jpg", "image/jpeg"],
			["znak/DSC_1.jpg", "image/jpeg"],
		]);
		expect(pliki[0].bufor.equals(czysty)).toBe(true);
		expect(WARTOWNICY.filter((w) => pliki[0].bufor.includes(w))).toEqual([]);
		expect(nalozZnak).toHaveBeenCalledTimes(1);
		expect(nalozZnak.mock.calls[0][0].equals(czysty)).toBe(true);
		expect(pliki[1].bufor.toString()).toBe("ZNAK-WODNY");
	});

	test.each([
		["PNG (po nazwie)", KLUCZ.replace(".jpg", ".png"), Z_APARATU, "to nie JPG"],
		["PNG nazwany .jpg (po treści)", KLUCZ, PNG, "to nie jest plik JPEG"],
		["klucz spoza zdjecia/", "znak/DSC_1.jpg", Z_APARATU, "nieoczekiwany klucz R2"],
	] as [string, string, Buffer, string][])("%s: błąd, zanim powstanie znak wodny", async (_, klucz, plik, komunikat) => {
		const nalozZnak = atrapaZnaku();
		await expect(plikiDoWgrania(plik, klucz, { nalozZnak, dekoduj, ...WERSJA_I_NAZWA })).rejects.toThrow(komunikat);
		expect(nalozZnak).not.toHaveBeenCalled();
	});

	// D8: błąd mówi, która wersja i który plik zawiódł. Przedrostek dostają błędy czyszczenia, porównania i znaku wodnego,
	// a pierwotny błąd zostaje w `cause`.
	test("PNG nazwany .jpg jako „przed”: komunikat zaczyna się od wersji i nazwy pliku, dalej dzisiejszy tekst, a cause to pierwotny błąd", async () => {
		const nalozZnak = atrapaZnaku();
		const blad: Error = await plikiDoWgrania(PNG, KLUCZ, { nalozZnak, dekoduj, wersja: "przed", nazwa: "wrzesień_26_PRZED_DSC7060.jpg" }).then(
			() => {
				throw new Error("plikiDoWgrania nie rzuciła błędu");
			},
			(err: Error) => err,
		);
		const dalej = `nie udało się wyczyścić pliku (to nie jest plik JPEG)${DOPISEK_CZYSZCZENIA}`;
		expect(blad.message).toBe(`wersja "przed" (wrzesień_26_PRZED_DSC7060.jpg): ${dalej}`);
		expect(blad.cause).toBeInstanceOf(Error);
		expect((blad.cause as Error).message).toBe(dalej);
		expect(nalozZnak).not.toHaveBeenCalled();
	});

	test("błąd znaku wodnego też dostaje przedrostek, a cause to błąd z nalozZnak", async () => {
		const pierwotny = new Error("nie mogę wczytać logo do znaku wodnego");
		const nalozZnak = vi.fn(async (_bufor: Buffer): Promise<Buffer> => {
			throw pierwotny;
		});
		const blad: Error = await plikiDoWgrania(Z_APARATU, KLUCZ, { nalozZnak, dekoduj, wersja: "przed", nazwa: "przed_DSC_1.jpg" }).then(
			() => {
				throw new Error("plikiDoWgrania nie rzuciła błędu");
			},
			(err: Error) => err,
		);
		expect(blad.message).toBe('wersja "przed" (przed_DSC_1.jpg): nie mogę wczytać logo do znaku wodnego');
		expect(blad.cause).toBe(pierwotny);
		expect(nalozZnak).toHaveBeenCalledTimes(1); // czyszczenie i porównanie przeszły, zawiódł dopiero znak
	});

	test("klucz spoza zdjecia/ (błąd jeszcze przed czyszczeniem) też dostaje przedrostek", async () => {
		await expect(plikiDoWgrania(Z_APARATU, "znak/DSC_1.jpg", { nalozZnak: atrapaZnaku(), dekoduj, ...WERSJA_I_NAZWA })).rejects.toThrow(
			/^wersja "po" \(DSC_1\.jpg\): nieoczekiwany klucz R2/,
		);
	});

	const OBRAZ = { piksele: Buffer.from([1, 2, 3]), szerokosc: 3, wysokosc: 1, orientacja: 6 as number | undefined };
	test.each([
		["inne piksele", { ...OBRAZ, piksele: Buffer.from([1, 2, 4]) }],
		["inny obrót", { ...OBRAZ, orientacja: 1 }],
		["inne wymiary", { ...OBRAZ, szerokosc: 1, wysokosc: 3 }],
		["czysty plik nie do odczytania", null],
	] as [string, typeof OBRAZ | null][])("dekoder po czyszczeniu pokazuje: %s — błąd i bez znaku wodnego", async (_, poCzyszczeniu) => {
		const czysty = wyczyscExifDoR2(Z_APARATU, KLUCZ);
		const dekodujAtrapa = async (bufor: Buffer) => {
			if (!bufor.equals(czysty)) return OBRAZ;
			if (!poCzyszczeniu) throw new Error("nie do odczytania");
			return poCzyszczeniu;
		};
		const nalozZnak = atrapaZnaku();
		await expect(plikiDoWgrania(Z_APARATU, KLUCZ, { nalozZnak, dekoduj: dekodujAtrapa, ...WERSJA_I_NAZWA })).rejects.toThrow(
			new Error(`wersja "po" (DSC_1.jpg): ${KOMUNIKAT_POROWNANIA}`),
		);
		expect(nalozZnak).not.toHaveBeenCalled();
	});

	test("oryginału nie da się odczytać: błąd czyszczenia i bez znaku wodnego", async () => {
		const nalozZnak = atrapaZnaku();
		const dekodujAtrapa = async (_bufor: Buffer): Promise<typeof OBRAZ> => {
			throw new Error("Input buffer is corrupt");
		};
		await expect(plikiDoWgrania(Z_APARATU, KLUCZ, { nalozZnak, dekoduj: dekodujAtrapa, ...WERSJA_I_NAZWA })).rejects.toThrow(
			"nie udało się wyczyścić pliku (nie da się odczytać obrazu: Input buffer is corrupt) — nie wysyłam pliku"
		);
		expect(nalozZnak).not.toHaveBeenCalled();
	});
});

// --- Dekoder pikseli na prawdziwym sharp (L1) ---
// To jedyny strażnik obrotu w czasie działania: bez orientacji z pliku zmieniony obrót wyglądałby jak „bez zmian”.

describe("dekoderPikseli() i pikseleIObrotBezZmian() na prawdziwym sharp", () => {
	const dekoduj = dekoderPikseli(sharp);
	const zObrotem = (podstawa: Buffer, orientacja: number) =>
		zExif(podstawa, { "0th": { [piexif.ImageIFD.Orientation]: orientacja } });

	test("dekoder zwraca orientację z pliku, wymiary zapisane w pliku i piksele", async () => {
		const podstawa = await obraz(64, 48).jpeg().toBuffer();
		for (const orientacja of [1, 3, 6, 8]) {
			const wynik = await dekoduj(zObrotem(podstawa, orientacja));
			expect(wynik.orientacja, `orientacja ${orientacja}`).toBe(orientacja);
			expect([wynik.szerokosc, wynik.wysokosc]).toEqual([64, 48]); // sharp.raw() nie obraca, wymiary jak w pliku
			expect(wynik.piksele.length).toBe(64 * 48 * 3);
		}
	});

	test("plik bez EXIF-u: orientacja undefined", async () => {
		expect((await dekoduj(await obraz(64, 48).jpeg().toBuffer())).orientacja).toBeUndefined();
	});

	test("zdjęcie z aparatu z obrotem 6: dekoder widzi 6", async () => {
		expect((await dekoduj(Z_APARATU)).orientacja).toBe(6);
	});

	// Te same piksele, różny tylko znacznik obrotu: piexif.insert nie rusza danych obrazu.
	test("ten sam obraz z obrotem 6 i bez EXIF-u: obrót zmieniony", async () => {
		const podstawa = await obraz(64, 48).jpeg().toBuffer();
		const z6 = zObrotem(podstawa, 6);
		expect(await pikseleIObrotBezZmian(z6, podstawa, dekoduj)).toBe(false);
		expect(await pikseleIObrotBezZmian(podstawa, z6, dekoduj)).toBe(false);
	});

	test("ten sam obraz z obrotem 6 i 8: obrót zmieniony", async () => {
		const podstawa = await obraz(64, 48).jpeg().toBuffer();
		expect(await pikseleIObrotBezZmian(zObrotem(podstawa, 6), zObrotem(podstawa, 8), dekoduj)).toBe(false);
	});

	test("kontrola: ten sam obraz z tym samym obrotem — bez zmian", async () => {
		const podstawa = await obraz(64, 48).jpeg().toBuffer();
		expect(await pikseleIObrotBezZmian(zObrotem(podstawa, 6), zObrotem(podstawa, 6), dekoduj)).toBe(true);
		expect(await pikseleIObrotBezZmian(podstawa, podstawa, dekoduj)).toBe(true);
	});

	test("inne piksele przy tym samym obrocie: zmienione", async () => {
		const jeden = zObrotem(await obraz(64, 48, 1).jpeg().toBuffer(), 6);
		const drugi = zObrotem(await obraz(64, 48, 2).jpeg().toBuffer(), 6);
		expect(await pikseleIObrotBezZmian(jeden, drugi, dekoduj)).toBe(false);
	});
});

// --- Logika scripts/sprawdz-czyszczenie.mjs (sam skrypt uruchamia tylko Wiktor) ---

describe("sprawdzCzyszczenie()", () => {
	const zaleznosci = { dekoduj: dekoderPikseli(sharp), exifr };
	const GPS_ZNALEZIONE = { latitude: 52.4, longitude: 16.9 };
	const GPS_TEKST = '{"latitude":52.4,"longitude":16.9}';

	test("plik do wyczyszczenia: segmenty, GPS, co zostaje, poprawione pola, profil i porównanie — bez problemu", async () => {
		const czysty = wyczyscExifDoR2(Z_APARATU, KLUCZ);
		const { linie, problem } = await sprawdzCzyszczenie(Z_APARATU, "DSC_1.jpg", zaleznosci);
		expect(problem).toBe(false);
		expect(linie).toEqual([
			`Segmenty przed: ${segmentyJpeg(Z_APARATU).join(", ")}`,
			`Segmenty po:    ${segmentyJpeg(czysty).join(", ")}`,
			expect.stringMatching(/^GPS przed: \{"latitude":52\.4,"longitude":16\.9\d*\} \| po: brak$/),
			expect.stringMatching(/^Zostaje: \{"ifd0":\{"Make":"NIKON CORPORATION",/),
			"Poprawione pola EXIF: brak",
			"Profil kolorów: brak",
			"Piksele i obrót bez zmian: tak",
		]);
	});

	// E4: exifr czyta z profilu P3 z sharp opis „sP3C” i prawa „CC0”.
	test("zdjęcie z profilem P3: linia z opisem i prawami profilu", async () => {
		expect(segmentyJpeg(wyczyscExifDoR2(Z_ICC, KLUCZ))).toContain("APP2 ICC_PROFILE"); // strażnik
		const { linie, problem } = await sprawdzCzyszczenie(Z_ICC, "DSC_1.jpg", zaleznosci);
		expect(linie).toContain("Profil kolorów: sP3C (prawa: CC0)");
		expect(linie.at(-1)).toBe("Piksele i obrót bez zmian: tak");
		expect(problem).toBe(false);
	});

	test("Make z tekstem za znakiem NUL: linia z poprawionym polem, bez problemu", async () => {
		const { linie, problem } = await sprawdzCzyszczenie(await zMakeZTekstemZaNul(), "DSC_1.jpg", zaleznosci);
		expect(linie).toContain("Poprawione pola EXIF: Make: obcięty za znakiem NUL");
		expect(problem).toBe(false);
	});

	test("kilka poprawionych pól: uwagi po kolei, rozdzielone średnikiem", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			t.write("NIKON\x00", TEKST_CANON, "latin1");
			ustawWpis(t, WPIS.make, 0x010f, 129, 6, TEKST_CANON); // Make typu 129
			ustawWpis(t, WPIS_DATA_ORYGINALU, 0x8827, 3, 2, 100); // zamiast daty ISO [100, 0]
		});
		const { linie } = await sprawdzCzyszczenie(plik, "DSC_1.jpg", zaleznosci);
		expect(linie).toContain("Poprawione pola EXIF: Make: zapisany jako ASCII (był UTF-8); ISO: zostawiona pierwsza z 2 wartości");
	});

	// Przy icc: true atrapa (jak w L3), poza tym prawdziwy exifr. Prawdziwy profil P3 z sharp nie ma opisu urządzenia ani opisu
	// w kilku językach — te przypadki daje atrapa.
	const exifrZProfilem = (odczyt: () => Promise<object>) => ({
		gps: exifr.gps,
		parse: ((plik: Buffer, opcje?: { icc?: boolean }) => (opcje?.icc ? odczyt() : exifr.parse(plik, opcje))) as typeof exifr.parse,
	});

	test.each([
		[
			"opis w dwóch językach, prawa ze spacjami, urządzenie",
			{
				ProfileDescription: [
					{ lang: "en", country: "US", text: "Office monitor" },
					{ lang: "pl", country: "PL", text: "Monitor biurowy" },
				],
				ProfileCopyright: "  Kalibracja 2026  ",
				DeviceMfgDesc: "PRODUCENT-MONITORA",
				DeviceModelDesc: ["MODEL-123"],
			},
			"Profil kolorów: Office monitor, Monitor biurowy (prawa: Kalibracja 2026; urządzenie: PRODUCENT-MONITORA MODEL-123)",
		],
		["samo urządzenie (model)", { ProfileDescription: "Display", ProfileCopyright: "CC0", DeviceModelDesc: "MODEL-123" }, "Profil kolorów: Display (prawa: CC0; urządzenie: MODEL-123)"],
		["bez opisu i praw", {}, "Profil kolorów: bez opisu (prawa: brak)"],
	])("profil z atrapy exifr — %s", async (_, icc, linia) => {
		const atrapa = exifrZProfilem(async () => ({ icc }));
		const { linie, problem } = await sprawdzCzyszczenie(Z_ICC, "DSC_1.jpg", { dekoduj: dekoderPikseli(sharp), exifr: atrapa });
		expect(linie).toContain(linia);
		expect(problem).toBe(false);
	});

	test("exifr nie odczytał profilu: linia z błędem exifr, ale bez problemu", async () => {
		const atrapa = exifrZProfilem(async () => {
			throw new Error("ICC header is too short");
		});
		const { linie, problem } = await sprawdzCzyszczenie(Z_ICC, "DSC_1.jpg", { dekoduj: dekoderPikseli(sharp), exifr: atrapa });
		expect(linie).toContain("Profil kolorów: jest, ale exifr nie odczytał opisu (ICC header is too short)");
		expect(linie).toHaveLength(7);
		expect(linie.at(-1)).toBe("Piksele i obrót bez zmian: tak");
		expect(problem).toBe(false);
	});

	test.each([
		["nie JPEG", Buffer.from("to nie jest jpeg"), "DSC_1.jpg", "(to nie jest plik JPEG)"],
		["PNG", Buffer.from("PNG"), "DSC_2.png", "(to nie JPG — do R2 wysyłamy tylko JPG)"],
	] as [string, Buffer, string, string][])("%s: Błąd i problem", async (_, plik, nazwa, powod) => {
		const { linie, problem } = await sprawdzCzyszczenie(plik, nazwa, zaleznosci);
		expect(problem).toBe(true);
		expect(linie).toHaveLength(1);
		expect(linie[0]).toMatch(/^Błąd: nie udało się wyczyścić pliku \(/);
		expect(linie[0]).toContain(powod);
	});

	test("inny obrót po czyszczeniu: NIE i problem", async () => {
		const czysty = wyczyscExifDoR2(Z_APARATU, KLUCZ);
		const obraz = { piksele: Buffer.from([1]), szerokosc: 1, wysokosc: 1, orientacja: 6 as number | undefined };
		const dekoduj = async (bufor: Buffer) => (bufor.equals(czysty) ? { ...obraz, orientacja: 1 } : obraz);
		const { linie, problem } = await sprawdzCzyszczenie(Z_APARATU, "DSC_1.jpg", { dekoduj, exifr });
		expect(problem).toBe(true);
		expect(linie.at(-1)).toBe("Piksele i obrót bez zmian: NIE");
	});

	// L2: prawdziwy czysty plik nie ma GPS, więc exifr dostaje atrapę, która coś znajduje. Liczy się, że sprawdzCzyszczenie
	// pyta o GPS oryginał i potem plik po czyszczeniu, a GPS znaleziony po czyszczeniu to problem — nawet gdy piksele są bez zmian.
	test.each([
		["GPS przed i po", GPS_ZNALEZIONE, GPS_ZNALEZIONE, true, `GPS przed: ${GPS_TEKST} | po: ${GPS_TEKST}`],
		["GPS tylko po czyszczeniu", undefined, GPS_ZNALEZIONE, true, `GPS przed: brak | po: ${GPS_TEKST}`],
		["GPS tylko przed czyszczeniem", GPS_ZNALEZIONE, undefined, false, `GPS przed: ${GPS_TEKST} | po: brak`],
		["brak GPS", undefined, undefined, false, "GPS przed: brak | po: brak"],
	])("L2: %s", async (_, gpsPrzed, gpsPo, problemOczekiwany, liniaGps) => {
		const czysty = wyczyscExifDoR2(Z_APARATU, KLUCZ);
		// Typy exifr nie dopuszczają undefined z gps(), a prawdziwy exifr zwraca go, gdy w pliku nie ma GPS — stąd rzutowanie.
		const gps = vi.fn(async (bufor: unknown) => ((bufor as Buffer).equals(czysty) ? gpsPo : gpsPrzed) as typeof GPS_ZNALEZIONE);
		const { linie, problem } = await sprawdzCzyszczenie(Z_APARATU, "DSC_1.jpg", { dekoduj: dekoderPikseli(sharp), exifr: { gps, parse: exifr.parse } });
		expect(linie).toContain(liniaGps);
		expect(linie.at(-1)).toBe("Piksele i obrót bez zmian: tak"); // piksele nie są powodem problemu — decyduje sam GPS
		expect(problem).toBe(problemOczekiwany);
		expect(gps).toHaveBeenCalledTimes(2);
	});

	// L3: „Zostaje” ma pokazać wszystko, co exifr znajdzie w pliku po czyszczeniu, także miniaturę (1st IFD), Interop, XMP i IPTC.
	// Prawdziwy czysty plik ich nie ma, więc exifr dostaje „po czyszczeniu” plik z tymi blokami: liczy się, jakie opcje poda mu skrypt.
	test("L3: „Zostaje” pokazuje też 1st IFD, Interop, XMP i IPTC", async () => {
		const exifrZPozostalosciami = {
			gps: exifr.gps,
			parse: ((_czysty: Buffer, opcje: object) => exifr.parse(Z_APARATU, opcje)) as typeof exifr.parse,
		};
		const { linie } = await sprawdzCzyszczenie(Z_APARATU, "DSC_1.jpg", { dekoduj: dekoderPikseli(sharp), exifr: exifrZPozostalosciami });
		const linia = linie.find((l) => l.startsWith("Zostaje: "));
		expect(linia, "brak linii „Zostaje: …”").toBeDefined();
		const zostaje = JSON.parse(linia!.slice("Zostaje: ".length));
		expect(zostaje.ifd1, "1st IFD (miniatura)").toBeDefined();
		expect(zostaje.interop.InteropIndex, "Interop").toBe("R03");
		expect(zostaje.aux.SerialNumber, "XMP").toBe("XMP-SERIAL-777");
		expect(zostaje.iptc.Byline, "IPTC").toBe("IPTC-AUTOR");
		expect(Object.keys(zostaje), "bloki osobno (mergeOutput: false)").toEqual(expect.arrayContaining(["ifd0", "exif"]));
	});
});

// --- Jeden plik z dysku w sprawdz-czyszczenie.mjs (D5) ---
// Odczyt podaje test (czytaj), więc na dysku nic nie leży. Skrypt przekazuje tu readFileSync.

describe("sprawdzPlik()", () => {
	const zaleznosci = { dekoduj: dekoderPikseli(sharp), exifr };

	// Ścieżka z „/” i z „\” (Windows): nazwa pliku do sprawdzCzyszczenie() to część za ostatnim ukośnikiem.
	test.each(["images/DSC_1.jpg", "C:\\kopie\\DSC_1.jpg"])("odczytany plik (%s): ten sam wynik co sprawdzCzyszczenie() dla nazwy bez folderu", async (sciezka) => {
		const czytaj = vi.fn((_sciezka: string) => Z_APARATU);
		const wynik = await sprawdzPlik(sciezka, { czytaj, ...zaleznosci });
		expect(czytaj).toHaveBeenCalledTimes(1);
		expect(czytaj).toHaveBeenCalledWith(sciezka);
		expect(wynik).toEqual(await sprawdzCzyszczenie(Z_APARATU, "DSC_1.jpg", zaleznosci));
		expect(wynik.problem).toBe(false); // strażnik: porównujemy wynik bez błędu, a nie dwa razy „Błąd: …”
	});

	test("plik innego formatu w ścieżce z „\\”: błąd czyszczenia z nazwy za ostatnim ukośnikiem, nie z całej ścieżki", async () => {
		const { linie, problem } = await sprawdzPlik("C:\\kopie\\DSC_2.png", { czytaj: () => Z_APARATU, ...zaleznosci });
		expect(problem).toBe(true);
		expect(linie).toEqual([`Błąd: nie udało się wyczyścić pliku (to nie JPG — do R2 wysyłamy tylko JPG)${DOPISEK_CZYSZCZENIA}`]);
	});

	const bladOdczytu = (code?: string, message = "nie ważne") => () => {
		throw Object.assign(new Error(message), code ? { code } : {});
	};

	// Folder, brak pliku i brak dostępu to „Błąd: …” i problem, a nie wyjątek, który zakończyłby skrypt przed resztą plików.
	test.each([
		["ENOENT", "ENOENT", "Błąd: nie ma pliku images/DSC_9.jpg"],
		["EISDIR", "EISDIR", "Błąd: images/DSC_9.jpg to folder, a nie plik JPG"],
		["EACCES", "EACCES", "Błąd: nie mogę odczytać pliku images/DSC_9.jpg (EACCES)"],
		["błąd bez kodu", undefined, "Błąd: nie mogę odczytać pliku images/DSC_9.jpg (dysk zniknął)"],
	])("czytaj rzuca: %s", async (_, code, oczekiwana) => {
		const czytaj = vi.fn(bladOdczytu(code, "dysk zniknął"));
		const wynik = await sprawdzPlik("images/DSC_9.jpg", { czytaj, ...zaleznosci });
		expect(wynik).toEqual({ linie: [oczekiwana], problem: true });
		expect(czytaj).toHaveBeenCalledWith("images/DSC_9.jpg");
	});
});

// --- Ostrzeżenie, gdy exifr nie odczyta części EXIF-u (E1) ---
// Prawdziwy exifr z tymi samymi opcjami co pobierzExif() w sync-images.mjs ({ pick: POLA_EXIF_DO_BAZY }).

describe("ostrzezenieOdczytuExif() na prawdziwym exifr", () => {
	const SCIEZKA_ZDJECIA = "images/DSC_1.jpg";
	const opcje = { pick: POLA_EXIF_DO_BAZY };

	test("Make typu 129 (EXIF 3.0): exifr nie rzuca, tylko oddaje errors — skrypt ostrzega", async () => {
		const plik = await zdjecieZPoprawionymExif((t) => {
			t.write("NIKON\x00", TEKST_CANON, "latin1"); // na miejscu „Canon” (6 B)
			ustawWpis(t, WPIS.make, 0x010f, 129, 6, TEKST_CANON);
		});
		const wynik = await exifr.parse(plik, opcje); // bez try/catch: sam odczyt nie może rzucić
		expect(wynik?.errors, "strażnik (E1): exifr oddaje listę errors zamiast pól").toBeDefined();
		const ostrzezenie = ostrzezenieOdczytuExif(wynik, SCIEZKA_ZDJECIA);
		expect(ostrzezenie?.startsWith(`⚠️  Nie udało się odczytać części danych z aparatu (EXIF) z ${SCIEZKA_ZDJECIA}: `)).toBe(true);
	});

	test("zdjęcie z aparatu (Make typu ASCII): bez fałszywego ostrzeżenia, a pola są odczytane", async () => {
		const wynik = await exifr.parse(Z_APARATU, opcje);
		expect(wynik.Make, "strażnik: exifr naprawdę odczytał EXIF").toBe("NIKON CORPORATION");
		expect(ostrzezenieOdczytuExif(wynik, SCIEZKA_ZDJECIA)).toBeNull();
	});
});

// --- Obieg galeria.json → baza → galeria.json ---

const SCIEZKA = "src/data/galeria.json"; // tylko do komunikatów błędów — pliku nie czytamy

function exif(zmiany: Record<string, unknown> = {}) {
	return {
		iso: null,
		przyslona: null,
		ogniskowa: null,
		czasNaswietlania: null,
		dataWykonania: null,
		make: null,
		model: null,
		lensModel: null,
		...zmiany,
	};
}

// Trzy zdjęcia w układzie pól jak w src/data/galeria.json, posortowane po nazwie (tak jak eksport).
const LISTA_Z_GITA = [
	{
		nazwaPliku: "DSC_0001.jpg",
		opis: 'Złoty zegarek „na białym” & pasek "skórzany"',
		kategorie: ["Zegarki", "Biżuteria"],
		szerokosc: 3000,
		wysokosc: 2000,
		klucz: "zdjecia/DSC_0001.jpg",
		kluczPrzed: "zdjecia/przed_DSC_0001.jpg",
		wyroznione: true,
		paraSuwaka: false,
		najlepsze: false,
		exif: exif({
			iso: 100,
			przyslona: 5.6,
			ogniskowa: 50,
			czasNaswietlania: 0.004,
			dataWykonania: "2026-10-26T12:00:00.000Z",
			make: "NIKON CORPORATION",
			model: "NIKON D7500",
			lensModel: "50.0 mm f/1.4",
		}),
	},
	{
		nazwaPliku: "październik_26_EDYCJA_DSC7102.jpg",
		opis: "Pierścionek",
		kategorie: ["Biżuteria"],
		szerokosc: 2000,
		wysokosc: 2000,
		klucz: "zdjecia/październik_26_EDYCJA_DSC7102.jpg",
		kluczPrzed: "zdjecia/październik_26_PRZED_DSC7102.jpg",
		wyroznione: false,
		paraSuwaka: true,
		najlepsze: true,
		exif: exif({ iso: 200 }),
	},
	{
		nazwaPliku: "wrzesień_26_EDYCJA_DSC7062.jpg",
		opis: "",
		kategorie: [],
		szerokosc: null,
		wysokosc: null,
		klucz: "zdjecia/wrzesień_26_EDYCJA_DSC7062.jpg",
		kluczPrzed: null,
		wyroznione: false,
		paraSuwaka: false,
		najlepsze: false,
		exif: exif(),
	},
];

function obieg(tekst: string, db = new DatabaseSync(":memory:")) {
	zapiszListeWBazie(db, wczytajListe(tekst, SCIEZKA), SCIEZKA);
	return { db, tekst: tekstGalerii(listaZBazy(db)) };
}

describe("obieg galeria.json → baza → galeria.json", () => {
	test("plik w formacie z gita wraca identyczny co do znaku", () => {
		const tekst = JSON.stringify(LISTA_Z_GITA, null, 2) + "\n";
		expect(obieg(tekst).tekst).toBe(tekst);
	});

	// Wartości wpisane w teście (osiem kombinacji trzech znaczników), a nie odczytane z testowanej funkcji:
	// najlepsze nie może się mieszać z wyroznione ani z paraSuwaka, a true i false wracają bez zmian.
	test("najlepsze, wyroznione i paraSuwaka: każda kombinacja wraca z bazy bez zmian", () => {
		const kombinacje = [false, true].flatMap((wyroznione) =>
			[false, true].flatMap((paraSuwaka) => [false, true].map((najlepsze) => ({ wyroznione, paraSuwaka, najlepsze }))),
		);
		expect(kombinacje).toHaveLength(8);
		const lista = kombinacje.map((znaczniki, i) => ({
			nazwaPliku: `DSC_${String(i + 1).padStart(4, "0")}.jpg`,
			opis: "",
			kategorie: [],
			szerokosc: null,
			wysokosc: null,
			klucz: null,
			kluczPrzed: null,
			...znaczniki,
			exif: exif(),
		}));
		const tekst = JSON.stringify(lista, null, 2) + "\n";
		const { db, tekst: poObiegu } = obieg(tekst);
		expect(poObiegu).toBe(tekst);
		expect(listaZBazy(db).map(({ wyroznione, paraSuwaka, najlepsze }) => ({ wyroznione, paraSuwaka, najlepsze }))).toEqual(kombinacje);
	});

	// Dzisiejszy src/data/galeria.json nie ma jeszcze pola najlepsze (dostanie je przy najbliższym sync-images u Wiktora).
	test("plik bez pola najlepsze (format dzisiejszego galeria.json) wczytuje się bez błędu, a eksport dopisuje „najlepsze”: false za paraSuwaka", () => {
		const bezNajlepsze = LISTA_Z_GITA.map((zdjecie) => {
			const kopia: Record<string, unknown> = { ...zdjecie };
			delete kopia.najlepsze;
			return kopia;
		});
		expect(bezNajlepsze.every((zdjecie) => !("najlepsze" in zdjecie)), "strażnik: dane wejściowe nie mają pola najlepsze").toBe(true);
		const tekst = JSON.stringify(bezNajlepsze, null, 2) + "\n";

		expect(() => wczytajListe(tekst, SCIEZKA)).not.toThrow();
		const po = obieg(tekst).tekst;
		// Pole `najlepsze` dopisane w miejscu, gdzie stoi w LISTA_Z_GITA (tuż za paraSuwaka), wszystkie false.
		const oczekiwana = LISTA_Z_GITA.map((zdjecie) => ({ ...zdjecie, najlepsze: false }));
		expect(po).toBe(JSON.stringify(oczekiwana, null, 2) + "\n");
		expect(po.match(/"paraSuwaka": (true|false),\n    "najlepsze": false,\n    "exif"/g)).toHaveLength(LISTA_Z_GITA.length);
		// Drugi obieg już niczego nie zmienia.
		expect(obieg(po).tekst).toBe(po);
	});

	test("nazwa przed w bazie pochodzi z klucza", () => {
		const { db } = obieg(JSON.stringify(LISTA_Z_GITA));
		const wiersz = db
			.prepare("SELECT nazwa_pliku_przed FROM zdjecia WHERE nazwa_pliku = ?")
			.get("październik_26_EDYCJA_DSC7102.jpg") as { nazwa_pliku_przed: string };
		expect(wiersz.nazwa_pliku_przed).toBe("październik_26_PRZED_DSC7102.jpg");
	});

	test("tests/dane/galeria.json: dane bez strat, drugi obieg identyczny", () => {
		const tekst = readFileSync(new URL("../dane/galeria.json", import.meta.url), "utf8");
		const dane: { nazwaPliku: string }[] = JSON.parse(tekst);
		// Eksport sortuje po nazwie (SQLite porównuje bajty UTF-8, „<” znaki UTF-16 — dla tych nazw to ta sama kolejność).
		const posortowane = [...dane].sort((a, b) => (a.nazwaPliku < b.nazwaPliku ? -1 : a.nazwaPliku > b.nazwaPliku ? 1 : 0));

		const pierwszy = obieg(tekst).tekst;
		expect(JSON.parse(pierwszy)).toEqual(posortowane);
		expect(obieg(pierwszy).tekst).toBe(pierwszy);
	});

	test("zastępuje starą bazę z innego komputera", () => {
		const db = new DatabaseSync(":memory:");
		db.exec("CREATE TABLE zdjecia (id INTEGER PRIMARY KEY, nazwa_pliku TEXT)");
		db.prepare("INSERT INTO zdjecia (nazwa_pliku) VALUES (?)").run("STARE_DSC_9999.jpg");

		zapiszListeWBazie(db, LISTA_Z_GITA, SCIEZKA);
		expect(listaZBazy(db)).toEqual(LISTA_Z_GITA);
	});

	test("błąd w połowie zostawia poprzednią bazę", () => {
		const { db } = obieg(JSON.stringify(LISTA_Z_GITA));
		const zPowtorzeniem = [LISTA_Z_GITA[0], LISTA_Z_GITA[1], LISTA_Z_GITA[0]];

		expect(() => zapiszListeWBazie(db, zPowtorzeniem, SCIEZKA)).toThrow("Nie udało się odtworzyć bazy");
		expect(listaZBazy(db)).toEqual(LISTA_Z_GITA);
	});
});

// --- Zapis po --podmien (M10c) ---

describe("zapiszPodmianeWBazie()", () => {
	const STARE = LISTA_Z_GITA[0]; // pełny EXIF, „przed”, 3000×2000
	const DRUGIE = LISTA_Z_GITA[1];
	const KOLUMNY_ZAPISU = "nazwa_pliku_przed, r2_klucz, r2_klucz_przed, szerokosc, wysokosc, iso, przyslona, ogniskowa, czas_naswietlania, data_wykonania, make, model, lens_model";

	// Wiersz STARE tak, jak leży w bazie po obiegu z galeria.json — wpisany z ręki, nie odczytany z testowanej funkcji.
	const STARY_WIERSZ = {
		nazwa_pliku_przed: "przed_DSC_0001.jpg",
		r2_klucz: "zdjecia/DSC_0001.jpg",
		r2_klucz_przed: "zdjecia/przed_DSC_0001.jpg",
		szerokosc: 3000,
		wysokosc: 2000,
		iso: 100,
		przyslona: 5.6,
		ogniskowa: 50,
		czas_naswietlania: 0.004,
		data_wykonania: "2026-10-26T12:00:00.000Z",
		make: "NIKON CORPORATION",
		model: "NIKON D7500",
		lens_model: "50.0 mm f/1.4",
	};
	const EXIF_PUSTY = { iso: null, przyslona: null, ogniskowa: null, czas_naswietlania: null, data_wykonania: null, make: null, model: null, lens_model: null };

	function bazaZeZdjeciami() {
		const db = new DatabaseSync(":memory:");
		zapiszListeWBazie(db, [STARE, DRUGIE], SCIEZKA);
		const idZdjecia = (nazwa: string) => (db.prepare("SELECT id FROM zdjecia WHERE nazwa_pliku = ?").get(nazwa) as { id: number }).id;
		const wiersz = (id: number) => ({ ...(db.prepare(`SELECT ${KOLUMNY_ZAPISU} FROM zdjecia WHERE id = ?`).get(id) as object) });
		return { db, id: idZdjecia(STARE.nazwaPliku), idDrugiego: idZdjecia(DRUGIE.nazwaPliku), wiersz };
	}

	// Dane podmiany jak z podmienPlik(), gdy nic poza EXIF-em się nie zmieniło: te same nazwa, klucze i wymiary.
	const bezZmianPozaExif = (id: number, exif: Record<string, number | string | null>) => ({
		nazwaPrzed: "przed_DSC_0001.jpg",
		kluczPo: "zdjecia/DSC_0001.jpg",
		kluczPrzed: "zdjecia/przed_DSC_0001.jpg",
		wymiary: { szerokosc: 3000, wysokosc: 2000 },
		exif: { ...EXIF_PUSTY, ...exif } as typeof EXIF_PUSTY,
		id,
	});

	test("strażnik: wiersz w bazie ma dane wpisane w teście", () => {
		const { id, wiersz } = bazaZeZdjeciami();
		expect(wiersz(id)).toEqual(STARY_WIERSZ);
	});

	// Dla każdej kolumny osobno: nowa wartość tylko w niej, w pozostałych null → zmienia się ona, reszta zostaje stara.
	test.each([
		["iso", 400],
		["przyslona", 8],
		["ogniskowa", 85],
		["czas_naswietlania", 0.01],
		["data_wykonania", "2026-11-01T08:30:00.000Z"],
		["make", "CANON"],
		["model", "EOS R6"],
		["lens_model", "RF 85 mm"],
	])("pole EXIF %s: niepusta wartość zmienia kolumnę, null w pozostałych zostawia stare", (kolumna, nowa) => {
		const { db, id, wiersz } = bazaZeZdjeciami();
		zapiszPodmianeWBazie(db, bezZmianPozaExif(id, { [kolumna]: nowa }));
		expect(wiersz(id)).toEqual({ ...STARY_WIERSZ, [kolumna]: nowa });
	});

	test("część pól EXIF null: te zostają stare, niepuste się zmieniają", () => {
		const { db, id, wiersz } = bazaZeZdjeciami();
		zapiszPodmianeWBazie(db, bezZmianPozaExif(id, { przyslona: 8, czas_naswietlania: 0.01, model: "NIKON Z6" }));
		expect(wiersz(id)).toEqual({ ...STARY_WIERSZ, przyslona: 8, czas_naswietlania: 0.01, model: "NIKON Z6" });
	});

	test("wszystkie pola EXIF null (nowy plik bez EXIF-u): dane z aparatu bez zmian", () => {
		const { db, id, wiersz } = bazaZeZdjeciami();
		zapiszPodmianeWBazie(db, bezZmianPozaExif(id, {}));
		expect(wiersz(id)).toEqual(STARY_WIERSZ);
	});

	test("wszystkie pola EXIF niepuste: wszystkie zmienione", () => {
		const { db, id, wiersz } = bazaZeZdjeciami();
		const nowy = { iso: 400, przyslona: 8, ogniskowa: 85, czas_naswietlania: 0.01, data_wykonania: "2026-11-01T08:30:00.000Z", make: "CANON", model: "EOS R6", lens_model: "RF 85 mm" };
		zapiszPodmianeWBazie(db, bezZmianPozaExif(id, nowy));
		expect(wiersz(id)).toEqual({ ...STARY_WIERSZ, ...nowy });
	});

	test("nazwa „przed”, klucze i wymiary są zapisane zawsze tak, jak przyszły — także z EXIF-em null", () => {
		const { db, id, wiersz } = bazaZeZdjeciami();
		zapiszPodmianeWBazie(db, {
			nazwaPrzed: "nowe_PRZED_DSC_0001.jpg",
			kluczPo: "zdjecia/nowe_DSC_0001.jpg",
			kluczPrzed: "zdjecia/nowe_PRZED_DSC_0001.jpg",
			wymiary: { szerokosc: 2000, wysokosc: 3000 },
			exif: EXIF_PUSTY,
			id,
		});
		expect(wiersz(id)).toEqual({
			...STARY_WIERSZ,
			nazwa_pliku_przed: "nowe_PRZED_DSC_0001.jpg",
			r2_klucz: "zdjecia/nowe_DSC_0001.jpg",
			r2_klucz_przed: "zdjecia/nowe_PRZED_DSC_0001.jpg",
			szerokosc: 2000,
			wysokosc: 3000,
		});
	});

	test("nazwa „przed”, klucz „przed” i wymiary null też są zapisane (bez COALESCE przy tych polach)", () => {
		const { db, id, wiersz } = bazaZeZdjeciami();
		zapiszPodmianeWBazie(db, { ...bezZmianPozaExif(id, {}), nazwaPrzed: null, kluczPrzed: null, wymiary: { szerokosc: null, wysokosc: null } });
		expect(wiersz(id)).toEqual({ ...STARY_WIERSZ, nazwa_pliku_przed: null, r2_klucz_przed: null, szerokosc: null, wysokosc: null });
	});

	test("zmienia tylko wiersz o podanym id", () => {
		const { db, id, idDrugiego, wiersz } = bazaZeZdjeciami();
		const drugiePrzed = wiersz(idDrugiego);
		zapiszPodmianeWBazie(db, { ...bezZmianPozaExif(id, { iso: 400, make: "CANON" }), wymiary: { szerokosc: 1, wysokosc: 2 } });
		expect(wiersz(idDrugiego)).toEqual(drugiePrzed);
		expect(listaZBazy(db).find((z) => z.nazwaPliku === DRUGIE.nazwaPliku)).toEqual(DRUGIE);
		expect(wiersz(id)).toMatchObject({ iso: 400, make: "CANON", szerokosc: 1, wysokosc: 2 });
	});
});

describe("wczytajListe()", () => {
	test("działa z BOM", () => {
		expect(wczytajListe("\uFEFF" + JSON.stringify(LISTA_Z_GITA), SCIEZKA)).toEqual(LISTA_Z_GITA);
	});

	test("konflikt gita to nie JSON", () => {
		expect(() => wczytajListe("<<<<<<< HEAD\n[]\n=======\n[]\n>>>>>>> main\n", SCIEZKA)).toThrow(
			"nie jest poprawnym JSON-em"
		);
	});

	// --- D7: pola galeria.json są sprawdzane ścisłe (E8: "false" w wyroznione dawało true, a nieznane pola znikały po cichu) ---
	// Zdjęcie z LISTY_Z_GITA z podmienionymi polami; nazwa w komunikatach to nazwa tego zdjęcia.
	const NAZWA = LISTA_Z_GITA[0].nazwaPliku; // "DSC_0001.jpg"
	const wczytaj = (zdjecie: object) => wczytajListe(JSON.stringify([zdjecie]), SCIEZKA);
	const zmienione = (zmiany: Record<string, unknown>) => ({ ...LISTA_Z_GITA[0], ...zmiany });
	const KONIEC_NIEZNANEGO = "którego ten skrypt nie zna — pewnie plik jest z nowszej wersji skryptu. Zrób git pull i uruchom skrypt jeszcze raz. Nic nie zmieniono.";
	const KONIEC_ZLEGO_TYPU = "Popraw plik albo przywróć jego poprzednią wersję z gita. Nic nie zmieniono.";

	test("strażnik: zdjęcia użyte niżej same przechodzą", () => {
		expect(wczytaj(LISTA_Z_GITA[0])).toEqual([LISTA_Z_GITA[0]]);
	});

	test("nieznane pole na górze zdjęcia: błąd z nazwą zdjęcia i pola, każe zrobić git pull", () => {
		expect(() => wczytaj(zmienione({ alt: "Zegarek" }))).toThrow(
			new Error(`Plik ${SCIEZKA}: zdjęcie "${NAZWA}" ma pole "alt", ${KONIEC_NIEZNANEGO}`),
		);
	});

	test("nieznane pole w exif: nazwa pola z przedrostkiem exif.", () => {
		expect(() => wczytaj(zmienione({ exif: exif({ nowePole: 1 }) }))).toThrow(
			new Error(`Plik ${SCIEZKA}: zdjęcie "${NAZWA}" ma pole "exif.nowePole", ${KONIEC_NIEZNANEGO}`),
		);
	});

	// Nazwy z prototypu obiektu (toString, __proto__) nie są znanymi polami: sprawdzanie przez Object.hasOwn, a nie `in`.
	test.each(["toString", "__proto__", "constructor"])("pole „%s” w pliku to pole nieznane", (pole) => {
		const tekst = `[{"nazwaPliku":"DSC_1.jpg","${pole}":{"a":1}}]`;
		expect(() => wczytajListe(tekst, SCIEZKA)).toThrow(`ma pole "${pole}", ${KONIEC_NIEZNANEGO}`);
	});

	test("zły typ: jeden przypadek z pełnym komunikatem („false” w wyroznione)", () => {
		expect(() => wczytaj(zmienione({ wyroznione: "false" }))).toThrow(
			new Error(`Plik ${SCIEZKA}: zdjęcie "${NAZWA}" ma w polu "wyroznione" wartość "false", a powinno być: true albo false. ${KONIEC_ZLEGO_TYPU}`),
		);
	});

	// „najlepsze” jako tekst nie jest po cichu zamieniane na true (tak jak „false” w wyroznione): błąd z opisem typu,
	// a baza i plik zostają bez zmian (wczytajListe() rzuca, zanim cokolwiek trafi do zapiszListeWBazie()).
	test("zły typ: „najlepsze”: „tak” — błąd z opisem „true albo false”, nic nie zmienione", () => {
		const { db } = obieg(JSON.stringify(LISTA_Z_GITA));
		const tekst = JSON.stringify([zmienione({ najlepsze: "tak" })]);

		expect(() => obieg(tekst, db)).toThrow(
			new Error(`Plik ${SCIEZKA}: zdjęcie "${NAZWA}" ma w polu "najlepsze" wartość "tak", a powinno być: true albo false. ${KONIEC_ZLEGO_TYPU}`),
		);
		expect(listaZBazy(db)).toEqual(LISTA_Z_GITA);
	});

	const LICZBA_CALKOWITA = "liczba całkowita większa od 0 albo null";
	test.each([
		["paraSuwaka jako „0”", { paraSuwaka: "0" }, "paraSuwaka", '"0"', "true albo false"],
		["najlepsze jako liczba", { najlepsze: 1 }, "najlepsze", "1", "true albo false"],
		["wyroznione jako liczba", { wyroznione: 1 }, "wyroznione", "1", "true albo false"],
		["szerokosc jako tekst", { szerokosc: "3000" }, "szerokosc", '"3000"', LICZBA_CALKOWITA],
		["szerokosc równa 0", { szerokosc: 0 }, "szerokosc", "0", LICZBA_CALKOWITA],
		["szerokosc ujemna", { szerokosc: -5 }, "szerokosc", "-5", LICZBA_CALKOWITA],
		["szerokosc ułamkowa", { szerokosc: 12.5 }, "szerokosc", "12.5", LICZBA_CALKOWITA],
		["wysokosc jako tekst", { wysokosc: "2000" }, "wysokosc", '"2000"', LICZBA_CALKOWITA],
		["kategorie z liczbą", { kategorie: ["Zegarki", 5] }, "kategorie", '["Zegarki",5]', "lista tekstów"],
		["kategorie jako tekst", { kategorie: "Zegarki" }, "kategorie", '"Zegarki"', "lista tekstów"],
		["opis jako liczba", { opis: 5 }, "opis", "5", "tekst albo null"],
		["klucz jako liczba", { klucz: 5 }, "klucz", "5", "tekst albo null"],
		["kluczPrzed jako lista", { kluczPrzed: ["a"] }, "kluczPrzed", '["a"]', "tekst albo null"],
		["exif jako lista", { exif: [] }, "exif", "[]", "obiekt z danymi z aparatu"],
		["exif jako null", { exif: null }, "exif", "null", "obiekt z danymi z aparatu"],
		["exif.iso jako tekst", { exif: exif({ iso: "100" }) }, "exif.iso", '"100"', "liczba albo null"],
		["exif.przyslona jako lista", { exif: exif({ przyslona: [5.6] }) }, "exif.przyslona", "[5.6]", "liczba albo null"],
		["exif.make jako liczba", { exif: exif({ make: 5 }) }, "exif.make", "5", "tekst albo null"],
		["exif.dataWykonania jako liczba", { exif: exif({ dataWykonania: 1767225600000 }) }, "exif.dataWykonania", "1767225600000", "tekst albo null"],
	])("zły typ: %s — błąd z nazwą pola i oczekiwanym typem", (_, zmiany, pole, wartosc, typ) => {
		const blad = (() => {
			try {
				wczytaj(zmienione(zmiany));
			} catch (err) {
				return (err as Error).message;
			}
			return "nie rzuciło błędu";
		})();
		expect(blad).toContain(`zdjęcie "${NAZWA}" ma w polu "${pole}" wartość ${wartosc}, a powinno być: ${typ}. `);
		expect(blad.startsWith(`Plik ${SCIEZKA}: `)).toBe(true);
		expect(blad.endsWith(KONIEC_ZLEGO_TYPU)).toBe(true);
	});

	test("brak pól jest dozwolony: zdjęcie bez exif, z opis: null i tylko z nazwaPliku przechodzi", () => {
		const bezExif = { ...LISTA_Z_GITA[0], opis: null } as Record<string, unknown>;
		delete bezExif.exif;
		expect(wczytaj(bezExif)).toEqual([bezExif]);
		expect(wczytajListe(JSON.stringify([{ nazwaPliku: "DSC_1.jpg" }]), SCIEZKA)).toEqual([{ nazwaPliku: "DSC_1.jpg" }]);
		expect(wczytajListe("[]", SCIEZKA)).toEqual([]);
	});

	test("exif z częścią pól i null w pozostałych przechodzi", () => {
		expect(() => wczytaj(zmienione({ exif: { iso: null, make: "NIKON" } }))).not.toThrow();
	});

	const KOMUNIKAT_FORMATU = `Plik ${SCIEZKA} ma nieoczekiwany format (oczekiwana lista zdjęć, każde z niepustym polem nazwaPliku). Nic nie zmieniono.`;
	test.each([
		["brak nazwaPliku", [{ opis: "bez nazwy" }]],
		["pusta nazwaPliku", [{ nazwaPliku: "" }]],
		["nazwaPliku jako liczba", [{ nazwaPliku: 5 }]],
		["wpis, który nie jest obiektem", ["DSC_1.jpg"]],
		["pusty wpis (null)", [null]],
		["obiekt zamiast listy", { nazwaPliku: "DSC_1.jpg" }],
		["tekst zamiast listy", "DSC_1.jpg"],
	])("nieoczekiwany format: %s", (_, dane) => {
		expect(() => wczytajListe(JSON.stringify(dane), SCIEZKA)).toThrow(new Error(KOMUNIKAT_FORMATU));
	});

	// Kolejność: najpierw format całej listy, potem pola zdjęć po kolei (w kolejności z pliku), a pola exif po polach zdjęcia.
	test("zły wpis dalej na liście wygrywa ze złym polem we wcześniejszym zdjęciu (najpierw format listy)", () => {
		const lista = [{ nazwaPliku: "A.jpg", wyroznione: "false" }, { opis: "bez nazwy" }];
		expect(() => wczytajListe(JSON.stringify(lista), SCIEZKA)).toThrow(new Error(KOMUNIKAT_FORMATU));
	});

	test("pierwszy błąd przerywa: bierze pierwsze zdjęcie i pierwsze pole w kolejności z pliku", () => {
		const lista = [
			{ nazwaPliku: "A.jpg", wyroznione: "false", alt: 1 },
			{ nazwaPliku: "B.jpg", alt: 1 },
		];
		expect(() => wczytajListe(JSON.stringify(lista), SCIEZKA)).toThrow(`zdjęcie "A.jpg" ma w polu "wyroznione"`);
		expect(() => wczytajListe(JSON.stringify([{ nazwaPliku: "A.jpg", alt: 1, wyroznione: "false" }]), SCIEZKA)).toThrow(`zdjęcie "A.jpg" ma pole "alt"`);
		expect(() => wczytajListe(JSON.stringify(lista.slice().reverse()), SCIEZKA)).toThrow(`zdjęcie "B.jpg" ma pole "alt"`);
	});

	test("pola exif sprawdzane po polach zdjęcia: zły typ na górze wygrywa z błędem w exif, choć exif jest w pliku wcześniej", () => {
		const tekst = '[{"nazwaPliku":"A.jpg","exif":{"iso":"100"},"wyroznione":"false"}]';
		expect(() => wczytajListe(tekst, SCIEZKA)).toThrow(`zdjęcie "A.jpg" ma w polu "wyroznione"`);
	});

	// Strażnik: nowe pole w galeria.json (listaZBazy) bez wpisu w POLA_GALERII / POLA_EXIF_GALERII to błąd tego testu,
	// a nie dopiero „nieznane pole” u Wiktora przy następnym uruchomieniu skryptu.
	test("strażnik: POLA_GALERII i POLA_EXIF_GALERII to dokładnie pola, które oddaje listaZBazy() po obiegu przez bazę", () => {
		const { db } = obieg(JSON.stringify(LISTA_Z_GITA));
		const zdjecie = listaZBazy(db)[0];
		expect(Object.keys(POLA_GALERII).sort()).toEqual(Object.keys(zdjecie).sort());
		expect(Object.keys(POLA_EXIF_GALERII).sort()).toEqual(Object.keys(zdjecie.exif).sort());
	});

	// Oba pliki mają przejść przez wczytajListe() bez zmian (src/data/galeria.json tylko do odczytu).
	test.each(["../dane/galeria.json", "../../src/data/galeria.json"])("%s przechodzi przez wczytajListe()", (sciezka) => {
		const tekst = readFileSync(new URL(sciezka, import.meta.url), "utf8");
		const dane = JSON.parse(tekst);
		expect(dane.length, "strażnik: plik ma zdjęcia").toBeGreaterThan(0);
		expect(wczytajListe(tekst, sciezka)).toEqual(dane);
	});
});
