<?php
/**
 * My Chat: šifrované uloženie správ (libsodium secretbox). Kľúč sa odvodí z kľúčov vo wp-config.php,
 * nie je v databáze: pri úniku databázy sú správy nečitateľné.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_key() {
	static $k = null;
	if ( null === $k ) {
		$base = ( defined( 'AUTH_KEY' ) ? AUTH_KEY : '' ) . ( defined( 'SECURE_AUTH_KEY' ) ? SECURE_AUTH_KEY : '' ) . ( defined( 'NONCE_SALT' ) ? NONCE_SALT : '' );
		$k    = hash( 'sha256', 'my-chat|' . $base, true );
	}
	return $k;
}

function myc_encrypt( $text ) {
	if ( ! function_exists( 'sodium_crypto_secretbox' ) ) {
		return 'p:' . base64_encode( $text );
	}
	$nonce = random_bytes( SODIUM_CRYPTO_SECRETBOX_NONCEBYTES );
	return 's:' . base64_encode( $nonce . sodium_crypto_secretbox( $text, $nonce, myc_key() ) );
}

function myc_decrypt( $body ) {
	$kind = substr( (string) $body, 0, 2 );
	$raw  = base64_decode( substr( (string) $body, 2 ), true );
	if ( false === $raw ) {
		return '';
	}
	if ( 'p:' === $kind ) {
		return $raw;
	}
	if ( 's:' !== $kind || ! function_exists( 'sodium_crypto_secretbox_open' ) || strlen( $raw ) <= SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ) {
		return '';
	}
	$out = sodium_crypto_secretbox_open( substr( $raw, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ), substr( $raw, 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ), myc_key() );
	return false === $out ? '' : $out;
}
