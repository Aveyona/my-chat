<?php
/**
 * My Chat: hlasové kanály (hlas, video, zdieľanie obrazovky) cez LiveKit na serveri live.hedlajner.sk.
 * Hlas je v každej miestnosti, kanáli a súkromnom rozhovore: hlasové podmiestnosti (stĺpec voices, JSON [{k, n, max}]),
 * predvolene jedna „Hlas“. Bežné miestnosti nastavuje správca webu, kanály zakladateľ; rozhovor má vždy jednu.
 * Pripojiť sa môže každý prihlásený, kto smie miestnosť čítať; hostia nie.
 * WordPress podpíše krátko platnú vstupenku (JWT HS256, MYC_LK_KEY a MYC_LK_SECRET v wp-content/my-chat-live.php).
 * Limit ľudí v hovore je v nastaveniach (voice_max, predvolene 10). Nič sa nenahráva ani neukladá.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Je LiveKit nastavený (kľúče v my-chat-live.php)? */
function myc_lk_on() {
	if ( function_exists( 'myc_live_server' ) ) {
		myc_live_server(); // načíta wp-content/my-chat-live.php
	}
	return defined( 'MYC_LK_URL' ) && defined( 'MYC_LK_KEY' ) && defined( 'MYC_LK_SECRET' ) && MYC_LK_KEY && MYC_LK_SECRET;
}

function myc_lk_b64( $s ) {
	return rtrim( strtr( base64_encode( $s ), '+/', '-_' ), '=' );
}

/** JWT pre LiveKit (vstupenka alebo správcovský kľúč servera). */
function myc_lk_jwt( $claims ) {
	$h = myc_lk_b64( wp_json_encode( array( 'alg' => 'HS256', 'typ' => 'JWT' ) ) );
	$p = myc_lk_b64( wp_json_encode( array_merge( array( 'iss' => MYC_LK_KEY, 'nbf' => time() - 10, 'exp' => time() + 600 ), $claims ) ) );
	return $h . '.' . $p . '.' . myc_lk_b64( hash_hmac( 'sha256', $h . '.' . $p, MYC_LK_SECRET, true ) );
}

/**
 * 1.0.33: predpona názvov hovorov na serveri LiveKit – viac webov môže zdieľať jeden server (napr. Hedlajner a nadstavba
 * na inom webe), každý má svoju predponu: konštanta MYC_LK_PREFIX vo wp-content/my-chat-live.php, predvolene „myc“.
 */
function myc_lk_prefix() {
	if ( function_exists( 'myc_live_server' ) ) {
		myc_live_server();
	}
	$p = defined( 'MYC_LK_PREFIX' ) ? preg_replace( '/[^a-z0-9]/', '', strtolower( (string) MYC_LK_PREFIX ) ) : '';
	return '' !== $p ? $p : 'myc';
}

/** Názov hovoru na serveri LiveKit: miestnosť a hlasová podmiestnosť. */
function myc_lk_room( $room_id, $key = 'v1' ) {
	return myc_lk_prefix() . '-' . (int) $room_id . '-' . preg_replace( '/[^a-z0-9]/', '', (string) $key );
}

/** Hlasové podmiestnosti miestnosti: [ {k, n, max} ] (max 0 = podľa nastavení). */
function myc_room_voices( $room ) {
	$v = json_decode( (string) ( $room['voices'] ?? '' ), true );
	$out = array();
	foreach ( is_array( $v ) ? $v : array() as $x ) {
		$k = preg_replace( '/[^a-z0-9]/', '', (string) ( $x['k'] ?? '' ) );
		$n = trim( (string) ( $x['n'] ?? '' ) );
		if ( '' !== $k && '' !== $n ) {
			$out[] = array( 'k' => $k, 'n' => $n, 'max' => max( 0, min( 50, (int) ( $x['max'] ?? 0 ) ) ), 'q' => myc_voice_q( $x['q'] ?? '' ) );
		}
	}
	if ( ! $out || 'dm' === ( $room['kind'] ?? '' ) ) {
		$out = array( array( 'k' => 'v1', 'n' => 'dm' === ( $room['kind'] ?? '' ) ? 'Hovor' : 'Hlas', 'max' => 0, 'q' => '' ) );
	}
	return $out;
}

