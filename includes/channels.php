<?php
/**
 * My Chat: vlastné kanály a súkromné rozhovory.
 * Kanál (kind channel): zakladá prihlásený od úrovne 4 (My Users), najviac 5 kanálov na človeka.
 *   Verejný (vidí a pridá sa každý prihlásený) alebo súkromný (len členovia, vstup cez pozvánku s kódom).
 *   Vlastnosti (ukazujú sa v info o kanáli): len na čítanie (píše zakladateľ a moderátori), tajná komunikácia
 *   (správy sa mažú po čase, ktorý vybral zakladateľ), šifrovaná komunikácia (pripravuje sa).
 *   Roly: zakladateľ (owner), moderátor (mod), člen (member).
 * Súkromný rozhovor (kind dm): dvaja ľudia, platí súkromie príjemcu (kto mi môže písať) a blokovanie.
 *   Tajnú komunikáciu (mazanie po čase) môže zapnúť ktorýkoľvek z dvojice.
 * Šifrovaná komunikácia (e2ee): kanál (zakladateľ) alebo rozhovor (ktokoľvek z dvojice). Prehliadač má vlastný kľúč (ECDH P-256,
 *   súkromná časť sa nedá vybrať z prehliadača), na server ide len verejná časť (user_meta myc_e2e_keys, najviac 10 zariadení).
 *   Správa sa šifruje v prehliadači pre všetky zariadenia členov (AES-GCM, kľúč správy zabalený cez ECDH a HKDF),
 *   server uloží len šifru; sama sa nemaže (len časovačom ⏳ alebo tajnou komunikáciou kanála). Nový člen staré šifrované správy neprečíta.
 * Hostia (neprihlásení) vidia len miestnosti s guest_read: Všeobecné (od 0.42.1; vysielačka kanály 1–4).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_CH_LEVEL = 4;   // od akej úrovne sa dá založiť kanál
const MYC_CH_MAX   = 5;   // najviac kanálov na zakladateľa

/** Možnosti mazania pri tajnej komunikácii (sekundy => popis). */
function myc_keep_options() {
	return array(
		3600              => '1 hodina',
		DAY_IN_SECONDS    => '24 hodín',
		7 * DAY_IN_SECONDS  => '7 dní',
		30 * DAY_IN_SECONDS => '30 dní',
	);
}

function myc_keep_label( $s ) {
	$o = myc_keep_options();
	return $o[ (int) $s ] ?? ( (int) $s >= DAY_IN_SECONDS ? round( $s / DAY_IN_SECONDS ) . ' dní' : round( $s / 3600 ) . ' h' );
}

function myc_member( $room_id, $uid ) {
	global $wpdb;
	if ( ! $uid ) {
		return null;
	}
	return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d AND user_id = %d', $room_id, $uid ), ARRAY_A );
}

function myc_role( $room, $uid ) {
	if ( ! $uid ) {
		return '';
	}
	if ( 'channel' === $room['kind'] && (int) $room['owner'] === (int) $uid ) {
		return 'owner';
	}
	$m = myc_member( (int) $room['id'], $uid );
	return $m ? $m['role'] : '';
}

/** Môže čítať: miestnosť (hosť len guest_read), verejný kanál (prihlásený), súkromný kanál a rozhovor (člen). Admin webu všetky kanály, nie rozhovory. */
function myc_can_read( $room, $uid ) {
	if ( ! $room || ! (int) $room['active'] ) {
		return false;
	}
	if ( function_exists( 'myc_onair_hidden' ) && myc_onair_hidden( $room, $uid ) ) {
		return false; // LIVE vypnutá (0.89.0)
	}
	if ( function_exists( 'myc_kicked' ) && myc_kicked( $room, $uid ) ) {
		return false; // vyhodený na pár minút (0.92.0)
	}
	if ( $uid && function_exists( 'myc_ban_user' ) && ( myc_ban_user( $uid )['type'] ?? '' ) === 'ban' ) {
		return false; // zákaz v chate (0.97.0)
	}
	if ( 'room' === $room['kind'] ) {
		if ( function_exists( 'myc_room_adult' ) && myc_room_adult( $room ) ) {
			return function_exists( 'myc_age_ok' ) && myc_age_ok( $uid ); // Vtip dňa: len prihlásení s potvrdeným vekom 18+ (0.99.0)
		}
		return $uid ? true : (bool) (int) $room['guest_read'];
	}
	if ( ! $uid ) {
		return false;
	}
	if ( 'channel' === $room['kind'] && ( ( 'public' === $room['vis'] && ! ( function_exists( 'myc_approve_on' ) && myc_approve_on( $room['id'] ) ) ) || user_can( $uid, 'manage_options' ) ) ) {
		return true;
	}
	return '' !== myc_role( $room, $uid );
}

/** Môže písať (bez obmedzení rýchlosti a stlmenia, tie rieši odoslanie). Vráti '' alebo dôvod. 1.0.32: filter myc_write_denied pre nadstavby. */
function myc_write_denied( $room, $uid ) {
	return (string) apply_filters( 'myc_write_denied', myc_write_denied_core( $room, $uid ), $room, (int) $uid );
}

function myc_write_denied_core( $room, $uid ) {
	if ( 'room' === $room['kind'] ) {
		if ( (int) $room['ro'] && ! ( $uid && user_can( $uid, 'manage_options' ) ) ) {
			return 'Sem píše len správca webu.';
		}
		return ( (int) $room['e2ee'] && ! $uid ) ? 'Do šifrovanej miestnosti píšu len prihlásení.' : '';
	}
	if ( ! $uid ) {
		return 'Na písanie sa prihlás.';
	}
	$role = myc_role( $room, $uid );
	if ( 'dm' === $room['kind'] ) {
		if ( '' === $role ) {
			return 'Toto nie je tvoj rozhovor.';
		}
		$other = myc_dm_other( $room, $uid );
		if ( $other && myc_is_blocked_by( $uid, $other ) ) {
			return 'Tento používateľ ti nemôže písať a ty jemu tiež nie (blokovanie).';
		}
		return '';
	}
	if ( '' === $role && 'private' === $room['vis'] ) {
		return 'Do súkromného kanála môžu písať len členovia.';
	}
	if ( (int) $room['ro'] && ! in_array( $role, array( 'owner', 'mod' ), true ) ) {
		return 'Do tohto kanála píše len zakladateľ a moderátori.';
	}
	return '';
}

function myc_dm_other( $room, $uid ) {
	global $wpdb;
	return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d AND user_id <> %d LIMIT 1', $room['id'], $uid ) );
}

/* ------------------------------------------------------------------ blokovanie */

function myc_blocks( $uid ) {
	$b = get_user_meta( (int) $uid, 'myc_blocks', true );
	return is_array( $b ) ? array_map( 'intval', $b ) : array();
}

/** Blokuje jeden druhého (ktorýkoľvek smer). */
function myc_is_blocked_by( $a, $b ) {
	return in_array( (int) $b, myc_blocks( $a ), true ) || in_array( (int) $a, myc_blocks( $b ), true );
}

/** Môže $from napísať súkromne $to? Vráti '' alebo dôvod. */
function myc_pm_denied( $from, $to ) {
	if ( ! $from ) {
		return 'Súkromné správy majú len prihlásení.';
	}
	if ( (int) $from === (int) $to ) {
		return 'Sebe písať nemôžeš.';
	}
	if ( ! get_userdata( $to ) ) {
		return 'Používateľ neexistuje.';
	}
	if ( myc_is_blocked_by( $from, $to ) ) {
		return 'Tomuto používateľovi nemôžeš písať (blokovanie).';
	}
	if ( 'none' === myc_prefs( $to )['pm'] && ! user_can( $from, 'manage_options' ) ) {
		return 'Tento používateľ neprijíma súkromné správy.';
	}
	return '';
}

/** Rozhovor dvoch ľudí: nájde alebo založí. */
function myc_dm_room( $a, $b ) {
	global $wpdb;
	$lo   = min( (int) $a, (int) $b );
	$hi   = max( (int) $a, (int) $b );
	$slug = 'dm-' . $lo . '-' . $hi;
	$r    = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'rooms' ) . ' WHERE slug = %s', $slug ), ARRAY_A );
	if ( $r ) {
		return $r;
	}
	$wpdb->insert( myc_t( 'rooms' ), array( 'slug' => $slug, 'name' => '', 'grp' => 'dm', 'kind' => 'dm', 'vis' => 'private', 'active' => 1, 'created' => time(), 'owner' => (int) $a ) );
	$id  = (int) $wpdb->insert_id;
	$max = (int) $wpdb->get_var( 'SELECT MAX(id) FROM ' . myc_t( 'messages' ) );
	foreach ( array( $lo, $hi ) as $u ) {
		$wpdb->insert( myc_t( 'members' ), array( 'room_id' => $id, 'user_id' => $u, 'role' => 'member', 'joined' => time() ) );
		myc_mark_read( $u, $id, $max );
	}
	return myc_room( $id );
}

function myc_mark_read( $uid, $room_id, $msg_id ) {
	$read = function_exists( 'myc_read_map' ) ? myc_read_map( $uid ) : array();
	if ( (int) ( $read[ $room_id ] ?? 0 ) < $msg_id ) {
		$read[ $room_id ] = (int) $msg_id;
		update_user_meta( $uid, 'myc_read', $read );
	}
}

