<?php
/**
 * My Chat: zákaz v chate priamo z chatu (0.97.0, Robo 22. 11. 2026).
 * - Smie správca webu a používatelia od úrovne MYC_BAN_LEVEL (My Users, predvolene 4).
 * - Stlmiť: číta, ale nepíše (ani reakcie, hovor). Zakázať: nevidí chat vôbec, odpojí ho aj z hovoru.
 * - Na čas (1 h, 24 h, 7 dní, 30 dní) alebo natrvalo, s dôvodom, ktorý uvidí; voliteľne zmaže jeho správy z poslednej hodiny.
 * - Správcov a redakciu zakázať nejde; moderátor (úroveň 4) nezakáže iného moderátora a nezruší zákaz od správcu.
 * Údaje: user meta myc_mute (do kedy), myc_ban (kedy) + myc_ban_until (0 = natrvalo), myc_ban_why, myc_ban_by;
 *        hostia: stĺpce banned/mute v tabuľke guests + voľba myc_gban {gid: {u, w, b}}; záznam myc_ban_log.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

if ( ! defined( 'MYC_BAN_LEVEL' ) ) {
	define( 'MYC_BAN_LEVEL', 4 );
}
const MYC_FOREVER = 4102444800; // „natrvalo“ pri stlmení (rok 2100)

function myc_lvl( $uid ) {
	return function_exists( 'my_users_level' ) ? (int) my_users_level( $uid ) : 0;
}

/** Môže zakazovať v chate? */
function myc_can_ban( $uid ) {
	return $uid && ( user_can( $uid, 'manage_options' ) || myc_lvl( $uid ) >= MYC_BAN_LEVEL );
}

/** Dôvod, prečo actor nemôže zakázať target ('' = môže). */
function myc_ban_denied( $actor, $target ) {
	if ( ! myc_can_ban( $actor ) ) {
		return 'Zakazovať v chate môžu používatelia od úrovne ' . MYC_BAN_LEVEL . '.';
	}
	if ( is_string( $target ) ) {
		return ''; // hosť
	}
	if ( ! $target || ! get_userdata( $target ) ) {
		return 'Používateľ neexistuje.';
	}
	if ( $target === $actor ) {
		return 'Sám sebe zákaz dať nemôžeš.';
	}
	if ( user_can( $target, 'manage_options' ) || ( function_exists( 'my_users_level_is_staff' ) && my_users_level_is_staff( $target ) ) || apply_filters( 'myc_is_bot', false, $target ) ) {
		return 'Správcovi webu, redakcii ani asistentovi zákaz dať nejde.';
	}
	if ( ! user_can( $actor, 'manage_options' ) && myc_lvl( $target ) >= MYC_BAN_LEVEL ) {
		return 'Inému moderátorovi (úroveň ' . MYC_BAN_LEVEL . ' a viac) môže zákaz dať len správca webu.';
	}
	return '';
}

/** Aktuálny zákaz používateľa: null alebo {type: mute|ban, until (0 = natrvalo), why, by}. Prepadnutý zruší. */
function myc_ban_user( $uid ) {
	$uid = (int) $uid;
	if ( ! $uid ) {
		return null;
	}
	$now = time();
	if ( get_user_meta( $uid, 'myc_ban', true ) ) {
		$u = (int) get_user_meta( $uid, 'myc_ban_until', true );
		if ( $u && $u <= $now ) {
			myc_ban_clear_user( $uid );
			return null;
		}
		return array( 'type' => 'ban', 'until' => $u, 'why' => (string) get_user_meta( $uid, 'myc_ban_why', true ), 'by' => (int) get_user_meta( $uid, 'myc_ban_by', true ) );
	}
	$m = (int) get_user_meta( $uid, 'myc_mute', true );
	if ( $m > $now ) {
		return array( 'type' => 'mute', 'until' => $m >= MYC_FOREVER ? 0 : $m, 'why' => (string) get_user_meta( $uid, 'myc_ban_why', true ), 'by' => (int) get_user_meta( $uid, 'myc_ban_by', true ) );
	}
	return null;
}