/** 1.0.14: kvalita jednej podmiestnosti – '' = podľa miestnosti, inak low | normal | high. */
function myc_voice_q( $q ) {
	$q = (string) $q;
	return in_array( $q, array( 'low', 'normal', 'high' ), true ) ? $q : '';
}

/** Môže meniť hlasové podmiestnosti: bežná miestnosť správca webu, kanál zakladateľ (a správca webu), rozhovor nikto. */
function myc_can_edit_voices( $room, $uid ) {
	if ( ! $uid || 'dm' === $room['kind'] ) {
		return false;
	}
	if ( user_can( $uid, 'manage_options' ) ) {
		return true;
	}
	return 'channel' === $room['kind'] && 'owner' === myc_role( $room, $uid );
}

/** Kvalita hovoru v miestnosti alebo kanáli: low (šetrí dáta), normal, high (originál). */
function myc_room_callq( $room_id ) {
	$m = (array) get_option( 'myc_callq', array() );
	$q = (string) ( $m[ (int) $room_id ] ?? 'normal' );
	return in_array( $q, array( 'low', 'normal', 'high' ), true ) ? $q : 'normal';
}

/** Uloženie hlasových podmiestností (Pridať, Premenovať, Zmazať, limit). */
function myc_rest_voices_save( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || ! (int) $room['active'] || ! myc_can_edit_voices( $room, $uid ) ) {
		return new WP_Error( 'myc_role', 'Hlasové podmiestnosti tu meniť nemôžeš.', array( 'status' => 403 ) );
	}
	$in   = (array) $req->get_param( 'voices' );
	$old  = wp_list_pluck( myc_room_voices( $room ), 'k' );
	$out  = array();
	$seen = array();
	foreach ( array_slice( $in, 0, 8 ) as $x ) {
		$n = mb_substr( trim( sanitize_text_field( (string) ( $x['n'] ?? '' ) ) ), 0, 30 );
		if ( '' === $n ) {
			continue;
		}
		$k = preg_replace( '/[^a-z0-9]/', '', (string) ( $x['k'] ?? '' ) );
		if ( '' === $k || isset( $seen[ $k ] ) || ( ! in_array( $k, $old, true ) && strlen( $k ) > 12 ) ) {
			$k = 'v' . strtolower( wp_generate_password( 6, false ) );
			$k = preg_replace( '/[^a-z0-9]/', '', $k );
		}
		$seen[ $k ] = 1;
		$out[]      = array( 'k' => $k, 'n' => $n, 'max' => max( 0, min( 50, (int) ( $x['max'] ?? 0 ) ) ), 'q' => myc_voice_q( $x['q'] ?? '' ) );
	}
	if ( ! $out ) {
		return new WP_Error( 'myc_empty', 'Miestnosť musí mať aspoň jednu hlasovú podmiestnosť.', array( 'status' => 400 ) );
	}
	$wpdb->update( myc_t( 'rooms' ), array( 'voices' => wp_json_encode( $out ) ), array( 'id' => (int) $room['id'] ) );
	$q = (string) $req->get_param( 'q' );
	if ( in_array( $q, array( 'low', 'normal', 'high' ), true ) ) {
		$m = (array) get_option( 'myc_callq', array() );
		if ( 'normal' === $q ) {
			unset( $m[ (int) $room['id'] ] );
		} else {
			$m[ (int) $room['id'] ] = $q;
		}
		update_option( 'myc_callq', $m, false );
	}
	myc_bump();
	return rest_ensure_response( array( 'voices' => $out, 'callq' => myc_room_callq( (int) $room['id'] ) ) );
}

/** Volanie API servera LiveKit (RoomService). */
function myc_lk_api( $method, $body ) {
	$url = str_replace( array( 'wss://', 'ws://' ), array( 'https://', 'http://' ), MYC_LK_URL ) . '/twirp/livekit.RoomService/' . $method;
	$tok = myc_lk_jwt( array( 'video' => array( 'roomList' => true, 'roomAdmin' => true, 'room' => $body['room'] ?? '' ) ) );
	$r   = wp_remote_post( $url, array(
		'timeout' => 4,
		'headers' => array( 'Authorization' => 'Bearer ' . $tok, 'Content-Type' => 'application/json' ),
		'body'    => wp_json_encode( (object) $body ),
	) );
	if ( is_wp_error( $r ) || 200 !== (int) wp_remote_retrieve_response_code( $r ) ) {
		return null;
	}
	return json_decode( wp_remote_retrieve_body( $r ), true );
}