/** Kanály a rozhovory, ktoré má používateľ v Moje chaty (člen). */
function myc_my_rooms( $uid ) {
	global $wpdb;
	if ( ! $uid ) {
		return array();
	}
	return (array) $wpdb->get_results( $wpdb->prepare( 'SELECT r.*, m.role AS my_role, m.muted AS my_muted FROM ' . myc_t( 'rooms' ) . ' r JOIN ' . myc_t( 'members' ) . " m ON m.room_id = r.id AND m.user_id = %d WHERE r.active = 1 AND r.kind IN ('channel','dm') ORDER BY r.kind, r.name", $uid ), ARRAY_A );
}

/** Odkiaľ sa začínajú platné správy v miestnosti (mazanie po čase). */
function myc_cut( $room ) {
	return (int) $room['keep'] > 0 ? time() - (int) $room['keep'] : 0;
}

/** Miestnosť, kanál alebo rozhovor pre prehliadač. */
function myc_room_out( $r, $uid, $unread = 0, $count = 0 ) {
	$o = array(
		'id'     => (int) $r['id'],
		'kind'   => $r['kind'],
		'slug'   => $r['slug'],
		'name'   => $r['name'],
		'grp'    => 'room' === $r['kind'] ? $r['grp'] : ( 'dm' === $r['kind'] ? 'dm' : 'channel' ),
		'descr'  => $r['descr'],
		'icon'   => $r['icon'],
		'vis'    => $r['vis'],
		'ro'     => (bool) (int) $r['ro'],
		'secret' => (bool) (int) $r['secret'],
		'keep'   => (int) $r['keep'],
		'e2ee'   => (bool) (int) $r['e2ee'],
		'voices' => function_exists( 'myc_room_voices' ) ? myc_room_voices( $r ) : array(),
		'vEdit'  => function_exists( 'myc_can_edit_voices' ) && $uid ? myc_can_edit_voices( $r, $uid ) : false,
		'callq'  => function_exists( 'myc_room_callq' ) ? myc_room_callq( (int) $r['id'] ) : 'normal', // kvalita hovoru
		'e2pv'   => (int) $r['e2ee'] && function_exists( 'myc_room_e2pv' ) && myc_room_e2pv( (int) $r['id'] ), // 1.0.15: náhľady v šifrovanej
		'unread' => (int) $unread,
		'count'  => (int) $count,
		'pins'   => $uid && function_exists( 'myc_pins' ) ? count( myc_pins( (int) $r['id'] ) ) : 0, // hosť pripnuté nevidí (0.69.17)
		'canPin' => function_exists( 'myc_can_pin' ) && myc_can_pin( $r, $uid ),
	);
	if ( function_exists( 'myc_onair_is' ) && myc_onair_is( $r ) ) {
		$o['onair'] = function_exists( 'myc_onair_on' ) && myc_onair_on(); // miestnosť LIVE: true = vysiela (0.89.0)
	}
	if ( function_exists( 'myc_room_adult' ) && myc_room_adult( $r ) ) {
		$o['age']   = true; // pred vstupom overenie veku 18+ (0.99.0)
		$o['ageOk'] = function_exists( 'myc_age_ok' ) && myc_age_ok( $uid );
	}
	$tx = function_exists( 'myc_txo_get' ) ? myc_txo_get( $r['id'] ) : 0;
	if ( $tx ) {
		$o['txo']   = $tx; // len text: 1 bez príloh, 2 aj bez odkazov (0.94.0)
		$o['txoMe'] = myc_txo_for( $r, $uid ); // platí pre mňa
	}
	$sl = function_exists( 'myc_slow_get' ) ? myc_slow_get( $r['id'] ) : 0;
	if ( $sl ) {
		$o['slow']   = $sl; // pomalý režim (s)
		$o['slowMe'] = myc_slow_for( $r, $uid ); // platí pre mňa
	}
	if ( 'room' === $r['kind'] && function_exists( 'myc_rules_get' ) ) {
		$ru = myc_rules_get( $r['id'] );
		if ( $ru['list'] ) { // pravidlá verejnej miestnosti (0.79.0)
			$o['rules']     = $ru['list'];
			$o['rulesOn']   = (bool) $ru['on'];
			$o['rulesNeed'] = myc_rules_need( $r, $uid );
		}
	}
	if ( 'channel' === $r['kind'] ) {
		$o['role'] = myc_role( $r, $uid );
		if ( function_exists( 'myc_rules_get' ) ) {
			$ru             = myc_rules_get( $r['id'] );
			$o['rules']     = $ru['list'];
			$o['rulesOn']   = (bool) $ru['on'];
			$o['rulesNeed'] = myc_rules_need( $r, $uid );
		}
		if ( function_exists( 'myc_approve_on' ) ) {
			$o['approve'] = myc_approve_on( $r['id'] );
			$o['pending'] = '' === $o['role'] && myc_jr_pending( $r['id'], $uid );
			if ( in_array( $o['role'], array( 'owner', 'mod' ), true ) || ( $uid && user_can( $uid, 'manage_options' ) ) ) {
				$o['jrCount'] = count( myc_jr_list( $r['id'] ) );
			}
		}
	} elseif ( 'room' === $r['kind'] && (int) $r['ro'] ) {
		$o['role'] = $uid && user_can( $uid, 'manage_options' ) ? 'mod' : '';
	}
	if ( 'dm' === $r['kind'] && $uid ) {
		$other         = myc_dm_other( $r, $uid );
		$look          = myc_user_look( $other );
		$o['other']    = array( 'id' => $other, 'name' => myc_name( $other ), 'av' => $look['av'], 'st' => $look['st'] );
		$o['name']     = myc_name( $other );
		$o['blocked']  = $other ? myc_is_blocked_by( $uid, $other ) : false;
		$o['req']      = myc_dm_request( $r, $uid, $other );
		$o['spam']     = function_exists( 'myc_spam_room' ) && myc_spam_room( $r, $uid );
		$o['spamWhy']  = $o['spam'] ? (string) get_user_meta( $uid, 'myc_spam_why_' . (int) $r['id'], true ) : '';
		$o['hid']      = ( $o['req'] || $o['spam'] ) && in_array( (int) $r['id'], myc_ulist( $uid, 'myc_req_hide' ), true ); // odmietnutá žiadosť
	}
	return $o;
}

/** Kód pozvánky (bez zameniteľných znakov). */
function myc_invite_code() {
	global $wpdb;
	$a = '23456789abcdefghijkmnpqrstuvwxyz';
	do {
		$c = '';
		for ( $i = 0; $i < 8; $i++ ) {
			$c .= $a[ random_int( 0, strlen( $a ) - 1 ) ];
		}
	} while ( $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . ' WHERE code = %s', $c ) ) );
	return $c;
}

function myc_invite_url( $code ) {
	return ( function_exists( 'myc_app_url' ) ? myc_app_url() : home_url( '/my-chat/' ) ) . 'k/' . $code;
}

function myc_can_create_channel( $uid ) {
	if ( ! $uid ) {
		return false;
	}
	if ( user_can( $uid, 'manage_options' ) ) {
		return true;
	}
	return function_exists( 'my_users_has_level' ) ? my_users_has_level( MYC_CH_LEVEL, $uid ) : false;
}

/* ------------------------------------------------------------------ REST */

