#!/usr/bin/env node
/**
 * sprawdz-czyszczenie.mjs
 *
 * Pokazuje, co czyszczenie z sync-images zostawi w zdjęciach z images/, ZANIM trafią do R2
 * (np. przed `npm run sync-images -- --podmien`). Przy każdym pliku: segmenty przed i po
 * czyszczeniu, GPS przed i po, pola EXIF, które zostaną, pola EXIF poprawione albo pominięte
 * przy czyszczeniu, profil kolorów (opis i prawa) i czy piksele i obrót są bez zmian.
 *
 * Tylko czyta: nie łączy się z R2, nie używa .env i niczego nie zapisuje. Uruchamia go tylko
 * Wiktor (czyta zdjęcia z images/), z folderu projektu:
 *   node scripts/sprawdz-czyszczenie.mjs                — wszystkie JPG z images/ (bez ukrytych)
 *   node scripts/sprawdz-czyszczenie.mjs DSC_6910.jpg   — jeden plik: sama nazwa = zawsze plik z images/, ścieżka (z „/” albo „\”) = dokładnie ten plik
 *
 * Kod wyjścia 1 = są problemy (tych zdjęć nie podmieniaj) albo nie było czego sprawdzić.
 * Logika jest w scripts/sync-images-funkcje.mjs i tam ma testy; tu tylko pętla i wypisywanie.
 * Test w tests/jednostkowe/sync-images.test.ts czyta ten plik jako tekst i pilnuje, że niczego
 * nie wysyła ani nie zapisuje.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import exifr from 'exifr';
import { dekoderPikseli, podsumowanieSprawdzenia, sciezkaDoSprawdzenia, sprawdzPlik, wybierzZdjecia } from './sync-images-funkcje.mjs';

const IMAGES_DIR = 'images';

// Bez nazw plików: wszystkie JPG z images/ (te same, które widzi sync-images, razem z plikami "przed").
// Sama nazwa to zawsze plik z images/, a ścieżka (z "/" albo "\") — dokładnie ten plik (sciezkaDoSprawdzenia).
const argumenty = process.argv.slice(2);
const nazwy = argumenty.length > 0 ? argumenty : wybierzZdjecia(existsSync(IMAGES_DIR) ? readdirSync(IMAGES_DIR) : []).zdjecia;
const sciezki = nazwy.map((nazwa) => sciezkaDoSprawdzenia(nazwa, IMAGES_DIR));

const dekoduj = dekoderPikseli(sharp);
let problemy = 0;

// Brak pliku, folder albo plik bez dostępu to wiersz „Błąd: …” (sprawdzPlik), a nie awaria skryptu.
for (const sciezka of sciezki) {
  console.log(`\n=== ${sciezka}`);
  const { linie, problem } = await sprawdzPlik(sciezka, { czytaj: readFileSync, dekoduj, exifr });
  for (const linia of linie) console.log(linia);
  if (problem) problemy++;
}

const { tekst, kodWyjscia } = podsumowanieSprawdzenia(sciezki.length, problemy);
console.log(`\n${tekst}`);
process.exitCode = kodWyjscia;