/** Kto je práve v hovore: room_id => key => [ {id, name} ]. Pamätá sa 8 sekúnd. */
function myc_voice_people() {
	$c = get_transient( 'myc_voice_people' );
	if ( is_array( $c ) ) {
		return $c;
	}
	$out = array();
	if ( myc_lk_on() ) {
		$rooms = myc_lk_api( 'ListRooms', array() );
		foreach ( (array) ( $rooms['rooms'] ?? array() ) as $r ) {
			$px = preg_quote( myc_lk_prefix(), '/' );
			$wt = preg_match( '/^' . $px . '-wt-(\d+)$/', (string) ( $r['name'] ?? '' ), $wm );
			if ( ( ! $wt && ! preg_match( '/^' . $px . '-(\d+)-([a-z0-9]+)$/', (string) ( $r['name'] ?? '' ), $m ) ) || empty( $r['num_participants'] ) ) {
				continue;
			}
			if ( $wt ) {
				$out['wt'][ (int) $wm[1] ] = (int) $r['num_participants']; // vysielačka: len počet na kanáli
				continue;
			}
			$ps   = myc_lk_api( 'ListParticipants', array( 'room' => $r['name'] ) );
			$list = array();
			foreach ( (array) ( $ps['participants'] ?? array() ) as $p ) {
				$list[] = array( 'id' => (int) preg_replace( '/\D/', '', (string) ( $p['identity'] ?? '' ) ), 'name' => (string) ( $p['name'] ?? '' ) );
			}
			if ( $list ) {
				$out[ (int) $m[1] ][ $m[2] ] = $list;
			}
		}
	}
	set_transient( 'myc_voice_people', $out, 8 );
	myc_call_tick( $out );
	return $out;
}

/**
 * Čas v hovoroch (0.66.0): pri každom zistení, kto je v hovore, pripočíta ľuďom v hovore čas od minulého zistenia
 * (najviac 60 s, aby sa nepočítali chvíle, keď nikto nebol pripojený). User meta myc_call = ['t' => spolu s, 'd' => [deň => s]].
 */
function myc_call_tick( $out ) {
	$now  = time();
	$last = (int) get_option( 'myc_call_tick', 0 );
	update_option( 'myc_call_tick', $now, false );
	$d = $last ? min( 60, $now - $last ) : 0;
	if ( $d <= 0 ) {
		return;
	}
	$ids = array();
	foreach ( $out as $rid => $vs ) {
		if ( 'wt' === $rid ) {
			continue;
		}
		foreach ( (array) $vs as $list ) {
			foreach ( (array) $list as $p ) {
				if ( (int) $p['id'] > 0 ) {
					$ids[ (int) $p['id'] ] = 1;
				}
			}
		}
	}
	$day = (int) floor( $now / DAY_IN_SECONDS );
	foreach ( array_keys( $ids ) as $u ) {
		$c = get_user_meta( $u, 'myc_call', true );
		$c = is_array( $c ) ? $c : array( 't' => 0, 'd' => array() );
		$c['t']         = (int) ( $c['t'] ?? 0 ) + $d;
		$c['d']         = (array) ( $c['d'] ?? array() );
		$c['d'][ $day ] = (int) ( $c['d'][ $day ] ?? 0 ) + $d;
		foreach ( array_keys( $c['d'] ) as $k ) {
			if ( (int) $k < $day - 40 ) {
				unset( $c['d'][ $k ] );
			}
		}
		update_user_meta( $u, 'myc_call', $c );
	}
}

/** Čas v hovoroch: [spolu s, za 30 dní s]. */
function myc_call_time( $uid ) {
	$c   = get_user_meta( $uid, 'myc_call', true );
	$c   = is_array( $c ) ? $c : array();
	$day = (int) floor( time() / DAY_IN_SECONDS );
	$m   = 0;
	foreach ( (array) ( $c['d'] ?? array() ) as $k => $v ) {
		if ( (int) $k > $day - 30 ) {
			$m += (int) $v;
		}
	}
	return array( (int) ( $c['t'] ?? 0 ), $m );
}