add_action( 'rest_api_init', function () {
	$ns   = 'my-chat/v1';
	$user = function () {
		return is_user_logged_in();
	};
	register_rest_route( $ns, '/channels', array(
		array( 'methods' => 'GET', 'callback' => 'myc_rest_channels', 'permission_callback' => $user ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_channel_create', 'permission_callback' => $user ),
	) );
	register_rest_route( $ns, '/channels/(?P<id>\d+)', array(
		array( 'methods' => 'GET', 'callback' => 'myc_rest_channel_info', 'permission_callback' => $user ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_channel_update', 'permission_callback' => $user ),
		array( 'methods' => 'DELETE', 'callback' => 'myc_rest_channel_delete', 'permission_callback' => $user ),
	) );
	register_rest_route( $ns, '/channels/(?P<id>\d+)/(?P<act>join|leave|kick|role|mute|invite)', array( 'methods' => 'POST', 'callback' => 'myc_rest_channel_act', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/channels/(?P<id>\d+)/xopts', array( // 1.0.45: nastavenia miestnosti od doplnkov (napr. asistent My Hermes) – len správca
		array( 'methods' => 'GET', 'callback' => 'myc_rest_xopts', 'permission_callback' => function () { return current_user_can( 'manage_options' ); } ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_xopts', 'permission_callback' => function () { return current_user_can( 'manage_options' ); } ),
	) );
	register_rest_route( $ns, '/join', array( 'methods' => 'POST', 'callback' => 'myc_rest_join_code', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/dm', array( 'methods' => 'POST', 'callback' => 'myc_rest_dm', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/block', array( 'methods' => 'POST', 'callback' => 'myc_rest_block', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/dm/(?P<id>\d+)/req', array( 'methods' => 'POST', 'callback' => 'myc_rest_dm_req', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/blocks', array( 'methods' => 'GET', 'callback' => 'myc_rest_blocks', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/friend', array( 'methods' => 'POST', 'callback' => 'myc_rest_friend', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/users', array( 'methods' => 'GET', 'callback' => 'myc_rest_users', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/mention', array( 'methods' => 'GET', 'callback' => 'myc_rest_mention', 'permission_callback' => '__return_true' ) ); // 1.0.41: aj hosť (len asistent a správcovia)
	register_rest_route( $ns, '/e2e/key', array( 'methods' => 'POST', 'callback' => 'myc_rest_e2e_key', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/e2e/keys', array( 'methods' => 'GET', 'callback' => 'myc_rest_e2e_keys', 'permission_callback' => $user ) );
	register_rest_route( $ns, '/user/(?P<id>\d+)', array( 'methods' => 'GET', 'callback' => 'myc_rest_user', 'permission_callback' => '__return_true' ) );
} );

function myc_err( $code, $msg, $status = 400 ) {
	return new WP_Error( $code, $msg, array( 'status' => $status ) );
}

/** Verejné kanály (Objaviť kanály) a či môžem zakladať. */
function myc_rest_channels() {
	global $wpdb;
	$uid  = get_current_user_id();
	$rows = $wpdb->get_results( 'SELECT r.*, (SELECT COUNT(*) FROM ' . myc_t( 'members' ) . " m WHERE m.room_id = r.id) AS members FROM " . myc_t( 'rooms' ) . " r WHERE r.kind = 'channel' AND r.vis = 'public' AND r.active = 1 ORDER BY members DESC, r.id DESC LIMIT 100", ARRAY_A );
	$mine = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'rooms' ) . " WHERE kind = 'channel' AND owner = %d AND active = 1", $uid ) );
	return rest_ensure_response( array(
		'channels' => array_map( function ( $r ) use ( $uid ) {
			$o            = myc_room_out( $r, $uid );
			$o['members'] = (int) $r['members'];
			$o['owner']   = myc_name( (int) $r['owner'] );
			return $o;
		}, (array) $rows ),
		'canCreate' => myc_can_create_channel( $uid ) && ( $mine < MYC_CH_MAX || current_user_can( 'manage_options' ) ),
		'level'     => MYC_CH_LEVEL,
		'max'       => MYC_CH_MAX,
		'mine'      => $mine,
		'keeps'     => myc_keep_options(),
	) );
}

/** Spoločné pre založenie a úpravu kanála. */
function myc_channel_fields( $in, $old = null ) {
	$f = array();
	if ( isset( $in['name'] ) || ! $old ) {
		$name = trim( preg_replace( '/\s+/u', ' ', sanitize_text_field( (string) ( $in['name'] ?? '' ) ) ) );
		if ( mb_strlen( $name ) < 2 || mb_strlen( $name ) > 40 ) {
			return myc_err( 'myc_ch', 'Názov kanála musí mať 2 až 40 znakov.' );
		}
		if ( myc_filter( $name ) !== $name ) {
			return myc_err( 'myc_ch', 'Názov obsahuje zakázané slovo.' );
		}
		$f['name'] = $name;
	}
	if ( isset( $in['descr'] ) ) {
		$f['descr'] = mb_substr( myc_filter( trim( sanitize_text_field( (string) $in['descr'] ) ) ), 0, 190 );
	}
	if ( isset( $in['icon'] ) ) {
		$f['icon'] = mb_substr( trim( wp_strip_all_tags( (string) $in['icon'] ) ), 0, 4 );
	}
	if ( isset( $in['vis'] ) ) {
		$f['vis'] = 'private' === $in['vis'] ? 'private' : 'public';
	}
	if ( isset( $in['ro'] ) ) {
		$f['ro'] = $in['ro'] ? 1 : 0;
	}
	if ( isset( $in['e2ee'] ) ) {
		$f['e2ee'] = $in['e2ee'] ? 1 : 0;
	}
	if ( isset( $in['secret'] ) ) {
		$f['secret'] = $in['secret'] ? 1 : 0;
		$keep        = (int) ( $in['keep'] ?? DAY_IN_SECONDS );
		$f['keep']   = $f['secret'] ? ( isset( myc_keep_options()[ $keep ] ) ? $keep : DAY_IN_SECONDS ) : 0;
	}
	return $f;
}

function myc_rest_channel_create( WP_REST_Request $req ) {
	global $wpdb;
	$uid = get_current_user_id();
	if ( ! myc_can_create_channel( $uid ) ) {
		return myc_err( 'myc_level', 'Kanály môžu zakladať používatelia od úrovne ' . MYC_CH_LEVEL . '.', 403 );
	}
	$mine = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'rooms' ) . " WHERE kind = 'channel' AND owner = %d AND active = 1", $uid ) );
	if ( $mine >= MYC_CH_MAX && ! current_user_can( 'manage_options' ) ) {
		return myc_err( 'myc_max', 'Môžeš mať najviac ' . MYC_CH_MAX . ' kanálov.', 403 );
	}
	$f = myc_channel_fields( (array) $req->get_json_params() );
	if ( is_wp_error( $f ) ) {
		return $f;
	}
	$code = myc_invite_code();
	$wpdb->insert( myc_t( 'rooms' ), array_merge( array( 'icon' => '#', 'descr' => '', 'vis' => 'public', 'ro' => 0, 'secret' => 0, 'keep' => 0 ), $f, array( 'slug' => 'k-' . $code, 'grp' => 'channel', 'kind' => 'channel', 'owner' => $uid, 'code' => $code, 'active' => 1, 'created' => time(), 'sort' => 0 ) ) );
	$id = (int) $wpdb->insert_id;
	if ( ! $id ) {
		return myc_err( 'myc_db', 'Kanál sa nepodarilo založiť.', 500 );
	}
	$wpdb->insert( myc_t( 'members' ), array( 'room_id' => $id, 'user_id' => $uid, 'role' => 'owner', 'joined' => time() ) );
	$cin = (array) $req->get_json_params();
	if ( ! empty( $cin['approve'] ) ) {
		myc_approve_set( $id, true );
	}
	myc_bump();
	return rest_ensure_response( myc_room_out( myc_room( $id ), $uid ) );
}

/** Info o kanáli alebo rozhovore: vlastnosti, členovia, pozvánka (pre zakladateľa a moderátorov). */
function myc_rest_channel_info( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || 'room' === $room['kind'] || ! ( myc_can_read( $room, $uid ) || ( 'channel' === $room['kind'] && 'public' === $room['vis'] && (int) $room['active'] && $uid ) ) ) {
		return myc_err( 'myc_none', 'Kanál neexistuje alebo doň nemáš prístup.', 404 );
	}
	$o      = myc_room_out( $room, $uid );
	$role   = $o['role'] ?? myc_role( $room, $uid );
	$admin  = current_user_can( 'manage_options' );
	$mem    = $wpdb->get_results( $wpdb->prepare( 'SELECT user_id, role, joined FROM ' . myc_t( 'members' ) . " WHERE room_id = %d ORDER BY FIELD(role,'owner','mod','member'), joined LIMIT 500", $room['id'] ), ARRAY_A );
	$online = array_flip( array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d', time() - MYC_ONLINE ) ) ) );
	$o['members'] = array_map( function ( $m ) use ( $online ) {
		$u    = (int) $m['user_id'];
		$look = myc_user_look( $u );
		return array( 'id' => $u, 'name' => myc_name( $u ), 'role' => $m['role'], 'av' => $look['av'], 'st' => $look['st'], 'on' => isset( $online[ $u ] ) && 'invisible' !== myc_prefs( $u )['status'], 'to' => 'channel' === $room['kind'] ? myc_timeout_left( $room['id'], $u ) : 0 );
	}, (array) $mem );
	$o['count']     = count( $o['members'] );
	$o['created']   = wp_date( 'j. n. Y', (int) $room['created'] );
	$o['ownerName'] = 'channel' === $room['kind'] ? myc_name( (int) $room['owner'] ) : '';
	$o['myRole']    = $role;
	$o['canManage'] = 'owner' === $role || ( $admin && 'channel' === $room['kind'] );
	$o['canMod']    = $o['canManage'] || 'mod' === $role;
	$o['invite']    = 'channel' === $room['kind'] && ( $o['canMod'] || 'public' === $room['vis'] ) ? myc_invite_url( $room['code'] ) : '';
	$o['keeps']     = myc_keep_options();
	$o['keepLabel'] = (int) $room['keep'] ? myc_keep_label( (int) $room['keep'] ) : '';
	if ( 'channel' === $room['kind'] && $o['canMod'] ) {
		$o['automod'] = myc_am_get( $room['id'] );
		$o['modlog']  = myc_modlog_out( $room['id'] );
		$o['joinreq'] = myc_jr_out( $room['id'] );
	}
	return rest_ensure_response( $o );
}

function myc_rest_channel_update( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || 'room' === $room['kind'] ) {
		return myc_err( 'myc_none', 'Kanál neexistuje.', 404 );
	}
	$in = (array) $req->get_json_params();
	if ( 'dm' === $room['kind'] ) {
		// rozhovor: tajnú komunikáciu môže zapnúť ktorýkoľvek z dvojice
		if ( '' === myc_role( $room, $uid ) ) {
			return myc_err( 'myc_none', 'Toto nie je tvoj rozhovor.', 403 );
		}
		$f = myc_channel_fields( array_intersect_key( $in, array_flip( array( 'secret', 'keep', 'e2ee' ) ) ), $room );
	} else {
		if ( 'owner' !== myc_role( $room, $uid ) && ! current_user_can( 'manage_options' ) ) {
			return myc_err( 'myc_role', 'Kanál môže upravovať len zakladateľ.', 403 );
		}
		$f = myc_channel_fields( $in, $room );
		if ( ! empty( $in['newcode'] ) ) {
			$code      = myc_invite_code();
			$f['code'] = $code;
			$f['slug'] = 'k-' . $code;
		}
	}
	if ( is_wp_error( $f ) ) {
		return $f;
	}
	if ( 'channel' === $room['kind'] && isset( $in['approve'] ) ) {
		myc_approve_set( $room['id'], ! empty( $in['approve'] ) );
		if ( empty( $in['approve'] ) ) {
			myc_jr_save( $room['id'], array() ); // vypnuté schvaľovanie: čakajúci sa môžu pridať sami
		}
		myc_bump();
	}
	if ( $f ) {
		$wpdb->update( myc_t( 'rooms' ), $f, array( 'id' => (int) $room['id'] ) );
		myc_bump();
	}
	return myc_rest_channel_info( $req );
}

function myc_rest_channel_delete( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || 'channel' !== $room['kind'] ) {
		return myc_err( 'myc_none', 'Kanál neexistuje.', 404 );
	}
	if ( 'owner' !== myc_role( $room, $uid ) && ! current_user_can( 'manage_options' ) ) {
		return myc_err( 'myc_role', 'Kanál môže zrušiť len zakladateľ.', 403 );
	}
	myc_channel_remove( (int) $room['id'] );
	return rest_ensure_response( array( 'ok' => true ) );
}

/** Zrušenie kanála so všetkými správami a členmi (nedá sa vrátiť). */
function myc_channel_remove( $id ) {
	global $wpdb;
	$wpdb->delete( myc_t( 'messages' ), array( 'room_id' => $id ) );
	$wpdb->delete( myc_t( 'members' ), array( 'room_id' => $id ) );
	$wpdb->delete( myc_t( 'rooms' ), array( 'id' => $id ) );
	if ( function_exists( 'myc_approve_set' ) ) {
		myc_approve_set( $id, false );
		myc_jr_save( $id, array() );
	}
	myc_bump();
}

function myc_rest_channel_act( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	$act  = (string) $req['act'];
	$in   = (array) $req->get_json_params();
	if ( ! $room || 'room' === $room['kind'] ) {
		return myc_err( 'myc_none', 'Kanál neexistuje.', 404 );
	}
	$M    = myc_t( 'members' );
	$role = myc_role( $room, $uid );
	switch ( $act ) {
		case 'join':
			if ( 'channel' !== $room['kind'] ) {
				return myc_err( 'myc_none', 'Do rozhovoru sa pridať nedá.' );
			}
			$code = (string) ( $in['code'] ?? '' );
			if ( 'public' !== $room['vis'] && ! hash_equals( (string) $room['code'], $code ) && ! current_user_can( 'manage_options' ) ) {
				return myc_err( 'myc_code', 'Do súkromného kanála sa dá vstúpiť len cez pozvánku.', 403 );
			}
			if ( '' === $role && myc_approve_on( $room['id'] ) && ! current_user_can( 'manage_options' ) ) {
				$e = myc_jr_add( $room, $uid );
				if ( $e ) {
					return myc_err( 'myc_jr', $e, 429 );
				}
				return rest_ensure_response( array( 'pending' => true, 'id' => (int) $room['id'], 'name' => $room['name'] ) );
			}
			if ( '' === $role ) {
				$wpdb->insert( $M, array( 'room_id' => $room['id'], 'user_id' => $uid, 'role' => 'member', 'joined' => time() ) );
				myc_mark_read( $uid, (int) $room['id'], (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(id) FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d', $room['id'] ) ) );
			}
			break;
		case 'leave':
			if ( 'owner' === $role && 'channel' === $room['kind'] ) {
				return myc_err( 'myc_owner', 'Zakladateľ nemôže kanál opustiť, môže ho zrušiť.' );
			}
			$wpdb->delete( $M, array( 'room_id' => $room['id'], 'user_id' => $uid ) );
			if ( 'dm' === $room['kind'] && ! (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $M WHERE room_id = %d", $room['id'] ) ) ) {
				myc_channel_remove( (int) $room['id'] ); // obaja odišli: rozhovor aj so správami zmizne
			}
			break;
		case 'mute':
			$wpdb->update( $M, array( 'muted' => empty( $in['on'] ) ? 0 : 1 ), array( 'room_id' => $room['id'], 'user_id' => $uid ) );
			break;
		case 'kick':
		case 'role':
			$who  = (int) ( $in['user'] ?? 0 );
			$them = myc_role( $room, $who );
			$boss = 'owner' === $role || current_user_can( 'manage_options' );
			if ( 'channel' !== $room['kind'] || '' === $them || 'owner' === $them ) {
				return myc_err( 'myc_role', 'Toto sa nedá.' );
			}
			if ( 'kick' === $act ) {
				if ( ! $boss && ! ( 'mod' === $role && 'member' === $them ) ) {
					return myc_err( 'myc_role', 'Vyhodiť člena môže zakladateľ alebo moderátor.', 403 );
				}
				$wpdb->delete( $M, array( 'room_id' => $room['id'], 'user_id' => $who ) );
				myc_modlog( $room['id'], $uid, 'kick', $who );
			} else {
				if ( ! $boss ) {
					return myc_err( 'myc_role', 'Moderátorov určuje zakladateľ.', 403 );
				}
				$wpdb->update( $M, array( 'role' => 'mod' === ( $in['role'] ?? '' ) ? 'mod' : 'member' ), array( 'room_id' => $room['id'], 'user_id' => $who ) );
				myc_modlog( $room['id'], $uid, 'mod' === ( $in['role'] ?? '' ) ? 'mod' : 'unmod', $who );
			}
			break;
		case 'invite':
			// pozvať konkrétneho používateľa (zakladateľ a moderátor): pridá ho rovno ako člena
			$who = (int) ( $in['user'] ?? 0 );
			if ( 'channel' !== $room['kind'] || ! in_array( $role, array( 'owner', 'mod' ), true ) && ! current_user_can( 'manage_options' ) ) {
				return myc_err( 'myc_role', 'Pozývať môže zakladateľ alebo moderátor.', 403 );
			}
			if ( ! get_userdata( $who ) || myc_is_blocked_by( $uid, $who ) ) {
				return myc_err( 'myc_none', 'Tohto používateľa pozvať nemôžeš.' );
			}
			if ( '' === myc_role( $room, $who ) ) {
				$wpdb->insert( $M, array( 'room_id' => $room['id'], 'user_id' => $who, 'role' => 'member', 'joined' => time() ) );
				myc_modlog( $room['id'], $uid, 'invite', $who );
				$jl = myc_jr_list( $room['id'] );
				if ( isset( $jl[ $who ] ) ) {
					unset( $jl[ $who ] );
					myc_jr_save( $room['id'], $jl );
				}
			}
			break;
	}
	myc_bump();
	return myc_rest_channel_info( $req );
}

/** Vstup cez pozvánku: kód z odkazu chat.hedlajner.sk/k/kód. */
function myc_rest_join_code( WP_REST_Request $req ) {
	global $wpdb;
	$code = strtolower( preg_replace( '/[^a-z0-9]/i', '', (string) $req->get_param( 'code' ) ) );
	$room = $code ? $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'rooms' ) . " WHERE code = %s AND kind = 'channel' AND active = 1", $code ), ARRAY_A ) : null;
	if ( ! $room ) {
		return myc_err( 'myc_code', 'Pozvánka neplatí (kanál bol zrušený alebo zakladateľ zmenil odkaz).', 404 );
	}
	$sub = new WP_REST_Request( 'POST' );
	$sub->set_url_params( array( 'id' => (int) $room['id'], 'act' => 'join' ) );
	$sub->set_body( wp_json_encode( array( 'code' => $code ) ) );
	$sub->set_header( 'content-type', 'application/json' );
	return myc_rest_channel_act( $sub );
}

/** Napísať súkromne: vráti (alebo založí) rozhovor s používateľom. */
function myc_rest_dm( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$to  = (int) $req->get_param( 'user' );
	$den = myc_pm_denied( $uid, $to );
	if ( $den ) {
		return myc_err( 'myc_pm', $den, 403 );
	}
	if ( 'users' === myc_prefs( $to )['pm'] && ! $uid ) {
		return myc_err( 'myc_pm', 'Tento používateľ prijíma správy len od prihlásených.', 403 );
	}
	$room = myc_dm_room( $uid, $to );
	myc_bump();
	return rest_ensure_response( myc_room_out( $room, $uid ) );
}

function myc_rest_block( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$who = (int) $req->get_param( 'user' );
	if ( ! $who || $who === $uid ) {
		return myc_err( 'myc_none', 'Toto sa nedá.' );
	}
	$b = myc_blocks( $uid );
	if ( $req->get_param( 'on' ) ) {
		$b[] = $who;
	} else {
		$b = array_diff( $b, array( $who ) );
	}
	update_user_meta( $uid, 'myc_blocks', array_values( array_unique( array_map( 'intval', $b ) ) ) );
	return rest_ensure_response( array( 'blocked' => in_array( $who, myc_blocks( $uid ), true ), 'blocks' => myc_blocks( $uid ) ) );
}

/** Zoznam ľudí, ktorých som zablokoval alebo ignorujem (Nastavenia → Zablokovaní). */
function myc_rest_blocks() {
	$f = function ( $ids ) {
		$out = array();
		foreach ( $ids as $id ) {
			if ( get_userdata( $id ) ) {
				$out[] = array( 'id' => $id, 'name' => myc_name( $id ), 'av' => myc_avatar( $id ) );
			}
		}
		return $out;
	};
	$me = get_current_user_id();
	return rest_ensure_response( array( 'blocks' => $f( myc_blocks( $me ) ), 'ignores' => $f( myc_ignores( $me ) ) ) );
}

/* Ignorovanie: jeho správy v miestnostiach a kanáloch sa skryjú, súkromne písať môže, ale bez zvuku, notifikácie a e-mailu. */
function myc_ignores( $uid ) {
	$v = get_user_meta( (int) $uid, 'myc_ignores', true );
	return is_array( $v ) ? array_values( array_map( 'intval', $v ) ) : array();
}

/** Ignoruje $uid človeka $who? */
function myc_ignored_by( $uid, $who ) {
	return in_array( (int) $who, myc_ignores( $uid ), true );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/ignore', array( 'methods' => 'POST', 'callback' => function ( WP_REST_Request $req ) {
		$uid = get_current_user_id();
		$who = (int) $req->get_param( 'user' );
		if ( ! $who || $who === $uid || ! get_userdata( $who ) ) {
			return myc_err( 'myc_none', 'Toto sa nedá.' );
		}
		$l = myc_ignores( $uid );
		$l = $req->get_param( 'on' ) ? array_slice( array_merge( $l, array( $who ) ), -500 ) : array_diff( $l, array( $who ) );
		update_user_meta( $uid, 'myc_ignores', array_values( array_unique( array_map( 'intval', $l ) ) ) );
		return rest_ensure_response( array( 'ignored' => myc_ignored_by( $uid, $who ), 'ignores' => myc_ignores( $uid ) ) );
	}, 'permission_callback' => 'is_user_logged_in' ) );
} );

