<?php
/**
 * My Chat: miestnosť LIVE (0.89.0, Robo 19. 11. 2026).
 * - Miestnosť slug „live“ vo Všeobecných nad Hlavnou, prístupná aj hosťom (guest_read).
 * - Správca webu ju spúšťa a vypína (option myc_onair). Keď je vypnutá, vidí ju len správca
 *   (s označením „vypnuté“); ostatní ju nevidia a nemôžu ju čítať ani do nej písať.
 * - Keď je zapnutá, v zozname svieti červený blikajúci názov LIVE.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_ONAIR_SLUG = 'live';

function myc_onair_on() {
	return (bool) get_option( 'myc_onair', 0 );
}

/** Je to miestnosť LIVE? */
function myc_onair_is( $r ) {
	return is_array( $r ) && 'room' === ( $r['kind'] ?? '' ) && MYC_ONAIR_SLUG === ( $r['slug'] ?? '' );
}

/** Skrytá pre tohto používateľa (vypnutá a nie je správca)? */
function myc_onair_hidden( $r, $uid ) {
	return myc_onair_is( $r ) && ! myc_onair_on() && ! ( $uid && user_can( $uid, 'manage_options' ) );
}

/* Založenie miestnosti (raz): nad Hlavnou, hostia môžu čítať aj písať ako v ostatných Všeobecných. */
add_action( 'init', function () {
	if ( get_option( 'myc_onair_v1' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_onair_v1', 1, false );
	if ( $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $T WHERE slug = %s", MYC_ONAIR_SLUG ) ) ) { // phpcs:ignore
		return;
	}
	$hs = $wpdb->get_var( "SELECT sort FROM $T WHERE slug = 'hlavna' AND kind = 'room'" ); // phpcs:ignore
	$wpdb->insert( $T, array(
		'slug'       => MYC_ONAIR_SLUG,
		'name'       => 'LIVE',
		'grp'        => 'general',
		'descr'      => 'Naživo práve teraz – spúšťa správca',
		'sort'       => null === $hs ? -1 : (int) $hs - 1,
		'active'     => 1,
		'kind'       => 'room',
		'keep'       => 0,
		'created'    => time(),
		'guest_read' => 1,
		'icon'       => '🔴',
	) );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 33 );

/* Spustiť / ukončiť (len správca). */
add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/onair', array(
		'methods'             => 'POST',
		'permission_callback' => function () {
			return current_user_can( 'manage_options' );
		},
		'callback'            => function ( WP_REST_Request $r ) {
			$on = (bool) $r->get_param( 'on' );
			update_option( 'myc_onair', $on ? 1 : 0, true );
			if ( $on ) {
				update_option( 'myc_onair_since', time(), false );
			} elseif ( function_exists( 'myc_voice_end' ) ) {
				global $wpdb;
				$lr = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'rooms' ) . " WHERE slug = %s AND kind = 'room'", MYC_ONAIR_SLUG ), ARRAY_A );
				myc_voice_end( $lr ); // ukončenie LIVE vyhodí všetkých aj z hlasu (0.92.0)
			}
			myc_bump();
			return array( 'ok' => true, 'on' => $on );
		},
	) );
} );

/* ------------------------------------------------------------------ OBS: chat z LIVE do vysielania (0.90.0) */

/** Tajný kľúč odkazu pre OBS (vytvorí sa pri prvom použití). */
function myc_obs_key( $new = false ) {
	$k = (string) get_option( 'myc_onair_key', '' );
	if ( $new || strlen( $k ) < 20 ) {
		$k = wp_generate_password( 24, false, false );
		update_option( 'myc_onair_key', $k, false );
	}
	return $k;
}

function myc_obs_url() {
	return ( function_exists( 'myc_app_url' ) ? myc_app_url() : home_url( '/' ) ) . 'obs/live?k=' . rawurlencode( myc_obs_key() );
}

function myc_obs_room_id() {
	global $wpdb;
	return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . " WHERE slug = %s AND kind = 'room'", MYC_ONAIR_SLUG ) );
}

/** Jedna správa pre obraz: meno, farba, avatar, text (bez ďalších údajov o človeku). */
function myc_obs_msg( $r ) {
	$guest = '' !== (string) $r['guest'] && ! (int) $r['user_id'];
	$txt   = (string) myc_decrypt( $r['body'] );
	if ( function_exists( 'myc_poll_out' ) ) {
		$p = myc_poll_out( (int) $r['id'], $txt, 0 );
		if ( $p ) {
			$txt = '📊 ' . ( $p['q'] ?? '' );
		}
	}
	if ( function_exists( 'myc_event_out' ) ) {
		$e = myc_event_out( (int) $r['id'], $txt, 0 );
		if ( $e ) {
			$txt = '📅 ' . ( $e['title'] ?? '' );
		}
	}
	$look = $guest ? array() : myc_user_look( (int) $r['user_id'] );
	return array(
		'id'   => (int) $r['id'],
		'name' => $guest ? (string) $r['nick'] : myc_name( (int) $r['user_id'] ),
		'c'    => (string) ( $look['c'] ?? '' ),
		'av'   => (string) ( $look['av'] ?? '' ),
		'g'    => $guest,
		'text' => mb_substr( $txt, 0, 500 ),
		't'    => (int) $r['created'],
	);
}