function myc_ban_clear_user( $uid ) {
	foreach ( array( 'myc_ban', 'myc_ban_until', 'myc_mute', 'myc_ban_why', 'myc_ban_by' ) as $k ) {
		delete_user_meta( $uid, $k );
	}
}

/** Zákaz hosťa (riadok z tabuľky guests). */
function myc_ban_guest( $g ) {
	if ( ! $g || empty( $g['gid'] ) ) {
		return null;
	}
	$now = time();
	$all = (array) get_option( 'myc_gban', array() );
	$o   = (array) ( $all[ $g['gid'] ] ?? array() );
	if ( (int) $g['banned'] ) {
		$u = (int) ( $o['u'] ?? 0 );
		if ( $u && $u <= $now ) {
			myc_ban_clear_guest( $g['gid'] );
			return null;
		}
		return array( 'type' => 'ban', 'until' => $u, 'why' => (string) ( $o['w'] ?? '' ), 'by' => (int) ( $o['b'] ?? 0 ) );
	}
	if ( (int) $g['mute'] > $now ) {
		return array( 'type' => 'mute', 'until' => (int) $g['mute'] >= MYC_FOREVER ? 0 : (int) $g['mute'], 'why' => (string) ( $o['w'] ?? '' ), 'by' => (int) ( $o['b'] ?? 0 ) );
	}
	return null;
}

function myc_ban_clear_guest( $gid ) {
	global $wpdb;
	$wpdb->update( myc_t( 'guests' ), array( 'banned' => 0, 'mute' => 0 ), array( 'gid' => $gid ) );
	$all = (array) get_option( 'myc_gban', array() );
	if ( isset( $all[ $gid ] ) ) {
		unset( $all[ $gid ] );
		update_option( 'myc_gban', $all, false );
	}
}

/** Zruší prepadnuté zákazy hostí (aby IP adresa nebola zablokovaná dlhšie). */
function myc_ban_sweep() {
	global $wpdb;
	$now = time();
	foreach ( (array) get_option( 'myc_gban', array() ) as $gid => $o ) {
		if ( ! empty( $o['u'] ) && (int) $o['u'] <= $now ) {
			$g = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE gid = %s', $gid ), ARRAY_A );
			if ( ! $g || (int) $g['banned'] ) {
				myc_ban_clear_guest( $gid );
			}
		}
	}
}

function myc_ban_when( $until ) {
	return $until ? 'do ' . wp_date( 'j. n. Y H:i', $until ) : 'natrvalo';
}

/** Text pre človeka so zákazom. */
function myc_ban_text( $b ) {
	if ( ! $b ) {
		return '';
	}
	$t = 'ban' === $b['type'] ? 'Máš zákaz v chate (' . myc_ban_when( $b['until'] ) . ').' : 'Písanie v chate máš stlmené (' . myc_ban_when( $b['until'] ) . ').';
	if ( '' !== $b['why'] ) {
		$t .= ' Dôvod: ' . $b['why'];
	}
	return $t;
}

function myc_ban_out( $b ) {
	return $b ? array( 'type' => $b['type'], 'until' => (int) $b['until'], 'why' => $b['why'], 'text' => myc_ban_text( $b ), 'by' => $b['by'] ? myc_name( $b['by'] ) : '' ) : null;
}

/** Zákaz toho, kto práve volá REST (prihlásený alebo hosť s kľúčom). */
function myc_ban_now( $req = null ) {
	$me = get_current_user_id();
	if ( $me ) {
		return myc_ban_user( $me );
	}
	$g = $req && function_exists( 'myc_guest_from_request' ) ? myc_guest_from_request( $req ) : null;
	return $g ? myc_ban_guest( $g ) : null;
}

/** Text pre písanie hosťa (stlmený / zakázaný). */
function myc_guest_blocked( $g ) {
	return myc_ban_text( myc_ban_guest( $g ) );
}

