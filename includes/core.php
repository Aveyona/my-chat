<?php
/**
 * My Chat: režim jadra a značka webu (1.0.31, docs/ARCHITEKTURA.md).
 *
 * Režim (myc_ui):
 *   'hedlajner' (predvolené) – celý chat s rozhraním Hedlajner (bublina, aplikácia, PWA, uvítacia stránka, pozvánky,
 *                              LIVE, Vtip dňa, predvolené miestnosti Hedlajner a Snooker…),
 *   'none'                   – len jadro pre nadstavby (napr. My Meet): miestnosti, správy, šifrovanie, synchronizácia,
 *                              hovory, REST my-chat/v1 a API v includes/api.php; nič z rozhrania Hedlajner sa nenačíta
 *                              a predvolené miestnosti sa nezakladajú.
 * Nastavenie: konštanta MYC_UI vo wp-config.php, alebo voľba myc_ui (nadstavba ju zapíše pri aktivácii), alebo filter myc_ui.
 * Doplnky sa načítavajú abecedne (my-chat pred my-meet), preto nadstavba používa voľbu, nie filter.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Režim chatu: 'hedlajner' alebo 'none' (len jadro). */
function myc_ui() {
	if ( defined( 'MYC_UI' ) ) {
		$ui = (string) MYC_UI;
	} else {
		$o  = get_option( 'myc_ui' );
		$ui = $o ? (string) $o : 'hedlajner';
	}
	return (string) apply_filters( 'myc_ui', $ui );
}

/** Celé rozhranie Hedlajner (nie len jadro). */
function myc_ui_full() {
	return 'hedlajner' === myc_ui();
}

/**
 * Značka webu pre texty a obrázky chatu. Kľúče: name (Hedlajner), app (Hedlajner Chat), logo (URL), web (hedlajner.sk).
 * Iný web ju zmení filtrom myc_brand.
 */
function myc_brand( $key = '' ) {
	$b = (array) apply_filters( 'myc_brand', array(
		'name' => 'Hedlajner',
		'app'  => 'Hedlajner Chat',
		'logo' => MYC_URL . 'assets/logo-hedlajner.png',
		'mark' => MYC_URL . 'assets/logo-h.png', // malá ikonka (bublina)
		'web'  => 'hedlajner.sk',
	) );
	return '' === $key ? $b : (string) ( $b[ $key ] ?? '' );
}
