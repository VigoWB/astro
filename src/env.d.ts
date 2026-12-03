/// <reference types="astro/client" />

interface ImportMetaEnv {
	/** ID formularza z Formspree (https://formspree.io/forms) — bez pełnego URL-a, sam identyfikator. */
	readonly PUBLIC_FORMSPREE_ID?: string;
	/** Publiczny adres bucketa R2 ze zdjęciami, bez ukośnika na końcu (np. https://pub-xxxx.r2.dev). Przy zmianie adresu (np. własna subdomena) kod się nie zmienia — nowa wartość idzie do `.env`, zmiennych Cloudflare Pages, sekretu GitHub Actions i sekretu Dependabota. */
	readonly PUBLIC_R2_URL: string;
	/** Site key (publiczny) z Cloudflare Turnstile — zabezpiecza formularz kontaktowy. */
	readonly PUBLIC_TURNSTILE_SITE_KEY?: string;
	/** Token Cloudflare Web Analytics (opcjonalny) — bez niego statystyki się nie zbierają. */
	readonly PUBLIC_CF_BEACON_TOKEN?: string;
}

interface ImportMeta {
	readonly env: ImportMetaEnv;
}