/** Odpojí človeka zo všetkých hovorov. */
function myc_ban_voice_out( $uid ) {
	if ( ! function_exists( 'myc_lk_on' ) || ! myc_lk_on() ) {
		return;
	}
	delete_transient( 'myc_voice_people' );
	foreach ( (array) myc_voice_people() as $rid => $vs ) {
		if ( 'wt' === $rid ) {
			continue;
		}
		foreach ( (array) $vs as $k => $list ) {
			foreach ( (array) $list as $p ) {
				if ( (int) $p['id'] === (int) $uid ) {
					myc_lk_api( 'RemoveParticipant', array( 'room' => myc_lk_room( (int) $rid, $k ), 'identity' => 'u' . (int) $uid ) );
				}
			}
		}
	}
	delete_transient( 'myc_voice_people' );
}

/** Zmaže správy človeka z poslednej hodiny (ostane „Správa bola vymazaná“). Vráti počet. */
function myc_ban_purge( $target ) {
	global $wpdb;
	$mt  = myc_t( 'messages' );
	$now = time();
	$ids = is_string( $target )
		? $wpdb->get_col( $wpdb->prepare( "SELECT id FROM $mt WHERE guest = %s AND user_id = 0 AND deleted = 0 AND created >= %d LIMIT 300", substr( $target, 1 ), $now - HOUR_IN_SECONDS ) ) // phpcs:ignore
		: $wpdb->get_col( $wpdb->prepare( "SELECT id FROM $mt WHERE user_id = %d AND deleted = 0 AND created >= %d LIMIT 300", $target, $now - HOUR_IN_SECONDS ) ); // phpcs:ignore
	foreach ( (array) $ids as $id ) {
		$wpdb->update( $mt, array( 'body' => myc_encrypt( '' ), 'e2e' => 0, 'deleted' => $now, 'edited' => $now ), array( 'id' => (int) $id ) );
		myc_mark_edit( (int) $id, $now );
		do_action( 'myc_msg_deleted', (int) $id );
	}
	return count( (array) $ids );
}

function myc_ban_log( $row ) {
	$log = (array) get_option( 'myc_ban_log', array() );
	array_unshift( $log, $row );
	update_option( 'myc_ban_log', array_slice( $log, 0, 100 ), false );
}

/** Meno cieľa (používateľ alebo 'g' + gid). */
function myc_ban_name( $target ) {
	global $wpdb;
	if ( is_string( $target ) ) {
		$n = $wpdb->get_var( $wpdb->prepare( 'SELECT nick FROM ' . myc_t( 'guests' ) . ' WHERE gid = %s', substr( $target, 1 ) ) );
		return ( $n ? $n : 'hosť' ) . ' (hosť)';
	}
	return myc_name( $target );
}

/** Rozpozná cieľ z parametra: číslo = používateľ, „g…“ = hosť. */
function myc_ban_target( $v ) {
	$v = (string) $v;
	if ( preg_match( '/^g([a-f0-9]{16})$/', $v, $m ) ) {
		return 'g' . $m[1];
	}
	return (int) $v;
}