/** Vstupenka do hovoru. */
function myc_rest_voice_token( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req->get_param( 'room' ) );
	if ( ! $room || ! (int) $room['active'] || ! myc_can_read( $room, $uid ) || ( 'dm' === $room['kind'] && '' === myc_role( $room, $uid ) ) ) {
		return new WP_Error( 'myc_room', 'Miestnosť neexistuje alebo do nej nemáš prístup.', array( 'status' => 404 ) );
	}
	$key   = (string) $req->get_param( 'v' );
	$voice = null;
	foreach ( myc_room_voices( $room ) as $x ) {
		if ( $x['k'] === $key || ( '' === $key && ! $voice ) ) {
			$voice = $x;
		}
	}
	if ( ! $voice ) {
		return new WP_Error( 'myc_voice', 'Hlasová podmiestnosť už neexistuje.', array( 'status' => 404 ) );
	}
	if ( ! myc_lk_on() ) {
		return new WP_Error( 'myc_voice_off', 'Hlasové kanály teraz nefungujú (server nie je nastavený).', array( 'status' => 503 ) );
	}
	$b = myc_blocked( $uid );
	if ( $b ) {
		return new WP_Error( 'myc_blocked', $b, array( 'status' => 403 ) );
	}
	$max = $voice['max'] ? $voice['max'] : max( 2, (int) myc_settings()['voice_max'] );
	if ( 'dm' === $room['kind'] ) {
		$max = 2;
	}
	delete_transient( 'myc_voice_people' );
	$in  = myc_voice_people()[ (int) $room['id'] ][ $voice['k'] ] ?? array();
	$ids = wp_list_pluck( $in, 'id' );
	if ( count( $in ) >= $max && ! in_array( $uid, $ids, true ) ) {
		return new WP_Error( 'myc_full', 'Hovor ' . $voice['n'] . ' je plný (' . count( $in ) . '/' . $max . '). Skús inú podmiestnosť.', array( 'status' => 409 ) );
	}
	if ( 'dm' === $room['kind'] && ! $in && function_exists( 'myc_push_ring' ) ) {
		myc_push_ring( $room, $uid ); // druhému zazvoní telefón alebo počítač
	}
	$look = function_exists( 'myc_user_look' ) ? myc_user_look( $uid ) : array();
	$tok  = myc_lk_jwt( array(
		'sub'      => 'u' . $uid,
		'name'     => myc_name( $uid ),
		'exp'      => time() + 6 * HOUR_IN_SECONDS,
		'metadata' => wp_json_encode( array( 'av' => $look['av'] ?? '' ) ),
		'video'    => array( 'room' => myc_lk_room( $room['id'], $voice['k'] ), 'roomJoin' => true, 'canPublish' => true, 'canSubscribe' => true, 'canPublishData' => true, 'canUpdateOwnMetadata' => true ), // 1.0.61: 🚬 (atribút smoke)
	) );
	return rest_ensure_response( array( 'url' => MYC_LK_URL, 'token' => $tok, 'max' => $max, 'v' => $voice['k'], 'name' => $voice['n'] ) );
}

/** Vysielačka: 10 kanálov, na kanál najviac 10 ľudí; kanály 1–4 aj pre hostí bez prihlásenia, 5–10 pre prihlásených. */
const MYC_WT_CHANNELS = 10;
const MYC_WT_MAX      = 10;
const MYC_WT_GUEST    = 4;

