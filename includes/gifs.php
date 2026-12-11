<?php
/**
 * GIF-y a nálepky cez KLIPY (0.81.0). Tenor API Google vypol 30. 6. 2026, Robo vybral KLIPY.
 * Kľúč (voľba myc_klipy_key) vloží správca v administrácii My Chat → Nastavenia; prehliadač ho nevidí –
 * hľadanie ide cez REST my-chat/v1/gifs (len prihlásení), odpovede sa držia 10 minút v cache.
 * V správe je len adresa obrázka z KLIPY; chat ju ukáže ako obrázok (assets/chat.js, fillPlain).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_klipy_key() {
	return trim( (string) get_option( 'myc_klipy_key', '' ) );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/gifs', array( 'methods' => 'GET', 'callback' => 'myc_rest_gifs', 'permission_callback' => 'is_user_logged_in' ) );
} );

/** Z položky KLIPY vyberie adresu v danej veľkosti (formát gif, inak webp). */
function myc_klipy_file( $it, $sizes ) {
	$f = $it['file'] ?? ( $it['files'] ?? array() );
	foreach ( $sizes as $sz ) {
		foreach ( array( 'gif', 'webp' ) as $fmt ) {
			$x = $f[ $sz ][ $fmt ] ?? null;
			if ( is_array( $x ) && ! empty( $x['url'] ) ) {
				return array( 'url' => (string) $x['url'], 'w' => (int) ( $x['width'] ?? 0 ), 'h' => (int) ( $x['height'] ?? 0 ) );
			}
			if ( is_string( $x ) && '' !== $x ) {
				return array( 'url' => $x, 'w' => 0, 'h' => 0 );
			}
		}
	}
	return null;
}

function myc_rest_gifs( WP_REST_Request $req ) {
	$key = myc_klipy_key();
	if ( '' === $key ) {
		return myc_err( 'myc_gifs_off', 'GIF-y zatiaľ nie sú zapnuté (chýba kľúč KLIPY v nastaveniach chatu).', 503 );
	}
	$type = 'stickers' === $req->get_param( 'type' ) ? 'stickers' : 'gifs';
	$q    = mb_substr( trim( sanitize_text_field( (string) $req->get_param( 'q' ) ) ), 0, 60 );
	$page = max( 1, min( 20, (int) $req->get_param( 'page' ) ) );
	$ck   = 'myc_kl_' . md5( $type . '|' . mb_strtolower( $q ) . '|' . $page );
	$out  = get_transient( $ck );
	if ( false === $out ) {
		// 0.88.1: najviac 30 nových dopytov na KLIPY za 10 minút od jedného človeka (kľúč má spoločný limit)
		$rk = 'myc_klrl_' . get_current_user_id();
		$rn = (int) get_transient( $rk );
		if ( $rn >= 30 && ! current_user_can( 'manage_options' ) ) {
			return myc_err( 'myc_gifs_rate', 'Hľadáš GIF-y príliš rýchlo, skús to o pár minút.', 429 );
		}
		set_transient( $rk, $rn + 1, 10 * MINUTE_IN_SECONDS );
		$args = array(
			'page'        => $page,
			'per_page'    => 24,
			'locale'      => 'sk_SK',
			'rating'      => 'pg-13',
			'customer_id' => substr( md5( wp_salt( 'auth' ) . get_current_user_id() ), 0, 16 ),
		);
		if ( '' !== $q ) {
			$args['q'] = $q;
		}
		$url = 'https://api.klipy.com/api/v1/' . rawurlencode( $key ) . '/' . $type . '/' . ( '' !== $q ? 'search' : 'trending' );
		$r   = wp_remote_get( add_query_arg( $args, $url ), array( 'timeout' => 8 ) );
		$d   = is_wp_error( $r ) ? null : json_decode( wp_remote_retrieve_body( $r ), true );
		if ( ! is_array( $d ) || empty( $d['result'] ) ) {
			return myc_err( 'myc_gifs', 'GIF-y sa teraz nepodarilo načítať, skús o chvíľu.', 502 );
		}
		$items = array();
		foreach ( (array) ( $d['data']['data'] ?? array() ) as $it ) {
			if ( ! is_array( $it ) || ( isset( $it['type'] ) && 'ad' === $it['type'] ) ) {
				continue; // reklamy v zozname nechceme
			}
			$send = myc_klipy_file( $it, array( 'md', 'hd', 'sm' ) );
			$prev = myc_klipy_file( $it, array( 'sm', 'xs', 'md' ) );
			if ( ! $send || ! $prev || ! preg_match( '#^https://([a-z0-9-]+\.)*klipy\.com/#i', $send['url'] ) || ! preg_match( '#^https://([a-z0-9-]+\.)*klipy\.com/#i', $prev['url'] ) ) {
				continue;
			}
			$items[] = array( 'id' => (string) ( $it['slug'] ?? ( $it['id'] ?? '' ) ), 'title' => mb_substr( (string) ( $it['title'] ?? '' ), 0, 80 ), 'url' => $send['url'], 'prev' => $prev['url'], 'w' => $prev['w'], 'h' => $prev['h'] );
		}
		$out = array( 'items' => $items, 'more' => ! empty( $d['data']['has_next'] ) );
		set_transient( $ck, $out, 10 * MINUTE_IN_SECONDS );
	}
	return rest_ensure_response( $out );
}