/* ------------------------------------------------------------------ žiadosti o správu */

function myc_ulist( $uid, $key ) {
	$v = get_user_meta( (int) $uid, $key, true );
	return is_array( $v ) ? array_map( 'intval', $v ) : array();
}

/**
 * Je súkromný rozhovor pre $uid zatiaľ len žiadosťou? Áno, keď má zapnuté žiadosti, druhý nie je jeho priateľ ani
 * správca webu, rozhovor ešte neprijal a sám do neho nič nenapísal.
 */
function myc_dm_request( $room, $uid, $other = 0 ) {
	global $wpdb;
	if ( 'dm' !== $room['kind'] || ! $uid ) {
		return false;
	}
	// len rozhovory založené po zavedení žiadostí (staršie ostávajú, ako boli)
	$since = (int) get_option( 'myc_req_since' );
	if ( ! $since ) {
		$since = time();
		update_option( 'myc_req_since', $since, false );
	}
	if ( (int) $room['created'] < $since ) {
		return false;
	}
	$other = $other ? (int) $other : myc_dm_other( $room, $uid );
	if ( ! $other || ! (int) ( myc_prefs( $uid )['req'] ?? 1 ) || user_can( $other, 'manage_options' ) || in_array( $other, myc_friends( $uid ), true ) || in_array( (int) $room['id'], myc_ulist( $uid, 'myc_req_ok' ), true ) ) {
		return false;
	}
	return ! $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d AND user_id = %d LIMIT 1', $room['id'], $uid ) ); // phpcs:ignore
}