function myc_rest_wt_token( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$ch  = (int) $req->get_param( 'ch' );
	if ( $ch < 1 || $ch > MYC_WT_CHANNELS ) {
		return new WP_Error( 'myc_wt', 'Taký kanál vysielačky neexistuje.', array( 'status' => 404 ) );
	}
	if ( ! $uid && $ch > MYC_WT_GUEST ) {
		return new WP_Error( 'myc_wt_login', 'Kanály 5 až 10 sú len pre prihlásených.', array( 'status' => 403 ) );
	}
	if ( ! myc_lk_on() ) {
		return new WP_Error( 'myc_voice_off', 'Vysielačka teraz nefunguje (server nie je nastavený).', array( 'status' => 503 ) );
	}
	if ( $uid ) {
		$b = myc_blocked( $uid );
		if ( $b ) {
			return new WP_Error( 'myc_blocked', $b, array( 'status' => 403 ) );
		}
		$id   = 'u' . $uid;
		$name = myc_name( $uid );
	} else {
		// hosť: obmedzenie podľa adresy, meno z prezývky hosťa chatu alebo Hosť a číslo
		$ip = 'myc_wt_' . md5( (string) ( $_SERVER['REMOTE_ADDR'] ?? '' ) . wp_salt( 'nonce' ) );
		$n  = (int) get_transient( $ip );
		if ( $n >= 60 ) {
			return new WP_Error( 'myc_rate', 'Príliš veľa pripojení, skús o chvíľu.', array( 'status' => 429 ) );
		}
		set_transient( $ip, $n + 1, HOUR_IN_SECONDS );
		$g    = myc_guest_from_request( $req );
		$gk   = preg_replace( '/[^a-z0-9]/', '', strtolower( (string) $req->get_param( 'gk' ) ) );
		$gk   = $gk ? substr( $gk, 0, 16 ) : strtolower( wp_generate_password( 8, false ) );
		$id   = 'g' . ( $g ? $g['gid'] : $gk );
		$nick = $g ? (string) $g['nick'] : mb_substr( sanitize_text_field( (string) $req->get_param( 'nick' ) ), 0, 24 );
		$name = ( '' !== trim( $nick ) ? $nick : 'Hosť ' . substr( (string) hexdec( substr( md5( $id ), 0, 6 ) ), -3 ) ) . ' (hosť)';
	}
	delete_transient( 'myc_voice_people' );
	$n = (int) ( myc_voice_people()['wt'][ $ch ] ?? 0 );
	if ( $n >= MYC_WT_MAX ) {
		return new WP_Error( 'myc_full', 'Kanál ' . $ch . ' je plný (' . MYC_WT_MAX . '/' . MYC_WT_MAX . '). Skús iný.', array( 'status' => 409 ) );
	}
	$tok = myc_lk_jwt( array(
		'sub'   => $id . '-' . wp_generate_password( 4, false ),
		'name'  => $name,
		'exp'   => time() + 3 * HOUR_IN_SECONDS,
		'video' => array( 'room' => myc_lk_prefix() . '-wt-' . $ch, 'roomJoin' => true, 'canPublish' => true, 'canSubscribe' => true, 'canPublishData' => false, 'canPublishSources' => array( 'microphone' ) ),
	) );
	return rest_ensure_response( array( 'url' => MYC_LK_URL, 'token' => $tok, 'max' => MYC_WT_MAX, 'name' => $name ) );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/wt/token', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_wt_token',
		'permission_callback' => '__return_true', // kanály 1–4 aj hostia (kontrola vo funkcii)
	) );
	register_rest_route( 'my-chat/v1', '/voice/token', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_voice_token',
		'permission_callback' => 'is_user_logged_in',
	) );
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/voices', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_voices_save',
		'permission_callback' => 'is_user_logged_in', // správca webu alebo zakladateľ kanála (kontrola vo funkcii)
	) );
} );

/*
 * Šifrovaný hovor (0.67.0): v súkromnom rozhovore a v šifrovanej miestnosti alebo kanáli šifruje obraz a zvuk
 * prehliadač (LiveKit E2EE, spoločný kľúč hovoru). Kľúč vytvorí prvý v hovore a novým účastníkom ho pošle
 * zašifrovaný ich verejným kľúčom (rovnako ako šifrované správy) cez dátový kanál hovoru; server ho neprečíta.
 */

/** Ľudia (ID) v hovore room/v (čerstvo z LiveKitu). */
function myc_call_ids( $rid, $v ) {
	delete_transient( 'myc_voice_people' );
	return array_map( 'intval', wp_list_pluck( myc_voice_people()[ (int) $rid ][ (string) $v ] ?? array(), 'id' ) );
}