add_action( 'rest_api_init', function () {
	// odkaz pre OBS (správca): zobraziť / vymeniť kľúč
	register_rest_route( 'my-chat/v1', '/onair/obs', array(
		'methods'             => 'GET,POST',
		'permission_callback' => function () {
			return current_user_can( 'manage_options' );
		},
		'callback'            => function ( WP_REST_Request $r ) {
			if ( 'POST' === $r->get_method() && $r->get_param( 'new' ) ) {
				myc_obs_key( true );
			}
			return array( 'url' => myc_obs_url() );
		},
	) );
	// zvýrazniť správu na obraze (správca); id 0 = zrušiť
	register_rest_route( 'my-chat/v1', '/onair/hl', array(
		'methods'             => 'POST',
		'permission_callback' => function () {
			return current_user_can( 'manage_options' );
		},
		'callback'            => function ( WP_REST_Request $r ) {
			$id  = (int) $r->get_param( 'id' );
			$cur = (array) get_option( 'myc_onair_hl', array() );
			if ( ! $id || ( (int) ( $cur['id'] ?? 0 ) === $id && time() - (int) ( $cur['t'] ?? 0 ) < 60 ) ) {
				delete_option( 'myc_onair_hl' ); // druhý klik na tú istú správu = skryť
				return array( 'ok' => true, 'on' => false );
			}
			global $wpdb;
			$m = $wpdb->get_row( $wpdb->prepare( 'SELECT room_id FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $id ), ARRAY_A );
			if ( ! $m || (int) $m['room_id'] !== myc_obs_room_id() ) {
				return new WP_Error( 'myc_hl', 'Na obraz sa dajú dať len správy z miestnosti LIVE.', array( 'status' => 400 ) );
			}
			update_option( 'myc_onair_hl', array( 'id' => $id, 't' => time() ), false );
			return array( 'ok' => true, 'on' => true );
		},
	) );
	// dáta pre obraz v OBS (tajný kľúč v odkaze)
	register_rest_route( 'my-chat/v1', '/onair/feed', array(
		'methods'             => 'GET',
		'permission_callback' => '__return_true',
		'callback'            => function ( WP_REST_Request $r ) {
			if ( ! hash_equals( myc_obs_key(), (string) $r->get_param( 'k' ) ) ) {
				return new WP_Error( 'myc_obs_key', 'Neplatný odkaz pre OBS – skopíruj nový v chate (miestnosť LIVE).', array( 'status' => 403 ) );
			}
			$ck  = 'myc_obsfeed';
			$out = get_transient( $ck );
			if ( false === $out ) {
				global $wpdb;
				$rid  = myc_obs_room_id();
				$now  = time();
				$rows = $rid ? $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d AND thread = 0 AND e2e = 0 AND deleted = 0 AND (exp = 0 OR exp > %d) ORDER BY id DESC LIMIT 30', $rid, $now ), ARRAY_A ) : array();
				$out  = array(
					'on'   => myc_onair_on(),
					'msgs' => array_reverse( array_map( 'myc_obs_msg', (array) $rows ) ),
					'hl'   => null,
				);
				$hl = (array) get_option( 'myc_onair_hl', array() );
				if ( ! empty( $hl['id'] ) && $now - (int) $hl['t'] < 120 ) {
					$hm = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d AND deleted = 0', (int) $hl['id'] ), ARRAY_A );
					if ( $hm ) {
						$out['hl']    = myc_obs_msg( $hm );
						$out['hl_at'] = (int) $hl['t'];
					}
				}
				set_transient( $ck, $out, 1 ); // viac okien OBS naraz nezaťaží databázu
			}
			$res = rest_ensure_response( $out );
			$res->header( 'Cache-Control', 'no-store' );
			return $res;
		},
	) );
} );

/* Stránka pre OBS: chat.hedlajner.sk/obs/live?k=… (aj hedlajner.sk/my-chat/obs/live) – priehľadné pozadie.
 * Na init (nie wp_loaded): iný doplnok na subdoméne presmeruje neznáme cesty skôr, než by sa sem dostalo. */
add_action( 'init', function () {
	if ( is_admin() || wp_doing_ajax() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) ) {
		return;
	}
	$path = (string) wp_parse_url( isset( $_SERVER['REQUEST_URI'] ) ? (string) $_SERVER['REQUEST_URI'] : '/', PHP_URL_PATH );
	if ( ! preg_match( '#/obs/live/?$#', $path ) ) {
		return;
	}
	if ( ! ( function_exists( 'myc_app_on' ) && myc_app_on() ) && ! preg_match( '#^' . preg_quote( untrailingslashit( function_exists( 'myc_app_path' ) ? myc_app_path() : '/my-chat/' ), '#' ) . '/obs/live/?$#', $path ) ) {
		return;
	}
	nocache_headers();
	status_header( 200 );
	header( 'Content-Type: text/html; charset=utf-8' );
	header( 'X-Robots-Tag: noindex, nofollow' );
	$feed = rest_url( 'my-chat/v1/onair/feed' );
	if ( function_exists( 'myc_app_on' ) && myc_app_on() ) {
		$feed = '/wp-json/my-chat/v1/onair/feed'; // tá istá doména (bez CORS)
	}
	include MYC_DIR . 'includes/obs-page.php';
	exit;
}, 1 );