/** Prijať, odmietnuť (skryť) alebo zablokovať žiadosť o správu. */
function myc_rest_dm_req( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || 'dm' !== $room['kind'] || '' === myc_role( $room, $uid ) ) {
		return myc_err( 'myc_none', 'Rozhovor neexistuje.', 404 );
	}
	$do    = (string) $req->get_param( 'do' );
	$ok    = array_values( array_diff( myc_ulist( $uid, 'myc_req_ok' ), array( (int) $room['id'] ) ) );
	$hide  = array_values( array_diff( myc_ulist( $uid, 'myc_req_hide' ), array( (int) $room['id'] ) ) );
	if ( 'accept' === $do || 'notspam' === $do ) {
		$ok[] = (int) $room['id'];
		update_user_meta( $uid, 'myc_spam', array_values( array_diff( myc_ulist( $uid, 'myc_spam' ), array( (int) $room['id'] ) ) ) );
	} elseif ( 'decline' === $do || 'block' === $do ) {
		$hide[] = (int) $room['id'];
		if ( 'block' === $do ) {
			$other = myc_dm_other( $room, $uid );
			$b     = myc_blocks( $uid );
			$b[]   = $other;
			update_user_meta( $uid, 'myc_blocks', array_values( array_unique( array_map( 'intval', $b ) ) ) );
		}
	} else {
		return myc_err( 'myc_bad', 'Neznáma akcia.' );
	}
	update_user_meta( $uid, 'myc_req_ok', array_slice( $ok, -500 ) );
	update_user_meta( $uid, 'myc_req_hide', array_slice( $hide, -500 ) );
	return rest_ensure_response( array( 'ok' => true, 'room' => myc_room_out( $room, $uid ), 'blocks' => myc_blocks( $uid ) ) );
}

/** Malý profil (po kliku na meno v chate): meno, fotka, stav, či sa dá napísať súkromne. */
/** Smie $viewer vidieť celý profil $id? (sám seba, správca webu, podľa nastavenia Kto vidí môj profil) */
function myc_profile_visible( $id, $viewer ) {
	if ( $viewer && ( (int) $viewer === (int) $id || user_can( $viewer, 'manage_options' ) ) ) {
		return true;
	}
	$v = myc_prefs( $id )['prof_vis'];
	if ( 'users' === $v ) {
		return (bool) $viewer;
	}
	if ( 'friends' === $v ) {
		return $viewer && in_array( (int) $viewer, myc_friends( $id ), true );
	}
	return true;
}

/** Smie $uid pridať $who medzi priateľov? Vráti '' alebo dôvod (nastavenie Kto si ma môže pridať). */
function myc_friend_denied( $uid, $who ) {
	global $wpdb;
	if ( user_can( $uid, 'manage_options' ) || in_array( (int) $uid, myc_friends( $who ), true ) ) {
		return '';
	}
	$v = myc_prefs( $who )['friend_req'];
	if ( 'none' === $v ) {
		return 'Tento človek si nepridáva nových priateľov.';
	}
	if ( 'fof' === $v ) {
		if ( array_intersect( myc_friends( $uid ), myc_friends( $who ) ) ) {
			return '';
		}
		$M = myc_t( 'members' );
		$R = myc_t( 'rooms' );
		$c = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $R r JOIN $M a ON a.room_id = r.id AND a.user_id = %d JOIN $M b ON b.room_id = r.id AND b.user_id = %d WHERE r.kind = 'channel' AND r.active = 1", $uid, $who ) );
		return $c ? '' : 'Medzi priateľov si ho môžu pridať len priatelia jeho priateľov a ľudia zo spoločných kanálov.';
	}
	return '';
}

/** Je používateľ teraz online (a nie neviditeľný)? */
function myc_user_online( $id ) {
	global $wpdb;
	if ( 'invisible' === myc_prefs( $id )['status'] ) {
		return false;
	}
	return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT seen FROM ' . myc_t( 'presence' ) . ' WHERE user_id = %d', $id ) ) >= time() - MYC_ONLINE;
}

/** Naposledy v chate (neviditeľný: nič). */
function myc_user_seen( $id ) {
	global $wpdb;
	if ( 'invisible' === myc_prefs( $id )['status'] ) {
		return '';
	}
	$t = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT seen FROM ' . myc_t( 'presence' ) . ' WHERE user_id = %d', $id ) );
	if ( ! $t ) {
		return '';
	}
	$d = time() - $t;
	if ( $d < HOUR_IN_SECONDS ) {
		return 'pred ' . max( 1, (int) round( $d / 60 ) ) . ' min';
	}
	if ( $d < DAY_IN_SECONDS ) {
		return 'pred ' . (int) round( $d / HOUR_IN_SECONDS ) . ' h';
	}
	if ( $d < 2 * DAY_IN_SECONDS ) {
		return 'včera';
	}
	return $d < 30 * DAY_IN_SECONDS ? 'pred ' . (int) round( $d / DAY_IN_SECONDS ) . ' dňami' : wp_date( 'j. n. Y', $t );
}