/** Dá alebo zruší zákaz. $type: mute | ban | none. $secs 0 = natrvalo. */
function myc_ban_set( $actor, $target, $type, $secs, $why, $purge ) {
	global $wpdb;
	$d = myc_ban_denied( $actor, $target );
	if ( $d ) {
		return new WP_Error( 'myc_ban', $d, array( 'status' => 403 ) );
	}
	$guest = is_string( $target );
	$g     = null;
	if ( $guest ) {
		$g = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE gid = %s', substr( $target, 1 ) ), ARRAY_A );
		if ( ! $g ) {
			return new WP_Error( 'myc_ban', 'Tento hosť už neexistuje.', array( 'status' => 404 ) );
		}
	}
	$cur = $guest ? myc_ban_guest( $g ) : myc_ban_user( $target );
	if ( $cur && $cur['by'] && $cur['by'] !== $actor && user_can( $cur['by'], 'manage_options' ) && ! user_can( $actor, 'manage_options' ) ) {
		return new WP_Error( 'myc_ban', 'Tento zákaz dal správca webu – zmeniť ho môže len on.', array( 'status' => 403 ) );
	}
	$now   = time();
	$secs  = max( 0, (int) $secs );
	$why   = mb_substr( trim( preg_replace( '/\s+/u', ' ', wp_strip_all_tags( (string) $why ) ) ), 0, 200 );
	$until = $secs ? $now + $secs : 0;
	$name  = myc_ban_name( $target );
	if ( 'none' === $type ) {
		$guest ? myc_ban_clear_guest( $g['gid'] ) : myc_ban_clear_user( $target );
		myc_ban_log( array( 't' => $now, 'by' => $actor, 'who' => $name, 'type' => 'none', 'until' => 0, 'why' => '' ) );
		myc_bump();
		return array( 'ok' => true, 'msg' => $name . ' už nemá zákaz v chate.', 'ban' => null );
	}
	if ( ! in_array( $type, array( 'mute', 'ban' ), true ) ) {
		return new WP_Error( 'myc_ban', 'Neznámy druh zákazu.', array( 'status' => 400 ) );
	}
	if ( $guest ) {
		$wpdb->update( myc_t( 'guests' ), 'ban' === $type ? array( 'banned' => 1, 'mute' => 0 ) : array( 'banned' => 0, 'mute' => $until ? $until : MYC_FOREVER ), array( 'gid' => $g['gid'] ) );
		$all              = (array) get_option( 'myc_gban', array() );
		$all[ $g['gid'] ] = array( 'u' => 'ban' === $type ? $until : 0, 'w' => $why, 'b' => $actor );
		update_option( 'myc_gban', $all, false );
	} else {
		myc_ban_clear_user( $target );
		if ( 'ban' === $type ) {
			update_user_meta( $target, 'myc_ban', $now );
			update_user_meta( $target, 'myc_ban_until', $until );
			myc_ban_voice_out( $target );
			$wpdb->delete( myc_t( 'presence' ), array( 'user_id' => $target ) ); // zmizne z online
		} else {
			update_user_meta( $target, 'myc_mute', $until ? $until : MYC_FOREVER );
		}
		update_user_meta( $target, 'myc_ban_why', $why );
		update_user_meta( $target, 'myc_ban_by', $actor );
	}
	$n = $purge ? myc_ban_purge( $target ) : 0;
	myc_ban_log( array( 't' => $now, 'by' => $actor, 'who' => $name, 'type' => $type, 'until' => $until, 'why' => $why, 'del' => $n ) );
	myc_bump();
	$b = $guest ? myc_ban_guest( $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE gid = %s', $g['gid'] ), ARRAY_A ) ) : myc_ban_user( $target );
	$msg = $name . ( 'ban' === $type ? ' má zákaz v chate ' : ' má stlmené písanie ' ) . myc_ban_when( $until ) . '.' . ( $n ? ' Zmazané správy: ' . $n . '.' : '' );
	return array( 'ok' => true, 'msg' => $msg, 'ban' => myc_ban_out( $b ) );
}

/** Zoznam aktívnych zákazov + posledné záznamy (pre moderátorov). */
function myc_ban_list() {
	global $wpdb;
	myc_ban_sweep();
	$now   = time();
	$users = get_users( array( 'meta_query' => array( 'relation' => 'OR', array( 'key' => 'myc_ban', 'compare' => 'EXISTS' ), array( 'key' => 'myc_mute', 'value' => $now, 'compare' => '>', 'type' => 'NUMERIC' ) ), 'number' => 300, 'fields' => 'ID' ) );
	$out   = array();
	foreach ( $users as $u ) {
		$b = myc_ban_user( (int) $u );
		if ( $b ) {
			$out[] = array_merge( myc_ban_out( $b ), array( 'id' => (int) $u, 'name' => myc_name( (int) $u ), 'av' => myc_avatar( (int) $u ), 'guest' => false ) );
		}
	}
	$gs = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE banned = 1 OR mute > %d ORDER BY created DESC LIMIT 200', $now ), ARRAY_A );
	foreach ( (array) $gs as $g ) {
		$b = myc_ban_guest( $g );
		if ( $b ) {
			$out[] = array_merge( myc_ban_out( $b ), array( 'id' => 'g' . $g['gid'], 'name' => $g['nick'] . ' (hosť)', 'av' => '', 'guest' => true ) );
		}
	}
	$log = array_map( function ( $l ) {
		$l['byName'] = myc_name( (int) $l['by'] );
		return $l;
	}, array_slice( (array) get_option( 'myc_ban_log', array() ), 0, 40 ) );
	return array( 'bans' => $out, 'log' => $log, 'level' => MYC_BAN_LEVEL );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/ban', array(
		array(
			'methods'             => 'GET',
			'permission_callback' => function () {
				return myc_can_ban( get_current_user_id() );
			},
			'callback'            => 'myc_ban_list',
		),
		array(
			'methods'             => 'POST',
			'permission_callback' => 'is_user_logged_in',
			'callback'            => function ( WP_REST_Request $r ) {
				return myc_ban_set( get_current_user_id(), myc_ban_target( $r->get_param( 'user' ) ), (string) $r->get_param( 'type' ), (int) $r->get_param( 'dur' ), (string) $r->get_param( 'why' ), (bool) $r->get_param( 'purge' ) );
			},
		),
	) );
	// stav zákazu jedného človeka (pre ponuku pri správe)
	register_rest_route( 'my-chat/v1', '/ban/(?P<who>g?[a-f0-9]+)', array(
		'methods'             => 'GET',
		'permission_callback' => function () {
			return myc_can_ban( get_current_user_id() );
		},
		'callback'            => function ( WP_REST_Request $r ) {
			global $wpdb;
			$t = myc_ban_target( $r['who'] );
			if ( is_string( $t ) ) {
				$g = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE gid = %s', substr( $t, 1 ) ), ARRAY_A );
				$b = myc_ban_guest( $g );
			} else {
				$b = myc_ban_user( $t );
			}
			return array( 'name' => myc_ban_name( $t ), 'denied' => myc_ban_denied( get_current_user_id(), $t ), 'ban' => myc_ban_out( $b ) );
		},
	) );
} );