/** Verejné kľúče účastníkov hovoru (len pre toho, kto je v tom istom hovore). */
function myc_rest_call_keys( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$rid = (int) $req->get_param( 'room' );
	$v   = (string) $req->get_param( 'v' );
	$in  = myc_call_ids( $rid, $v );
	if ( ! in_array( $uid, $in, true ) ) {
		return new WP_Error( 'myc_call', 'Nie si v tomto hovore.', array( 'status' => 403 ) );
	}
	$want = array_slice( array_map( 'intval', explode( ',', (string) $req->get_param( 'users' ) ) ), 0, 30 );
	$out  = array();
	foreach ( array_intersect( $want, $in ) as $u ) {
		foreach ( myc_e2e_keys_of( $u ) as $x ) {
			$out[] = array( 'uid' => $u, 'kid' => $x['kid'], 'pub' => $x['pub'] );
		}
		$out = (array) apply_filters( 'myc_e2e_extra_keys', $out, $u );
	}
	return rest_ensure_response( array( 'keys' => array_values( $out ), 'missing' => array() ) );
}

/*
 * Zvonenie (0.67.0): v súkromnom rozhovore zazvoní pri začiatku hovoru, v kanáli tlačidlom 🔔 Zazvoniť.
 * Prihlásenému v chate ukáže okno prichádzajúceho hovoru (poll vráti ring), ostatným notifikácia do mobilu.
 */
function myc_ring_set( $u, $room, $from, $v ) {
	$k = 'myc_ringme_' . (int) $u;
	$r = get_transient( $k );
	$r = is_array( $r ) ? $r : array();
	$r[ (int) $room['id'] ] = array( 'room' => (int) $room['id'], 'rn' => 'dm' === $room['kind'] ? '' : $room['name'], 'from' => myc_name( $from ), 'fid' => (int) $from, 'v' => (string) $v, 't' => time() );
	set_transient( $k, $r, 90 );
}

/** Kto mi práve zvoní (posledných 45 s). */
function myc_ring_mine( $u ) {
	$r = get_transient( 'myc_ringme_' . (int) $u );
	return array_values( array_filter( is_array( $r ) ? $r : array(), function ( $x ) {
		return (int) $x['t'] >= time() - 45;
	} ) );
}

function myc_rest_ring( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req->get_param( 'room' ) );
	$v    = (string) $req->get_param( 'v' );
	if ( ! $room || 'room' === $room['kind'] && ! (int) $room['e2ee'] ) {
		return new WP_Error( 'myc_ring', 'Zvoniť sa dá v súkromnom rozhovore a v kanáli.', array( 'status' => 400 ) );
	}
	$in = myc_call_ids( $room['id'], $v );
	if ( ! in_array( $uid, $in, true ) ) {
		return new WP_Error( 'myc_ring', 'Zvoniť môžeš, keď si v hovore.', array( 'status' => 403 ) );
	}
	$k = 'myc_ringg_' . (int) $room['id'];
	if ( get_transient( $k ) ) {
		return new WP_Error( 'myc_ring', 'Zvonilo sa pred chvíľou, skús o minútu.', array( 'status' => 429 ) );
	}
	set_transient( $k, 1, 60 );
	$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d AND user_id <> %d AND muted = 0 ORDER BY joined DESC LIMIT 100', $room['id'], $uid ) ) );
	$n   = 0;
	foreach ( $ids as $u ) {
		if ( in_array( $u, $in, true ) || myc_ignored_by( $u, $uid ) || ! myc_can_read( $room, $u ) ) {
			continue;
		}
		myc_ring_set( $u, $room, $uid, $v );
		if ( function_exists( 'myc_push_queue' ) ) {
			myc_push_queue( $u, array( 'k' => 'call', 'title' => '📞 ' . myc_name( $uid ) . ' volá · ' . ( 'dm' === $room['kind'] ? 'súkromne' : $room['name'] ), 'body' => 'Klikni a pripoj sa do hovoru v chate Hedlajner.', 'url' => myc_push_url( $room['id'] ) . '&call=1', 'tag' => 'myc-call-' . (int) $room['id'], 'ring' => 1, 'always' => 1 ) );
		}
		++$n;
	}
	if ( $n && function_exists( 'myc_bump' ) ) {
		myc_bump(); // otvorené chaty si hneď stiahnu stav (okno prichádzajúceho hovoru)
	}
	return rest_ensure_response( array( 'ok' => true, 'n' => $n ) );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/voice/keys', array( 'methods' => 'GET', 'callback' => 'myc_rest_call_keys', 'permission_callback' => 'is_user_logged_in' ) );
	register_rest_route( 'my-chat/v1', '/voice/ring', array( 'methods' => 'POST', 'callback' => 'myc_rest_ring', 'permission_callback' => 'is_user_logged_in' ) );
} );