/** Odznaky v profile: [ikona, text, vysvetlenie]. */
function myc_user_badges( $id ) {
	global $wpdb;
	$b = array();
	if ( apply_filters( 'myc_is_bot', false, $id ) ) {
		$b[] = array( '🤖', 'Asistent', 'Automatický pomocník chatu.' );
	}
	if ( user_can( $id, 'manage_options' ) ) {
		$b[] = array( '🛠', 'Správca webu', 'Spravuje web a chat.' );
	} elseif ( user_can( $id, 'edit_posts' ) ) {
		$b[] = array( '✍', 'Redakcia', 'Píše články na web.' );
	} elseif ( function_exists( 'my_users_level' ) && my_users_level( $id ) > 0 ) {
		$b[] = array( '🏅', my_users_level_name( my_users_level( $id ) ), 'Úroveň účtu na webe.' );
	}
	$roles = array_count_values( array_map( 'strval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT m.role FROM ' . myc_t( 'members' ) . ' m JOIN ' . myc_t( 'rooms' ) . " r ON r.id = m.room_id WHERE m.user_id = %d AND r.kind = 'channel' AND r.active = 1 AND m.role IN ('owner','mod')", $id ) ) ) );
	if ( ! empty( $roles['owner'] ) ) {
		$b[] = array( '👑', 'Zakladateľ kanála', 'Založil ' . $roles['owner'] . ( 1 === $roles['owner'] ? ' kanál.' : ' kanály.' ) );
	}
	if ( ! empty( $roles['mod'] ) ) {
		$b[] = array( '🛡', 'Moderátor', 'Moderuje kanály.' );
	}
	if ( function_exists( 'myc_is_snooker_player' ) && myc_is_snooker_player( $id ) ) {
		$b[] = array( '🎱', 'Hráč My Snooker', ( function_exists( 'my_users_reg_site' ) && 'snooker' === my_users_reg_site( $id ) ? 'Účet si založil v hre My Snooker.' : 'Hrá snooker v hre My Snooker.' ) );
	}
	$trn = function_exists( 'mytn_rusnovodic' ) ? mytn_rusnovodic( $id ) : null; // 1.0.76
	if ( $trn ) {
		$b[] = array( '🚂', $trn['hodnost'], 'Jazdí v hre My Trains, úroveň ' . $trn['uroven'] . ( $trn['km'] ? ', najazdených ' . number_format_i18n( $trn['km'] ) . ' km.' : '.' ) );
	}
	$u = get_userdata( $id );
	$y = $u ? (int) floor( ( time() - strtotime( $u->user_registered . ' UTC' ) ) / YEAR_IN_SECONDS ) : 0;
	if ( $y >= 1 ) {
		$b[] = array( '🎂', 'Člen ' . $y . ( 1 === $y ? ' rok' : ( $y < 5 ? ' roky' : ' rokov' ) ), 'Na webe od ' . wp_date( 'Y', strtotime( $u->user_registered . ' UTC' ) ) . '.' );
	}
	return $b;
}

/** Aktivita v chate (záložka v profile, len keď ju človek zapne). Obľúbená miestnosť len taká, ktorú čitateľ smie vidieť. */
function myc_user_activity( $id, $viewer ) {
	global $wpdb;
	$mt  = myc_t( 'messages' );
	$key = 'myc_act_' . (int) $id;
	$a   = get_transient( $key );
	if ( ! is_array( $a ) ) {
		$a = array(
			'total' => (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $mt WHERE user_id = %d AND deleted = 0", $id ) ),
			'd30'   => (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $mt WHERE user_id = %d AND deleted = 0 AND created >= %d", $id, time() - 30 * DAY_IN_SECONDS ) ),
			'days'  => (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(DISTINCT FLOOR(created / 86400)) FROM $mt WHERE user_id = %d", $id ) ),
			'first' => (int) $wpdb->get_var( $wpdb->prepare( "SELECT MIN(created) FROM $mt WHERE user_id = %d", $id ) ),
			'rooms' => array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( "SELECT room_id FROM $mt WHERE user_id = %d AND created >= %d GROUP BY room_id ORDER BY COUNT(*) DESC LIMIT 8", $id, time() - 90 * DAY_IN_SECONDS ) ) ),
			'rx'    => function_exists( 'myc_rx_table' ) ? (string) $wpdb->get_var( $wpdb->prepare( 'SELECT emoji FROM ' . myc_rx_table() . ' WHERE user_id = %d GROUP BY emoji ORDER BY COUNT(*) DESC LIMIT 1', $id ) ) : '',
		);
		set_transient( $key, $a, 30 * MINUTE_IN_SECONDS );
	}
	$room = null;
	foreach ( $a['rooms'] as $rid ) {
		$r = myc_room( $rid );
		if ( $r && 'dm' !== $r['kind'] && ! (int) $r['e2ee'] && myc_can_read( $r, $viewer ) && ( 'channel' !== $r['kind'] || 'public' === $r['vis'] || '' !== myc_role( $r, $viewer ) ) ) {
			$room = array( 'id' => (int) $r['id'], 'name' => $r['name'], 'icon' => $r['icon'] ? $r['icon'] : '#' );
			break;
		}
	}
	$ct = function_exists( 'myc_call_time' ) ? myc_call_time( $id ) : array( 0, 0 );
	return array(
		'call'   => $ct[0], // čas v hovoroch (s)
		'call30' => $ct[1],
		'total' => $a['total'],
		'd30'   => $a['d30'],
		'days'  => $a['days'],
		'since' => $a['first'] ? wp_date( 'j. n. Y', $a['first'] ) : '',
		'room'  => $room,
		'rx'    => false === strpos( $a['rx'], ':' ) ? $a['rx'] : '',
	);
}

/** Čo mám s človekom spoločné: kanály, priatelia, súkromný rozhovor. */
function myc_user_common( $me, $id ) {
	global $wpdb;
	$M  = myc_t( 'members' );
	$R  = myc_t( 'rooms' );
	$ch = $wpdb->get_results( $wpdb->prepare( "SELECT r.id, r.name, r.icon FROM $R r JOIN $M a ON a.room_id = r.id AND a.user_id = %d JOIN $M b ON b.room_id = r.id AND b.user_id = %d WHERE r.kind = 'channel' AND r.active = 1 ORDER BY r.name LIMIT 20", $me, $id ), ARRAY_A );
	$fr = (int) myc_prefs( $id )['show_common'] ? array_slice( array_values( array_intersect( myc_friends( $me ), myc_friends( $id ) ) ), 0, 20 ) : array();
	$lo = min( $me, $id );
	$hi = max( $me, $id );
	$dm = (int) $wpdb->get_var( $wpdb->prepare( "SELECT r.id FROM $R r WHERE r.slug = %s AND r.active = 1 AND EXISTS (SELECT 1 FROM " . myc_t( 'messages' ) . ' m WHERE m.room_id = r.id)', 'dm-' . $lo . '-' . $hi ) );
	return array(
		'channels' => array_map( function ( $r ) {
			return array( 'id' => (int) $r['id'], 'name' => $r['name'], 'icon' => $r['icon'] ? $r['icon'] : '#' );
		}, (array) $ch ),
		'friends'  => array_map( function ( $u ) {
			$l = myc_user_look( $u );
			return array( 'id' => $u, 'name' => myc_name( $u ), 'av' => $l['av'] );
		}, array_filter( $fr, 'get_userdata' ) ),
		'dm'       => $dm,
	);
}

/** Súkromná poznámka o človeku (vidí ju len ten, kto ju napísal). */
add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/user/(?P<id>\d+)/note', array( 'methods' => 'POST', 'callback' => function ( WP_REST_Request $req ) {
		$me = get_current_user_id();
		$id = (int) $req['id'];
		if ( ! get_userdata( $id ) || $id === $me ) {
			return myc_err( 'myc_none', 'Používateľ neexistuje.', 404 );
		}
		$n = (array) get_user_meta( $me, 'myc_notes', true );
		$t = mb_substr( trim( sanitize_textarea_field( (string) $req->get_param( 'text' ) ) ), 0, 300 );
		if ( '' === $t ) {
			unset( $n[ $id ] );
		} elseif ( count( $n ) < 500 || isset( $n[ $id ] ) ) {
			$n[ $id ] = $t;
		} else {
			return myc_err( 'myc_max', 'Máš priveľa poznámok (najviac 500).' );
		}
		update_user_meta( $me, 'myc_notes', $n );
		return rest_ensure_response( array( 'ok' => true, 'note' => $t ) );
	}, 'permission_callback' => 'is_user_logged_in' ) );
} );

