<?php
/**
 * Vyhľadávanie v správach (0.52.0). Správy sú na serveri uložené zašifrované, preto sa nedajú hľadať v databáze:
 * server ich po dávkach dešifruje a porovná (bez diakritiky a veľkosti písmen). Prehľadá najviac 6000 najnovších správ
 * v miestnostiach, kanáloch a rozhovoroch, ktoré hľadajúci smie čítať. Šifrované (end-to-end) správy server nevidí.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_SEARCH_SCAN = 6000;

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/search', array( 'methods' => 'GET', 'callback' => 'myc_rest_search', 'permission_callback' => '__return_true' ) );
	register_rest_route( 'my-chat/v1', '/search/ctx/(?P<id>\d+)', array( 'methods' => 'GET', 'callback' => 'myc_rest_search_ctx', 'permission_callback' => '__return_true' ) );
} );

function myc_search_norm( $s ) {
	return mb_strtolower( remove_accents( (string) $s ) );
}

/** Miestnosti, v ktorých smie hľadať (bez šifrovaných end-to-end). */
function myc_search_rooms( $me, $room_id ) {
	if ( $room_id ) {
		$r = myc_room( $room_id );
		return $r && myc_can_read( $r, $me ) && ! (int) $r['e2ee'] ? array( (int) $r['id'] => $r ) : array();
	}
	$out = array();
	foreach ( array_merge( myc_rooms(), myc_my_rooms( $me ) ) as $r ) {
		if ( ! (int) $r['e2ee'] && myc_can_read( $r, $me ) ) {
			$out[ (int) $r['id'] ] = $r;
		}
	}
	return $out;
}

function myc_rest_search( WP_REST_Request $req ) {
	global $wpdb;
	$me   = get_current_user_id();
	if ( ! $me ) {
		return new WP_Error( 'myc_login', 'Vyhľadávanie v správach je pre prihlásených.', array( 'status' => 401 ) );
	}
	$q    = trim( sanitize_text_field( (string) $req->get_param( 'q' ) ) );
	$from = myc_search_norm( trim( sanitize_text_field( (string) $req->get_param( 'from' ) ) ) );
	$days = (int) $req->get_param( 'days' );
	if ( mb_strlen( $q ) < 2 && '' === $from ) {
		return new WP_Error( 'myc_q', 'Napíš aspoň 2 znaky.', array( 'status' => 400 ) );
	}
	// najviac 20 hľadaní za minútu na človeka (hosť podľa adresy)
	$rk = 'myc_srch_' . ( $me ? $me : md5( (string) ( $_SERVER['REMOTE_ADDR'] ?? '' ) ) );
	$rn = (int) get_transient( $rk );
	if ( $rn >= 20 ) {
		return new WP_Error( 'myc_rate', 'Priveľa hľadaní naraz, skús o chvíľu.', array( 'status' => 429 ) );
	}
	set_transient( $rk, $rn + 1, MINUTE_IN_SECONDS );
	$rooms = myc_search_rooms( $me, (int) $req->get_param( 'room' ) );
	if ( ! $rooms ) {
		return rest_ensure_response( array( 'items' => array(), 'scanned' => 0, 'more' => false ) );
	}
	$words = array_values( array_filter( preg_split( '/\s+/u', myc_search_norm( $q ) ) ) );
	$blk   = $me ? myc_blocks( $me ) : array();
	$ids   = implode( ',', array_map( 'intval', array_keys( $rooms ) ) );
	$mt    = myc_t( 'messages' );
	$since = $days > 0 ? time() - $days * DAY_IN_SECONDS : 0;
	$items = array();
	$scan  = 0;
	$last  = PHP_INT_MAX;
	$done  = false;
	while ( ! $done && $scan < MYC_SEARCH_SCAN && count( $items ) < 40 ) {
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT id, room_id, user_id, guest, nick, body, created FROM $mt WHERE room_id IN ($ids) AND id < %d AND deleted = 0 AND e2e = 0 AND (exp = 0 OR exp > %d) AND created >= %d ORDER BY id DESC LIMIT 500", $last, time(), $since ), ARRAY_A ); // phpcs:ignore
		if ( ! $rows ) {
			break;
		}
		foreach ( $rows as $r ) {
			$scan++;
			$last = (int) $r['id'];
			$rm   = $rooms[ (int) $r['room_id'] ];
			if ( (int) $r['created'] < myc_cut( $rm ) || in_array( (int) $r['user_id'], $blk, true ) ) {
				continue;
			}
			$guest = ! (int) $r['user_id'] && '' !== $r['guest'];
			$name  = $guest ? (string) $r['nick'] : myc_name( (int) $r['user_id'] );
			if ( '' !== $from && false === strpos( myc_search_norm( $name ), $from ) ) {
				continue;
			}
			$text = (string) myc_decrypt( $r['body'] );
			$nt   = myc_search_norm( $text );
			$ok   = true;
			foreach ( $words as $w ) {
				if ( false === strpos( $nt, $w ) ) {
					$ok = false;
					break;
				}
			}
			if ( ! $ok ) {
				continue;
			}
			// úryvok okolo prvého nájdeného slova
			$pos = $words ? mb_strpos( $nt, $words[0] ) : 0;
			$st  = max( 0, (int) $pos - 60 );
			$sn  = ( $st ? '…' : '' ) . mb_substr( $text, $st, 200 ) . ( mb_strlen( $text ) > $st + 200 ? '…' : '' );
			$look    = $guest ? array( 'av' => '' ) : myc_user_look( (int) $r['user_id'] );
			$items[] = array(
				'id'   => (int) $r['id'],
				'room' => (int) $r['room_id'],
				'rn'   => 'dm' === $rm['kind'] ? 'Súkromne · ' . myc_name( myc_dm_other( $rm, $me ) ) : $rm['name'],
				'ri'   => 'dm' === $rm['kind'] ? '✉️' : ( $rm['icon'] ? $rm['icon'] : '#' ),
				'user' => array( 'id' => $guest ? 0 : (int) $r['user_id'], 'name' => $name, 'av' => $look['av'] ),
				't'    => (int) $r['created'],
				'text' => $sn,
			);
			if ( count( $items ) >= 40 || $scan >= MYC_SEARCH_SCAN ) {
				break;
			}
		}
		if ( count( $rows ) < 500 ) {
			$done = true;
		}
	}
	return rest_ensure_response( array( 'items' => $items, 'scanned' => $scan, 'more' => ! $done && ( count( $items ) >= 40 || $scan >= MYC_SEARCH_SCAN ), 'words' => $words ) );
}