/* Úplný zákaz: všetky ostatné volania chatu odmietne (poll vráti len informáciu o zákaze). */
add_filter( 'rest_request_before_callbacks', function ( $resp, $handler, $req ) {
	$route = (string) $req->get_route();
	if ( is_wp_error( $resp ) || 0 !== strpos( $route, '/my-chat/v1/' ) || in_array( $route, array( '/my-chat/v1/poll', '/my-chat/v1/onair/feed' ), true ) ) {
		return $resp;
	}
	$b = myc_ban_now( $req );
	if ( $b && 'ban' === $b['type'] ) {
		return new WP_Error( 'myc_xban', myc_ban_text( $b ), array( 'status' => 403 ) );
	}
	return $resp;
}, 10, 3 );

/* Profil: či ho môžem zakázať a aký má zákaz (len pre moderátorov). */
add_filter( 'rest_post_dispatch', function ( $res, $server, $req ) {
	if ( ! preg_match( '#^/my-chat/v1/user/(\d+)$#', (string) $req->get_route(), $m ) || ! ( $res instanceof WP_REST_Response ) || $res->is_error() ) {
		return $res;
	}
	$me = get_current_user_id();
	if ( ! myc_can_ban( $me ) ) {
		return $res;
	}
	$d = $res->get_data();
	if ( is_array( $d ) ) {
		$d['ban'] = array( 'denied' => myc_ban_denied( $me, (int) $m[1] ), 'cur' => myc_ban_out( myc_ban_user( (int) $m[1] ) ) );
		$res->set_data( $d );
	}
	return $res;
}, 10, 3 );