function myc_rest_user( WP_REST_Request $req ) {
	$id  = (int) $req['id'];
	$uid = get_current_user_id();
	if ( ! get_userdata( $id ) ) {
		return myc_err( 'myc_none', 'Používateľ neexistuje.', 404 );
	}
	$look = myc_user_look( $id );
	$p    = myc_prefs( $id );
	$on   = myc_user_online( $id );
	if ( ! myc_profile_visible( $id, $uid ) ) {
		// súkromný profil: len meno a fotka (a tlačidlá podľa pravidiel správ a priateľstva)
		return rest_ensure_response( array(
			'id'      => $id,
			'name'    => myc_name( $id ),
			'av'      => $look['av'],
			'st'      => '',
			'locked'  => 'friends' === $p['prof_vis'] ? 'friends' : 'users',
			'url'     => function_exists( 'myc_profile_url' ) ? myc_profile_url( $id ) : '',
			'pm'      => $uid ? '' === myc_pm_denied( $uid, $id ) : false,
			'pmWhy'   => $uid ? myc_pm_denied( $uid, $id ) : 'Súkromné správy majú len prihlásení.',
			'blocked' => $uid ? in_array( $id, myc_blocks( $uid ), true ) : false,
			'ignored' => $uid ? myc_ignored_by( $uid, $id ) : false,
			'friend'  => $uid ? in_array( $id, myc_friends( $uid ), true ) : false,
			'frOk'    => $uid ? '' === myc_friend_denied( $uid, $id ) : false,
			'me'      => false,
			'note'    => $uid ? (string) ( ( (array) get_user_meta( $uid, 'myc_notes', true ) )[ $id ] ?? '' ) : '',
			'common'  => null,
		) );
	}
	return rest_ensure_response( array(
		'id'      => $id,
		'name'    => myc_name( $id ),
		'av'      => $look['av'],
		'c'       => $look['c'],
		'f'       => $look['f'],
		'st'      => $on ? $p['status'] : 'off',
		'sx'      => $p['stext'],
		'bio'     => $p['bio'],
		'city'    => $p['city'],
		'tags'    => array_values( array_intersect_key( myc_pref_tags(), array_flip( (array) $p['tags'] ) ) ),
		'banner'  => myc_pref_banners()[ $p['banner'] ][1] ?? '',
		'since'   => wp_date( 'j. n. Y', strtotime( get_userdata( $id )->user_registered . ' UTC' ) ),
		'seen'    => $on || ! (int) $p['show_seen'] ? '' : myc_user_seen( $id ),
		'frOk'    => $uid ? '' === myc_friend_denied( $uid, $id ) : false,
		'badges'  => myc_user_badges( $id ),
		'url'     => function_exists( 'myc_profile_url' ) ? myc_profile_url( $id ) : '',
		'common'  => $uid && $uid !== $id ? myc_user_common( $uid, $id ) : null,
		'act'     => (int) $p['show_act'] ? myc_user_activity( $id, $uid ) : null,
		'note'    => $uid && $uid !== $id ? (string) ( ( (array) get_user_meta( $uid, 'myc_notes', true ) )[ $id ] ?? '' ) : '',
		'pm'      => $uid ? '' === myc_pm_denied( $uid, $id ) : false,
		'pmWhy'   => $uid ? myc_pm_denied( $uid, $id ) : 'Súkromné správy majú len prihlásení.',
		'ignored' => $uid ? myc_ignored_by( $uid, $id ) : false,
		'blocked' => $uid ? in_array( $id, myc_blocks( $uid ), true ) : false,
		'friend'  => $uid ? in_array( $id, myc_friends( $uid ), true ) : false,
		'me'      => $uid === $id,
		'snk'     => $uid && function_exists( 'mysn_challenge_info' ) ? mysn_challenge_info( $id, $uid ) : null, // výzva na partiu My Snooker
	) );
}

/* ------------------------------------------------------------------ šifrovaná komunikácia (end-to-end) */

const MYC_E2E_MAX_DEV = 10;  // kľúčov (prehliadačov) na používateľa
const MYC_E2E_MAX_MEM = 100; // šifrovaný kanál najviac členov

function myc_e2e_keys_of( $uid ) {
	$k = get_user_meta( (int) $uid, 'myc_e2e_keys', true );
	return is_array( $k ) ? $k : array();
}

/** Šifra správy: JSON {v, e, i, c, k:{kid: zabalený kľúč}}, najviac 256 kB. */
function myc_e2e_valid( $text ) {
	if ( strlen( $text ) > 262144 ) {
		return false;
	}
	$d = json_decode( $text, true );
	$b = '/^[A-Za-z0-9+\/=_-]+$/';
	if ( ! is_array( $d ) || 1 !== (int) ( $d['v'] ?? 0 ) || ! is_array( $d['k'] ?? null ) || ! $d['k'] ) {
		return false;
	}
	foreach ( array( 'e', 'i', 'c' ) as $f ) {
		if ( ! is_string( $d[ $f ] ?? null ) || ! preg_match( $b, $d[ $f ] ) ) {
			return false;
		}
	}
	foreach ( $d['k'] as $kid => $w ) {
		if ( ! preg_match( '/^[a-z0-9]{8,24}$/', (string) $kid ) || ! is_string( $w ) || ! preg_match( $b, $w ) ) {
			return false;
		}
	}
	return true;
}

/** Verejný kľúč tohto prehliadača: {kid, pub (base64 raw P-256, 65 bajtov), label}. */
function myc_rest_e2e_key( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$kid = (string) $req->get_param( 'kid' );
	$pub = (string) $req->get_param( 'pub' );
	$raw = base64_decode( strtr( $pub, '-_', '+/' ), true );
	if ( ! preg_match( '/^[a-z0-9]{8,24}$/', $kid ) || false === $raw || 65 !== strlen( $raw ) || "\x04" !== $raw[0] ) {
		return myc_err( 'myc_e2e', 'Neplatný kľúč.' );
	}
	$keys = array_values( array_filter( myc_e2e_keys_of( $uid ), function ( $k ) use ( $kid ) {
		return $k['kid'] !== $kid;
	} ) );
	$keys[] = array( 'kid' => $kid, 'pub' => base64_encode( $raw ), 'label' => mb_substr( sanitize_text_field( (string) $req->get_param( 'label' ) ), 0, 60 ), 't' => time() );
	$keys   = array_slice( $keys, -MYC_E2E_MAX_DEV );
	update_user_meta( $uid, 'myc_e2e_keys', $keys );
	return rest_ensure_response( array( 'ok' => true, 'devices' => count( $keys ) ) );
}

/** Šifrovaná miestnosť: zapíše, že ju prihlásený otvoril (najviac raz za 10 minút), aby mu ostatní šifrovali správy. */
function myc_room_touch( $room, $uid ) {
	global $wpdb;
	if ( ! $uid || 'room' !== $room['kind'] || ! (int) $room['e2ee'] ) {
		return;
	}
	$m = myc_member( (int) $room['id'], $uid );
	if ( ! $m || (int) $m['joined'] < time() - 600 ) {
		$wpdb->replace( myc_t( 'members' ), array( 'room_id' => (int) $room['id'], 'user_id' => (int) $uid, 'role' => 'member', 'joined' => time(), 'muted' => 0 ) );
	}
}

/** Kľúče všetkých členov šifrovaného rozhovoru alebo kanála (aj moje ostatné prehliadače). */
function myc_rest_e2e_keys( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req->get_param( 'room' ) );
	if ( $room && 'room' === $room['kind'] && (int) $room['e2ee'] && (int) $room['active'] ) {
		myc_room_touch( $room, $uid ); // šifrovaná miestnosť: prijímatelia sú tí, čo ju nedávno otvorili
	} elseif ( ! $room || 'room' === $room['kind'] || '' === myc_role( $room, $uid ) ) {
		return myc_err( 'myc_none', 'Do tohto rozhovoru nepatríš.', 403 );
	}
	$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d ORDER BY joined DESC LIMIT %d', $room['id'], MYC_E2E_MAX_MEM ) ) );
	$out = array();
	$no  = array();
	foreach ( $ids as $u ) {
		$k = myc_e2e_keys_of( $u );
		if ( ! $k ) {
			$no[] = myc_name( $u );
		}
		foreach ( $k as $x ) {
			$out[] = array( 'uid' => $u, 'kid' => $x['kid'], 'pub' => $x['pub'] );
		}
	}
	foreach ( $ids as $u ) {
		$out = (array) apply_filters( 'myc_e2e_extra_keys', $out, $u ); // kľúč zálohy (heslom)
	}
	return rest_ensure_response( array( 'keys' => $out, 'missing' => 'room' === $room['kind'] ? array() : $no ) );
}

/* ------------------------------------------------------------------ priatelia a kontakty */

function myc_friends( $uid ) {
	$f = get_user_meta( (int) $uid, 'myc_friends', true );
	return is_array( $f ) ? array_values( array_map( 'intval', $f ) ) : array();
}

/** Kontakt pre prehliadač: meno, fotka, stav, či je online (neviditeľný nie). */
function myc_contact_out( $u, $online ) {
	$look = myc_user_look( $u );
	$p    = myc_prefs( $u );
	$on   = isset( $online[ $u ] ) && 'invisible' !== $p['status'];
	return array( 'id' => $u, 'name' => myc_name( $u ), 'av' => $look['av'], 'st' => $on ? $look['st'] : '', 'sx' => $p['stext'], 'on' => $on );
}

/** Pridať alebo odobrať priateľa (len používateľ stránky). Pri pridaní mu môže prísť e-mail. */
function myc_rest_friend( WP_REST_Request $req ) {
	$uid = get_current_user_id();
	$who = (int) $req->get_param( 'user' );
	$u   = get_userdata( $who );
	if ( ! $u || $who === $uid ) {
		return myc_err( 'myc_none', 'Tohto používateľa pridať nemôžeš.' );
	}
	$f  = myc_friends( $uid );
	$on = (bool) $req->get_param( 'on' );
	if ( $on && ! in_array( $who, $f, true ) ) {
		$why = myc_friend_denied( $uid, $who );
		if ( $why ) {
			return myc_err( 'myc_friend', $why, 403 );
		}
		if ( count( $f ) >= 500 ) {
			return myc_err( 'myc_max', 'Môžeš mať najviac 500 priateľov.' );
		}
		$f[] = $who;
		myc_mail_friend( $uid, $who );
	} elseif ( ! $on ) {
		$f = array_values( array_diff( $f, array( $who ) ) );
	}
	update_user_meta( $uid, 'myc_friends', $f );
	return rest_ensure_response( array( 'friend' => in_array( $who, $f, true ) ) );
}