/* ------------------------------------------------------------------ vyhodenie z miestnosti a ukončenie hovoru (0.92.0) */

const MYC_KICK_MIN = 10; // na koľko minút vyhodený človek nevidí miestnosť

/** Je $uid vyhodený z miestnosti (na čas)? Správca webu nikdy. */
function myc_kicked( $room, $uid ) {
	if ( ! $uid || ! is_array( $room ) || user_can( $uid, 'manage_options' ) ) {
		return false;
	}
	return (int) get_transient( 'myc_kick_' . (int) $room['id'] . '_' . (int) $uid ) > time();
}

/** Môže vyhadzovať: správca webu; v kanáli aj jeho zakladateľ (ako pri hlasových podmiestnostiach). */
function myc_can_kick( $room, $uid ) {
	return $uid && ( user_can( $uid, 'manage_options' ) || ( function_exists( 'myc_can_edit_voices' ) && myc_can_edit_voices( $room, $uid ) && 'room' !== $room['kind'] ) );
}

/** Ukončí všetky hovory miestnosti (LiveKit odpojí všetkých). */
function myc_voice_end( $room ) {
	if ( ! $room || ! myc_lk_on() ) {
		return 0;
	}
	$n = 0;
	foreach ( myc_room_voices( $room ) as $v ) {
		$name = myc_lk_room( $room['id'], $v['k'] );
		$ps   = myc_lk_api( 'ListParticipants', array( 'room' => $name ) );
		$n   += count( (array) ( $ps['participants'] ?? array() ) );
		myc_lk_api( 'DeleteRoom', array( 'room' => $name ) );
	}
	delete_transient( 'myc_voice_people' );
	return $n;
}

/** Vyhodí jedného človeka z hovorov miestnosti a na MYC_KICK_MIN minút mu ju skryje. */
function myc_voice_kick( $room, $uid ) {
	set_transient( 'myc_kick_' . (int) $room['id'] . '_' . (int) $uid, time() + MYC_KICK_MIN * MINUTE_IN_SECONDS, MYC_KICK_MIN * MINUTE_IN_SECONDS );
	if ( myc_lk_on() ) {
		foreach ( myc_room_voices( $room ) as $v ) {
			myc_lk_api( 'RemoveParticipant', array( 'room' => myc_lk_room( $room['id'], $v['k'] ), 'identity' => 'u' . (int) $uid ) );
		}
	}
	delete_transient( 'myc_voice_people' );
	myc_bump();
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/kick', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $r ) {
			$me   = get_current_user_id();
			$room = myc_room( (int) $r['id'] );
			$u    = (int) $r->get_param( 'user' );
			if ( ! $room || ! myc_can_kick( $room, $me ) ) {
				return new WP_Error( 'myc_kick', 'Vyhadzovať môže len správca.', array( 'status' => 403 ) );
			}
			if ( ! $u || $u === $me || user_can( $u, 'manage_options' ) ) {
				return new WP_Error( 'myc_kick', 'Tohto človeka nemôžeš vyhodiť.', array( 'status' => 400 ) );
			}
			myc_voice_kick( $room, $u );
			return array( 'ok' => true, 'min' => MYC_KICK_MIN, 'name' => myc_name( $u ) );
		},
	) );
	// Zavrieť: ukončí hovory pre všetkých; miestnosť LIVE zároveň vypne
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/close', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $r ) {
			$me   = get_current_user_id();
			$room = myc_room( (int) $r['id'] );
			if ( ! $room || ! myc_can_kick( $room, $me ) ) {
				return new WP_Error( 'myc_kick', 'Zavrieť miestnosť môže len správca.', array( 'status' => 403 ) );
			}
			$live = function_exists( 'myc_onair_is' ) && myc_onair_is( $room );
			if ( $live ) {
				update_option( 'myc_onair', 0, true );
			}
			$n = myc_voice_end( $room );
			myc_bump();
			return array( 'ok' => true, 'n' => $n, 'live' => $live );
		},
	) );
} );
