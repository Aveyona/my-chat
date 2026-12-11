<?php
/**
 * Šifrovanie a zariadenia (0.62.0): zoznam mojich prehliadačov s kľúčom, odobratie, záloha kľúča heslom.
 * Záloha = samostatný kľúč (ako ďalšie „zariadenie“), ktorého súkromná časť je zašifrovaná heslom v prehliadači
 * (PBKDF2 + AES-GCM); server má len šifru a bez hesla ju neotvorí. Staršie správy doplní do zálohy prehliadač,
 * ktorý ich vie prečítať (pridá k správe obálku pre kľúč zálohy, pole x; text správy sa nemení).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_e2e_backup_of( $uid ) {
	$b = get_user_meta( (int) $uid, 'myc_e2e_backup', true );
	return is_array( $b ) && ! empty( $b['kid'] ) ? $b : null;
}

/** Kľúč zálohy sa pri šifrovaní pridá k príjemcom (aj keď nie je v zozname zariadení). */
add_filter( 'myc_e2e_extra_keys', function ( $out, $uid ) {
	$b = myc_e2e_backup_of( $uid );
	if ( $b ) {
		$out[] = array( 'uid' => (int) $uid, 'kid' => $b['kid'], 'pub' => $b['pub'] );
	}
	return $out;
}, 10, 2 );

