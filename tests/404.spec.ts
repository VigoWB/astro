import { test, expect } from './pomocnicze';

test.describe('Strona 404', () => {
	test('nieistniejący adres zwraca kod 404 i pokazuje komunikat', async ({ page }) => {
		const response = await page.goto('/ta-strona-na-pewno-nie-istnieje');

		expect(response?.status()).toBe(404);
		// Nagłówkiem jest opis („Nie znaleziono strony”) — po nawigacji nagłówkami czytnik ma powiedzieć coś więcej niż
		// samą liczbę. Duże „404” to zwykły akapit nad nim.
		await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nie znaleziono strony');
		await expect(page.getByRole('heading', { level: 1, name: 'Nie znaleziono strony' })).toBeVisible();
		await expect(page.getByText('404', { exact: true })).toBeVisible();
		await expect(page.getByRole('heading', { name: '404' })).toHaveCount(0);
	});

	test('link zwrotny prowadzi na stronę główną', async ({ page }) => {
		await page.goto('/ta-strona-na-pewno-nie-istnieje');

		await page.getByRole('link', { name: /Wróć na stronę główną/ }).click();
		await expect(page).toHaveURL('/');
	});
});