/**
 * 1.0.45: nastavenia miestnosti od doplnkov (prepínače pre správcu v Info o miestnosti/kanáli).
 * Filter myc_room_admin_opts: [ [ key, label, desc, on, needs?, type? ('text' + value, ph) ] ]; zmena: filter myc_room_admin_opt_set → true.
 */
function myc_rest_xopts( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || 'dm' === $room['kind'] ) {
		return myc_err( 'myc_none', 'Miestnosť neexistuje.', 404 );
	}
	if ( 'POST' === $req->get_method() ) {
		$key = sanitize_key( (string) $req->get_param( 'key' ) );
		$val = $req->get_param( 'value' );
		$val = null === $val ? null : sanitize_textarea_field( (string) $val ); // 1.0.46: textové nastavenie
		if ( ! apply_filters( 'myc_room_admin_opt_set', false, $room, $key, (bool) $req->get_param( 'on' ), $uid, $val ) ) {
			return myc_err( 'myc_none', 'Toto nastavenie neexistuje.' );
		}
	}
	return rest_ensure_response( array( 'opts' => array_values( (array) apply_filters( 'myc_room_admin_opts', array(), $room, $uid ) ) ) );
}

/** Hľadanie používateľov stránky podľa mena (na pridanie priateľa), najviac 10. */
function myc_rest_users( WP_REST_Request $req ) {
	global $wpdb;
	$q = trim( sanitize_text_field( (string) $req->get_param( 'q' ) ) );
	if ( mb_strlen( $q ) < 2 ) {
		return rest_ensure_response( array( 'users' => array() ) );
	}
	$like = '%' . $wpdb->esc_like( $q ) . '%';
	$ids  = $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->users} WHERE display_name LIKE %s OR user_nicename LIKE %s UNION SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_nick' AND meta_value LIKE %s LIMIT 10", $like, $like, $like ) );
	$me   = get_current_user_id();
	$fr   = myc_friends( $me );
	$on   = array_flip( array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d', time() - MYC_ONLINE ) ) ) );
	$out  = array();
	foreach ( array_unique( array_map( 'intval', (array) $ids ) ) as $u ) {
		if ( $u === $me || apply_filters( 'myc_hide_user', false, $u, $me, null ) ) { // 1.0.45: doplnok môže používateľa skryť (napr. asistent)
			continue;
		}
		$c           = myc_contact_out( $u, $on );
		$c['friend'] = in_array( $u, $fr, true );
		$out[]       = $c;
	}
	return rest_ensure_response( array( 'users' => $out ) );
}

/**
 * Návrhy pre @ v správe: najprv tí, čo v miestnosti nedávno písali, potom priatelia a online,
 * pri zadanom texte aj ostatní podľa mena v chate. Doplnky pridajú ďalších (filter myc_mention_users, napr. bot Hedlajner).
 */
function myc_rest_mention( WP_REST_Request $req ) {
	global $wpdb;
	$me   = get_current_user_id();
	$q    = mb_strtolower( trim( sanitize_text_field( (string) $req->get_param( 'q' ) ) ) );
	$room = myc_room( (int) $req->get_param( 'room' ) );
	$ids  = array();
	if ( ! $me ) {
		// 1.0.41: hosť vidí v ponuke len asistenta (filter myc_mention_users, napr. bot My Hermes) a správcov webu
		if ( ! $room || ! myc_can_read( $room, 0 ) ) {
			return rest_ensure_response( array( 'users' => array() ) );
		}
		$on  = array_flip( array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d', time() - MYC_ONLINE ) ) ) );
		$ids = array_merge( (array) apply_filters( 'myc_mention_users', array(), 0, $room ), (array) apply_filters( 'myc_mention_guest_users', get_users( array( 'role' => 'administrator', 'fields' => 'ID', 'number' => 5 ) ), $room ) );
		$out = array();
		foreach ( array_unique( array_map( 'intval', $ids ) ) as $u ) {
			if ( ! $u || ! get_userdata( $u ) || apply_filters( 'myc_hide_user', false, $u, 0, $room ) ) {
				continue;
			}
			$c        = myc_contact_out( $u, $on );
			$c['bot'] = (bool) apply_filters( 'myc_is_bot', false, $u );
			if ( '' === $q || false !== mb_strpos( mb_strtolower( $c['name'] ), $q ) ) {
				$out[] = $c;
			}
		}
		return rest_ensure_response( array( 'users' => array_slice( $out, 0, 8 ) ) );
	}
	if ( $room && myc_can_read( $room, $me ) ) {
		$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d AND user_id > 0 AND created > %d GROUP BY user_id ORDER BY MAX(id) DESC LIMIT 40', $room['id'], time() - 60 * DAY_IN_SECONDS ) ) );
	}
	$on  = array_flip( array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d', time() - MYC_ONLINE ) ) ) );
	$ids = array_merge( (array) apply_filters( 'myc_mention_users', array(), $me, $room ), $ids, myc_friends( $me ), array_keys( $on ) );
	if ( '' !== $q ) {
		$like = '%' . $wpdb->esc_like( $q ) . '%';
		$ids  = array_merge( $ids, array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( "SELECT ID FROM {$wpdb->users} WHERE display_name LIKE %s OR user_nicename LIKE %s UNION SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_nick' AND meta_value LIKE %s LIMIT 20", $like, $like, $like ) ) ) );
	}
	$out  = array();
	$seen = array();
	foreach ( $ids as $u ) {
		$u = (int) $u;
		if ( ! $u || $u === $me || isset( $seen[ $u ] ) || ! get_userdata( $u ) || apply_filters( 'myc_hide_user', false, $u, $me, $room ) ) {
			continue;
		}
		$seen[ $u ] = 1;
		$c          = myc_contact_out( $u, $on );
		$c['bot']   = (bool) apply_filters( 'myc_is_bot', false, $u );
		if ( '' !== $q && false === mb_strpos( mb_strtolower( $c['name'] ), $q ) ) {
			continue;
		}
		$out[] = $c;
		if ( count( $out ) >= 8 ) {
			break;
		}
	}
	return rest_ensure_response( array( 'users' => $out ) );
}

/* ------------------------------------------------------------------ e-maily z chatu */

function myc_mail( $to_uid, $subject, $lines ) {
	$u = get_userdata( $to_uid );
	if ( ! $u || ! is_email( $u->user_email ) ) {
		return false;
	}
	$url  = function_exists( 'myc_app_url' ) ? myc_app_url() : home_url( '/' );
	$body = 'Ahoj ' . myc_name( $to_uid ) . ",\n\n" . implode( "\n", (array) $lines ) . "\n\nChat Hedlajner: " . $url . "\n\n--\nTieto e-maily si vypneš v chate: ozubené koliesko, Nastavenia, Upozornenia e-mailom.\n";
	return wp_mail( $u->user_email, $subject, $body );
}

/** Pridal si ma niekto medzi priateľov (každý človek najviac raz). */
function myc_mail_friend( $from, $to ) {
	if ( ! (int) myc_prefs( $to )['mail_friend'] || myc_is_blocked_by( $from, $to ) ) {
		return;
	}
	$done = get_user_meta( $to, 'myc_friend_mailed', true );
	$done = is_array( $done ) ? $done : array();
	if ( in_array( (int) $from, $done, true ) ) {
		return;
	}
	$done[] = (int) $from;
	update_user_meta( $to, 'myc_friend_mailed', array_slice( $done, -500 ) );
	$name = myc_name( $from );
	myc_mail( $to, $name . ' si ťa pridal medzi priateľov na chate Hedlajner', array(
		$name . ' si ťa pridal medzi svojich priateľov na chate Hedlajner.',
		'Ak chceš, pridaj si ho aj ty: v chate klikni na jeho meno a daj Pridať medzi priateľov, alebo mu napíš súkromne.',
	) );
}

/** Nová súkromná správa, keď príjemca nie je online (najviac raz za 24 hodín, bez obsahu správy). */
function myc_mail_pm( $room, $from ) {
	global $wpdb;
	$to = myc_dm_other( $room, $from );
	if ( ! $to || ! (int) myc_prefs( $to )['mail_pm'] || myc_ignored_by( $to, $from ) || myc_dm_request( $room, $to, $from ) || ( function_exists( 'myc_spam_room' ) && myc_spam_room( $room, $to ) ) ) {
		return; // vypnuté, alebo je to len žiadosť o správu (bez upozornenia)
	}
	$seen = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT seen FROM ' . myc_t( 'presence' ) . ' WHERE user_id = %d', $to ) );
	if ( $seen >= time() - 10 * MINUTE_IN_SECONDS ) {
		return; // je online alebo bol pred chvíľou
	}
	$last = (int) get_user_meta( $to, 'myc_pm_mailed', true );
	if ( $last > time() - DAY_IN_SECONDS ) {
		return;
	}
	update_user_meta( $to, 'myc_pm_mailed', time() );
	$name = myc_name( $from );
	myc_mail( $to, 'Máš novú súkromnú správu na chate Hedlajner', array(
		$name . ' ti poslal súkromnú správu na chate Hedlajner.',
		'Obsah správy v e-maile nie je. Otvoriť rozhovor: ' . ( function_exists( 'myc_push_url' ) ? myc_push_url( (int) $room['id'] ) : home_url( '/' ) ),
	) );
}