add_action( 'rest_api_init', function () {
	$ns = 'my-chat/v1';
	$u  = 'is_user_logged_in';
	register_rest_route( $ns, '/e2e/devices', array( 'methods' => 'GET', 'callback' => function () {
		$me = get_current_user_id();
		$b  = myc_e2e_backup_of( $me );
		return rest_ensure_response( array(
			'devices' => array_map( function ( $k ) {
				return array( 'kid' => $k['kid'], 'label' => (string) ( $k['label'] ?? '' ), 't' => (int) ( $k['t'] ?? 0 ) );
			}, myc_e2e_keys_of( $me ) ),
			'backup'  => $b ? array( 'kid' => $b['kid'], 't' => (int) $b['t'] ) : null,
		) );
	}, 'permission_callback' => $u ) );
	register_rest_route( $ns, '/e2e/key/delete', array( 'methods' => 'POST', 'callback' => function ( WP_REST_Request $req ) {
		$me   = get_current_user_id();
		$kid  = (string) $req->get_param( 'kid' );
		$keys = array_values( array_filter( myc_e2e_keys_of( $me ), function ( $k ) use ( $kid ) {
			return $k['kid'] !== $kid;
		} ) );
		update_user_meta( $me, 'myc_e2e_keys', $keys );
		return rest_ensure_response( array( 'ok' => true ) );
	}, 'permission_callback' => $u ) );
	register_rest_route( $ns, '/e2e/backup', array(
		array( 'methods' => 'GET', 'callback' => 'myc_rest_e2e_backup_get', 'permission_callback' => $u ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_e2e_backup_set', 'permission_callback' => $u ),
		array( 'methods' => 'DELETE', 'callback' => function () {
			delete_user_meta( get_current_user_id(), 'myc_e2e_backup' );
			return rest_ensure_response( array( 'ok' => true ) );
		}, 'permission_callback' => $u ),
	) );
	register_rest_route( $ns, '/e2e/pending', array( 'methods' => 'GET', 'callback' => 'myc_rest_e2e_pending', 'permission_callback' => $u ) );
	register_rest_route( $ns, '/e2e/rewrap', array( 'methods' => 'POST', 'callback' => 'myc_rest_e2e_rewrap', 'permission_callback' => $u ) );
} );

/** Šifra zálohy pre obnovu na novom zariadení (najviac 10 pokusov za hodinu). */
function myc_rest_e2e_backup_get() {
	$me = get_current_user_id();
	$b  = myc_e2e_backup_of( $me );
	if ( ! $b ) {
		return new WP_Error( 'myc_none', 'Záloha kľúča zatiaľ nie je. Vytvor ju v prehliadači, ktorý šifrované správy číta.', array( 'status' => 404 ) );
	}
	$k = 'myc_bk_try_' . $me;
	$n = (int) get_transient( $k );
	if ( $n >= 10 ) {
		return new WP_Error( 'myc_rate', 'Priveľa pokusov, skús o hodinu.', array( 'status' => 429 ) );
	}
	set_transient( $k, $n + 1, HOUR_IN_SECONDS );
	return rest_ensure_response( $b );
}

function myc_rest_e2e_backup_set( WP_REST_Request $req ) {
	$me = get_current_user_id();
	$b  = '/^[A-Za-z0-9+\/=]+$/';
	$in = array();
	foreach ( array( 'pub', 'salt', 'iv', 'ct' ) as $f ) {
		$v = (string) $req->get_param( $f );
		if ( '' === $v || strlen( $v ) > 4000 || ! preg_match( $b, $v ) ) {
			return new WP_Error( 'myc_e2e', 'Neplatná záloha.', array( 'status' => 400 ) );
		}
		$in[ $f ] = $v;
	}
	$raw = base64_decode( $in['pub'], true );
	$kid = (string) $req->get_param( 'kid' );
	$it  = (int) $req->get_param( 'iter' );
	if ( ! preg_match( '/^[a-z0-9]{8,24}$/', $kid ) || false === $raw || 65 !== strlen( $raw ) || $it < 100000 || $it > 5000000 ) {
		return new WP_Error( 'myc_e2e', 'Neplatná záloha.', array( 'status' => 400 ) );
	}
	update_user_meta( $me, 'myc_e2e_backup', array_merge( $in, array( 'kid' => $kid, 'iter' => $it, 't' => time() ) ) );
	return rest_ensure_response( array( 'ok' => true ) );
}

/** Šifrované správy v mojich rozhovoroch, ktoré ešte nie sú v zálohe (po 100, od najstaršej). */
function myc_rest_e2e_pending( WP_REST_Request $req ) {
	global $wpdb;
	$me = get_current_user_id();
	$b  = myc_e2e_backup_of( $me );
	if ( ! $b ) {
		return new WP_Error( 'myc_none', 'Najprv vytvor zálohu.', array( 'status' => 404 ) );
	}
	$rooms = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT room_id FROM ' . myc_t( 'members' ) . ' WHERE user_id = %d', $me ) ) );
	if ( ! $rooms ) {
		return rest_ensure_response( array( 'items' => array(), 'next' => 0, 'total' => 0 ) );
	}
	$after = (int) $req->get_param( 'after' );
	$mt    = myc_t( 'messages' );
	$rows  = $wpdb->get_results( $wpdb->prepare( "SELECT id, body FROM $mt WHERE e2e = 1 AND deleted = 0 AND id > %d AND room_id IN (" . implode( ',', $rooms ) . ') ORDER BY id ASC LIMIT 100', $after ), ARRAY_A ); // phpcs:ignore
	$items = array();
	$next  = $after;
	foreach ( (array) $rows as $r ) {
		$next = (int) $r['id'];
		$t    = (string) myc_decrypt( $r['body'] );
		$d    = json_decode( $t, true );
		if ( is_array( $d ) && ! isset( $d['k'][ $b['kid'] ] ) && ! isset( $d['x'][ $b['kid'] ] ) ) {
			$items[] = array( 'id' => (int) $r['id'], 'p' => $t );
		}
	}
	return rest_ensure_response( array( 'items' => $items, 'next' => count( (array) $rows ) < 100 ? 0 : $next ) );
}

/** Pridá k správam obálku pre kľúč mojej zálohy: [{id, e, w}]. Text správy sa nemení. */
function myc_rest_e2e_rewrap( WP_REST_Request $req ) {
	global $wpdb;
	$me = get_current_user_id();
	$b  = myc_e2e_backup_of( $me );
	if ( ! $b ) {
		return new WP_Error( 'myc_none', 'Najprv vytvor zálohu.', array( 'status' => 404 ) );
	}
	$rx    = '/^[A-Za-z0-9+\/=_-]+$/';
	$mt    = myc_t( 'messages' );
	$mine  = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT room_id FROM ' . myc_t( 'members' ) . ' WHERE user_id = %d', $me ) ) );
	$done  = 0;
	foreach ( array_slice( (array) $req->get_param( 'items' ), 0, 100 ) as $it ) {
		$id = (int) ( $it['id'] ?? 0 );
		$e  = (string) ( $it['e'] ?? '' );
		$w  = (string) ( $it['w'] ?? '' );
		if ( ! $id || ! preg_match( $rx, $e ) || ! preg_match( $rx, $w ) || strlen( $e ) > 200 || strlen( $w ) > 200 ) {
			continue;
		}
		$m = $wpdb->get_row( $wpdb->prepare( "SELECT id, room_id, body FROM $mt WHERE id = %d AND e2e = 1 AND deleted = 0", $id ), ARRAY_A ); // phpcs:ignore
		if ( ! $m || ! in_array( (int) $m['room_id'], $mine, true ) ) {
			continue;
		}
		$d = json_decode( (string) myc_decrypt( $m['body'] ), true );
		if ( ! is_array( $d ) ) {
			continue;
		}
		$d['x']               = isset( $d['x'] ) && is_array( $d['x'] ) ? $d['x'] : array();
		$d['x'][ $b['kid'] ] = array( 'e' => $e, 'w' => $w );
		$wpdb->update( $mt, array( 'body' => myc_encrypt( wp_json_encode( $d ) ) ), array( 'id' => $id ) );
		$done++;
	}
	return rest_ensure_response( array( 'ok' => true, 'done' => $done ) );
}

/* ------------------------------------------------------------------ 1.0.20: zdieľanie kľúča správ neskorším členom
 * Šifrovaná miestnosť: kto príde neskôr (alebo pridá nový prehliadač), dostane kľúče starších správ od člena,
 * ktorý ich vie prečítať. Prehliadač čitateľa pridá k správe obálku (pole x) pre kľúč nového člena – server
 * kľúč správy nikdy nevidí, len zabalený pre konkrétny verejný kľúč člena miestnosti. Text správy sa nemení.
 */
add_action( 'rest_api_init', function () {
	$ns = 'my-chat/v1';
	register_rest_route( $ns, '/e2e/share', array(
		array( 'methods' => 'GET', 'callback' => 'myc_rest_e2e_share_get', 'permission_callback' => 'is_user_logged_in' ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_e2e_share_set', 'permission_callback' => 'is_user_logged_in' ),
	) );
	register_rest_route( $ns, '/e2e/msgs', array( 'methods' => 'GET', 'callback' => 'myc_rest_e2e_msgs', 'permission_callback' => 'is_user_logged_in' ) );
} );

/** Verejné kľúče všetkých členov šifrovanej miestnosti (prehliadače aj zálohy): [kid => pub]. */
function myc_e2e_room_keys( $room_id ) {
	global $wpdb;
	$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d ORDER BY joined DESC LIMIT %d', (int) $room_id, defined( 'MYC_E2E_MAX_MEM' ) ? MYC_E2E_MAX_MEM : 100 ) ) );
	$out = array();
	foreach ( $ids as $u ) {
		foreach ( myc_e2e_keys_of( $u ) as $x ) {
			if ( ! empty( $x['kid'] ) && ! empty( $x['pub'] ) ) {
				$out[ (string) $x['kid'] ] = (string) $x['pub'];
			}
		}
		$b = myc_e2e_backup_of( $u );
		if ( $b ) {
			$out[ (string) $b['kid'] ] = (string) $b['pub'];
		}
	}
	return $out;
}

function myc_e2e_share_room( $req ) {
	$me   = get_current_user_id();
	$room = myc_room( (int) $req->get_param( 'room' ) );
	if ( ! $room || ! (int) $room['e2ee'] || ! (int) $room['active'] || ! myc_member( (int) $room['id'], $me ) ) {
		return null;
	}
	return $room;
}

/** Správy miestnosti (posledných 300), ktoré viem otvoriť a niektorému členovi v nich chýba obálka. */
function myc_rest_e2e_share_get( WP_REST_Request $req ) {
	global $wpdb;
	$me   = get_current_user_id();
	$room = myc_e2e_share_room( $req );
	if ( ! $room ) {
		return rest_ensure_response( array( 'items' => array() ) );
	}
	$keys = myc_e2e_room_keys( (int) $room['id'] );
	$mine = array();
	foreach ( myc_e2e_keys_of( $me ) as $x ) {
		$mine[ (string) $x['kid'] ] = 1;
	}
	$bk = myc_e2e_backup_of( $me );
	if ( $bk ) {
		$mine[ (string) $bk['kid'] ] = 1;
	}
	$rows  = $wpdb->get_results( $wpdb->prepare( 'SELECT id, body FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d AND e2e = 1 AND deleted = 0 ORDER BY id DESC LIMIT 300', (int) $room['id'] ), ARRAY_A ); // phpcs:ignore
	$items = array();
	foreach ( (array) $rows as $r ) {
		$t = (string) myc_decrypt( $r['body'] );
		$d = json_decode( $t, true );
		if ( ! is_array( $d ) ) {
			continue;
		}
		$has = array_merge( (array) ( $d['k'] ?? array() ), (array) ( $d['x'] ?? array() ) );
		if ( ! array_intersect_key( $mine, $has ) ) {
			continue; // ja ju neprečítam, nemôžem ju ani poslať ďalej
		}
		$need = array_diff_key( $keys, $has );
		if ( ! $need ) {
			continue;
		}
		$n = array();
		foreach ( array_slice( $need, 0, 20, true ) as $kid => $pub ) {
			$n[] = array( 'kid' => (string) $kid, 'pub' => $pub );
		}
		$items[] = array( 'id' => (int) $r['id'], 'p' => $t, 'need' => $n );
		if ( count( $items ) >= 40 ) {
			break;
		}
	}
	return rest_ensure_response( array( 'items' => $items ) );
}

/** Pridá obálky pre kľúče členov: [{id, kid, e, w}]. */
function myc_rest_e2e_share_set( WP_REST_Request $req ) {
	global $wpdb;
	$room = myc_e2e_share_room( $req );
	if ( ! $room ) {
		return new WP_Error( 'myc_none', 'Do tejto miestnosti nepatríš.', array( 'status' => 403 ) );
	}
	$keys = myc_e2e_room_keys( (int) $room['id'] );
	$rx   = '/^[A-Za-z0-9+\/=_-]+$/';
	$mt   = myc_t( 'messages' );
	$by   = array();
	foreach ( array_slice( (array) $req->get_param( 'items' ), 0, 400 ) as $it ) {
		$id  = (int) ( $it['id'] ?? 0 );
		$kid = (string) ( $it['kid'] ?? '' );
		$e   = (string) ( $it['e'] ?? '' );
		$w   = (string) ( $it['w'] ?? '' );
		if ( $id && isset( $keys[ $kid ] ) && preg_match( $rx, $e ) && preg_match( $rx, $w ) && strlen( $e ) <= 200 && strlen( $w ) <= 200 ) {
			$by[ $id ][ $kid ] = array( 'e' => $e, 'w' => $w );
		}
	}
	$done = 0;
	foreach ( array_slice( $by, 0, 60, true ) as $id => $add ) {
		$m = $wpdb->get_row( $wpdb->prepare( "SELECT id, room_id, body FROM $mt WHERE id = %d AND e2e = 1 AND deleted = 0", $id ), ARRAY_A ); // phpcs:ignore
		if ( ! $m || (int) $m['room_id'] !== (int) $room['id'] ) {
			continue;
		}
		$d = json_decode( (string) myc_decrypt( $m['body'] ), true );
		if ( ! is_array( $d ) ) {
			continue;
		}
		$d['x'] = isset( $d['x'] ) && is_array( $d['x'] ) ? $d['x'] : array();
		$ch     = 0;
		foreach ( $add as $kid => $env ) {
			if ( ! isset( $d['k'][ $kid ] ) && ! isset( $d['x'][ $kid ] ) ) {
				$d['x'][ $kid ] = $env;
				$ch++;
			}
		}
		if ( $ch ) {
			$wpdb->update( $mt, array( 'body' => myc_encrypt( wp_json_encode( $d ) ) ), array( 'id' => (int) $id ) );
			$done += $ch;
		}
	}
	return rest_ensure_response( array( 'ok' => true, 'done' => $done ) );
}

/** Aktuálna šifra správ (prehliadač skúsi znova otvoriť tie, ktoré predtým neprečítal). */
function myc_rest_e2e_msgs( WP_REST_Request $req ) {
	global $wpdb;
	$me  = get_current_user_id();
	$ids = array_slice( array_filter( array_map( 'intval', explode( ',', (string) $req->get_param( 'ids' ) ) ) ), 0, 100 );
	$out = array();
	if ( $ids ) {
		$rows = $wpdb->get_results( 'SELECT id, room_id, body FROM ' . myc_t( 'messages' ) . ' WHERE e2e = 1 AND deleted = 0 AND id IN (' . implode( ',', $ids ) . ')', ARRAY_A ); // phpcs:ignore
		foreach ( (array) $rows as $r ) {
			$rm = myc_room( (int) $r['room_id'] );
			if ( $rm && myc_can_read( $rm, $me ) ) {
				$out[ (int) $r['id'] ] = (string) myc_decrypt( $r['body'] );
			}
		}
	}
	return rest_ensure_response( array( 'p' => (object) $out ) );
}