/** Okolie nájdenej správy: 6 pred ňou a 6 po nej. */
function myc_rest_search_ctx( WP_REST_Request $req ) {
	global $wpdb;
	$me = get_current_user_id();
	$mt = myc_t( 'messages' );
	$m  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM $mt WHERE id = %d", (int) $req['id'] ), ARRAY_A ); // phpcs:ignore
	$rm = $m ? myc_room( (int) $m['room_id'] ) : null;
	if ( ! $m || ! $rm || ! myc_can_read( $rm, $me ) || (int) $m['e2e'] ) {
		return new WP_Error( 'myc_none', 'Správa neexistuje.', array( 'status' => 404 ) );
	}
	$cut  = max( myc_cut( $rm ), 0 );
	$base = "SELECT * FROM $mt WHERE room_id = %d AND deleted = 0 AND (exp = 0 OR exp > %d) AND created >= %d AND ";
	$bef  = array_reverse( (array) $wpdb->get_results( $wpdb->prepare( $base . 'id < %d ORDER BY id DESC LIMIT 6', $rm['id'], time(), $cut, $m['id'] ), ARRAY_A ) ); // phpcs:ignore
	$aft  = (array) $wpdb->get_results( $wpdb->prepare( $base . 'id > %d ORDER BY id ASC LIMIT 6', $rm['id'], time(), $cut, $m['id'] ), ARRAY_A ); // phpcs:ignore
	$out  = array();
	foreach ( array_merge( $bef, array( $m ), $aft ) as $r ) {
		if ( (int) $r['e2e'] ) {
			continue;
		}
		$o        = myc_msg_out( $r, $me );
		$o['hit'] = (int) $r['id'] === (int) $m['id'];
		$out[]    = $o;
	}
	return rest_ensure_response( array( 'room' => (int) $rm['id'], 'messages' => $out ) );
}
