<?php
/**
 * AutoMod a záznam akcií moderátorov pre kanály (0.40.0).
 * Nastavenie kanála (voľba myc_automod: id kanála → pravidlá) mení zakladateľ alebo správca webu. Pravidlá platia pre
 * členov (nie pre zakladateľa, moderátorov a správcu): záplava správ, hromadné @spomínanie, zakázané slová, odkazy od
 * nových členov. Porušenie = správa sa neuloží, zapíše sa do záznamu a člen môže byť dočasne umlčaný (transient).
 * Záznam akcií (voľba myc_modlog_ID, najviac 200 riadkov): AutoMod, vyhodenie, moderátor, pozvanie, umlčanie.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_am_defaults() {
	return array( 'on' => 0, 'flood' => 1, 'mentions' => 1, 'words' => '', 'newlinks' => 0, 'timeout' => 0 );
}

function myc_am_get( $room_id ) {
	$all = (array) get_option( 'myc_automod', array() );
	return array_merge( myc_am_defaults(), (array) ( $all[ (int) $room_id ] ?? array() ) );
}

function myc_am_set( $room_id, $in ) {
	$c = myc_am_get( $room_id );
	foreach ( array( 'on', 'flood', 'mentions', 'newlinks' ) as $k ) {
		if ( isset( $in[ $k ] ) ) {
			$c[ $k ] = $in[ $k ] ? 1 : 0;
		}
	}
	if ( isset( $in['timeout'] ) ) {
		$c['timeout'] = in_array( (int) $in['timeout'], array( 0, 5, 60, 1440 ), true ) ? (int) $in['timeout'] : 0;
	}
	if ( isset( $in['words'] ) ) {
		$w          = array_filter( array_map( 'trim', explode( ',', mb_strtolower( sanitize_text_field( (string) $in['words'] ) ) ) ), 'strlen' );
		$c['words'] = implode( ', ', array_slice( array_unique( $w ), 0, 100 ) );
	}
	$all                    = (array) get_option( 'myc_automod', array() );
	$all[ (int) $room_id ] = $c;
	update_option( 'myc_automod', $all, false );
	return $c;
}

/* ------------------------------------------------------------------ záznam akcií */

function myc_modlog( $room_id, $actor, $what, $target = 0, $detail = '' ) {
	$k   = 'myc_modlog_' . (int) $room_id;
	$log = (array) get_option( $k, array() );
	$log[] = array( 't' => time(), 'a' => (int) $actor, 'w' => $what, 'u' => (int) $target, 'd' => mb_substr( (string) $detail, 0, 160 ) );
	update_option( $k, array_slice( $log, -200 ), false );
}

function myc_modlog_out( $room_id, $n = 50 ) {
	$W = array( 'automod' => 'AutoMod zastavil správu', 'kick' => 'vyhodil', 'mod' => 'urobil moderátorom', 'unmod' => 'zrušil moderátora', 'invite' => 'pozval', 'timeout' => 'umlčal', 'untimeout' => 'zrušil umlčanie', 'automod_set' => 'zmenil pravidlá AutoModu', 'rules_set' => 'zmenil pravidlá kanála', 'jr_ok' => 'prijal žiadosť o vstup od', 'jr_no' => 'odmietol žiadosť o vstup od', 'pin' => 'pripol správu', 'unpin' => 'odopol správu', 'slow_set' => 'zmenil pomalý režim' );
	$out = array();
	foreach ( array_reverse( array_slice( (array) get_option( 'myc_modlog_' . (int) $room_id, array() ), -$n ) ) as $r ) {
		$out[] = array(
			't'    => wp_date( 'j. n. H:i', (int) $r['t'] ),
			'who'  => $r['a'] ? myc_name( (int) $r['a'] ) : 'AutoMod',
			'what' => $W[ $r['w'] ] ?? $r['w'],
			'user' => $r['u'] ? myc_name( (int) $r['u'] ) : '',
			'd'    => $r['d'],
		);
	}
	return $out;
}

/* ------------------------------------------------------------------ umlčanie */

function myc_timeout_left( $room_id, $uid ) {
	$until = (int) get_transient( 'myc_to_' . (int) $room_id . '_' . (int) $uid );
	return $until > time() ? $until - time() : 0;
}

function myc_timeout_set( $room_id, $uid, $min ) {
	$k = 'myc_to_' . (int) $room_id . '_' . (int) $uid;
	if ( $min <= 0 ) {
		delete_transient( $k );
		return;
	}
	set_transient( $k, time() + $min * MINUTE_IN_SECONDS, $min * MINUTE_IN_SECONDS );
}

function myc_left_text( $s ) {
	return $s >= 3600 ? 'ešte ' . ceil( $s / 3600 ) . ' h' : 'ešte ' . max( 1, ceil( $s / 60 ) ) . ' min';
}

/** Kontrola pred uložením správy v kanáli. Vráti dôvod zastavenia alebo ''. */
function myc_am_check( $room, $uid, $text, $e2e ) {
	global $wpdb;
	if ( 'channel' !== $room['kind'] || ! $uid || user_can( $uid, 'manage_options' ) ) {
		return '';
	}
	$role = myc_role( $room, $uid );
	if ( in_array( $role, array( 'owner', 'mod' ), true ) ) {
		return '';
	}
	if ( myc_rules_need( $room, $uid ) ) {
		return 'Pred prvou správou odsúhlas pravidlá kanála (sú navrchu kanála).';
	}
	$left = myc_timeout_left( $room['id'], $uid );
	if ( $left ) {
		return 'V tomto kanáli máš dočasne zakázané písať (' . myc_left_text( $left ) . ').';
	}
	$c = myc_am_get( $room['id'] );
	if ( ! $c['on'] ) {
		return '';
	}
	$why = '';
	$t   = mb_strtolower( (string) $text );
	if ( $c['flood'] ) {
		$n = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'messages' ) . ' WHERE room_id = %d AND user_id = %d AND created > %d', $room['id'], $uid, time() - 10 ) ); // phpcs:ignore
		$k = 'myc_amh_' . (int) $room['id'] . '_' . (int) $uid;
		$h = (array) get_transient( $k );
		$x = md5( $e2e ? 'e2e' . strlen( $t ) : preg_replace( '/\s+/u', ' ', trim( $t ) ) );
		$h[] = $x;
		$h   = array_slice( $h, -5 );
		set_transient( $k, $h, MINUTE_IN_SECONDS );
		if ( $n >= 5 ) {
			$why = 'príliš veľa správ za krátky čas';
		} elseif ( ! $e2e && mb_strlen( $t ) >= 4 && count( array_keys( $h, $x, true ) ) >= 3 ) {
			$why = 'tá istá správa viackrát za sebou';
		}
	}
	if ( ! $why && ! $e2e && $c['mentions'] && preg_match_all( '/@\S+/u', $t ) >= 5 ) {
		$why = 'veľa @spomenutí naraz';
	}
	if ( ! $why && ! $e2e && '' !== $c['words'] ) {
		foreach ( array_map( 'trim', explode( ',', $c['words'] ) ) as $w ) {
			if ( '' !== $w && false !== mb_strpos( $t, $w ) ) {
				$why = 'zakázané slovo';
				break;
			}
		}
	}
	if ( ! $why && ! $e2e && $c['newlinks'] && preg_match( '#(https?://|www\.)\S+#i', $t ) ) {
		$joined = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT joined FROM ' . myc_t( 'members' ) . ' WHERE room_id = %d AND user_id = %d', $room['id'], $uid ) ); // phpcs:ignore
		if ( ! $joined || $joined > time() - DAY_IN_SECONDS ) {
			$why = 'odkazy môžu posielať členovia až po 24 hodinách v kanáli';
		}
	}
	if ( ! $why ) {
		return '';
	}
	myc_modlog( $room['id'], 0, 'automod', $uid, $why );
	if ( $c['timeout'] ) {
		myc_timeout_set( $room['id'], $uid, (int) $c['timeout'] );
		myc_modlog( $room['id'], 0, 'timeout', $uid, $c['timeout'] . ' min' );
		return 'AutoMod zastavil správu (' . $why . ') a na ' . myc_am_tlabel( (int) $c['timeout'] ) . ' ti stlmil písanie v tomto kanáli.';
	}
	return 'AutoMod zastavil správu: ' . $why . '.';
}

function myc_am_tlabel( $m ) {
	return 1440 === $m ? '1 deň' : ( 60 === $m ? '1 hodinu' : $m . ' minút' );
}

/* ------------------------------------------------------------------ REST */

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/channels/(?P<id>\d+)/automod', array( 'methods' => 'POST', 'callback' => 'myc_rest_automod', 'permission_callback' => 'is_user_logged_in' ) );
	register_rest_route( 'my-chat/v1', '/channels/(?P<id>\d+)/timeout', array( 'methods' => 'POST', 'callback' => 'myc_rest_timeout', 'permission_callback' => 'is_user_logged_in' ) );
} );

function myc_rest_automod( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || 'channel' !== $room['kind'] || ( 'owner' !== myc_role( $room, $uid ) && ! current_user_can( 'manage_options' ) ) ) {
		return myc_err( 'myc_role', 'AutoMod nastavuje zakladateľ kanála.', 403 );
	}
	$c = myc_am_set( $room['id'], (array) $req->get_json_params() );
	myc_modlog( $room['id'], $uid, 'automod_set', 0, $c['on'] ? 'zapnutý' : 'vypnutý' );
	return rest_ensure_response( array( 'automod' => $c ) );
}

function myc_rest_timeout( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	$who  = (int) $req->get_param( 'user' );
	$min  = (int) $req->get_param( 'min' );
	$role = $room ? myc_role( $room, $uid ) : '';
	if ( ! $room || 'channel' !== $room['kind'] || ( ! in_array( $role, array( 'owner', 'mod' ), true ) && ! current_user_can( 'manage_options' ) ) ) {
		return myc_err( 'myc_role', 'Umlčať môže zakladateľ alebo moderátor.', 403 );
	}
	$them = myc_role( $room, $who );
	if ( '' === $them || 'owner' === $them || ( 'mod' === $them && 'owner' !== $role && ! current_user_can( 'manage_options' ) ) ) {
		return myc_err( 'myc_role', 'Tohto člena umlčať nemôžeš.' );
	}
	$min = in_array( $min, array( 0, 10, 60, 1440 ), true ) ? $min : 10;
	myc_timeout_set( $room['id'], $who, $min );
	myc_modlog( $room['id'], $uid, $min ? 'timeout' : 'untimeout', $who, $min ? myc_am_tlabel( $min ) : '' );
	myc_bump();
	return myc_rest_channel_info( $req );
}

/* ------------------------------------------------------------------ pravidlá kanála (0.41.0) */

/** Pravidlá kanála: on (musia sa odsúhlasiť pred písaním), list (riadky), ver (čas poslednej zmeny). */
function myc_rules_get( $room_id ) {
	$all = (array) get_option( 'myc_rules', array() );
	return array_merge( array( 'on' => 0, 'list' => array(), 'ver' => 0 ), (array) ( $all[ (int) $room_id ] ?? array() ) );
}

/** Musí $uid ešte odsúhlasiť pravidlá kanála? (zakladateľ, moderátori a správca webu nie) */
function myc_rules_need( $room, $uid ) {
	if ( ! in_array( $room['kind'], array( 'channel', 'room' ), true ) || ! $uid || user_can( $uid, 'manage_options' ) ) {
		return false;
	}
	if ( 'channel' === $room['kind'] && in_array( myc_role( $room, $uid ), array( 'owner', 'mod' ), true ) ) {
		return false;
	}
	$r = myc_rules_get( $room['id'] );
	if ( ! $r['on'] || ! $r['list'] ) {
		return false;
	}
	$ok = (array) get_user_meta( (int) $uid, 'myc_rules_ok', true );
	return (int) ( $ok[ (int) $room['id'] ] ?? 0 ) !== (int) $r['ver'];
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/channels/(?P<id>\d+)/rules', array( 'methods' => 'POST', 'callback' => 'myc_rest_rules', 'permission_callback' => 'is_user_logged_in' ) );
	register_rest_route( 'my-chat/v1', '/channels/(?P<id>\d+)/rules/agree', array( 'methods' => 'POST', 'callback' => 'myc_rest_rules_agree', 'permission_callback' => 'is_user_logged_in' ) );
} );

function myc_rest_rules( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	$isRoom = $room && 'room' === $room['kind']; // verejná miestnosť (0.79.0): pravidlá mení správca webu
	if ( ! $room || ! ( 'channel' === $room['kind'] || $isRoom ) || ( ( $isRoom || 'owner' !== myc_role( $room, $uid ) ) && ! current_user_can( 'manage_options' ) ) ) {
		return myc_err( 'myc_role', 'Pravidlá kanála mení zakladateľ.', 403 );
	}
	$list = array();
	foreach ( preg_split( '/\R/u', (string) $req->get_param( 'text' ) ) as $l ) {
		$l = trim( preg_replace( '/^\s*(\d+[.)]|[-•*])\s*/u', '', sanitize_text_field( $l ) ) );
		if ( '' !== $l ) {
			$list[] = mb_substr( $l, 0, 300 );
		}
	}
	$old = myc_rules_get( $room['id'] );
	$new = array( 'on' => $req->get_param( 'on' ) ? 1 : 0, 'list' => array_slice( $list, 0, 20 ) );
	// zmena textu = všetci musia odsúhlasiť znova
	$new['ver'] = $new['list'] === $old['list'] ? (int) $old['ver'] : time();
	$all                         = (array) get_option( 'myc_rules', array() );
	$all[ (int) $room['id'] ]    = $new;
	update_option( 'myc_rules', $all, false );
	myc_bump();
	if ( $isRoom ) {
		return rest_ensure_response( array( 'ok' => true, 'room' => myc_room_out( $room, $uid ) ) );
	}
	myc_modlog( $room['id'], $uid, 'rules_set', 0, count( $new['list'] ) . ' pravidiel' . ( $new['on'] ? ', povinný súhlas' : '' ) );
	return myc_rest_channel_info( $req );
}

function myc_rest_rules_agree( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	if ( ! $room || ! in_array( $room['kind'], array( 'channel', 'room' ), true ) || ! myc_can_read( $room, $uid ) ) {
		return myc_err( 'myc_none', 'Kanál neexistuje.', 404 );
	}
	$ok                        = (array) get_user_meta( $uid, 'myc_rules_ok', true );
	$ok[ (int) $room['id'] ] = (int) myc_rules_get( $room['id'] )['ver'];
	update_user_meta( $uid, 'myc_rules_ok', $ok );
	return rest_ensure_response( array( 'ok' => true, 'room' => myc_room_out( $room, $uid ) ) );
}

/* ------------------------------------------------------------------ pomalý režim (0.78.0) */

/** Možné hodnoty pomalého režimu v sekundách (0 = vypnutý). */
function myc_slow_options() {
	return array( 0, 5, 10, 30, 60, 300 );
}

function myc_slow_get( $room_id ) {
	$all = (array) get_option( 'myc_slow', array() );
	return (int) ( $all[ (int) $room_id ] ?? 0 );
}

/** Platí pomalý režim pre $uid? (správca webu, zakladateľ a moderátori kanála nie; hosť má vlastný limit) */
function myc_slow_for( $room, $uid ) {
	$sec = myc_slow_get( $room['id'] );
	if ( ! $sec || ! $uid || user_can( $uid, 'manage_options' ) ) {
		return 0;
	}
	if ( 'room' !== $room['kind'] && in_array( myc_role( $room, $uid ), array( 'owner', 'mod' ), true ) ) {
		return 0;
	}
	return $sec;
}

/** Koľko sekúnd ešte musí $uid počkať. */
function myc_slow_wait( $room, $uid ) {
	$sec = myc_slow_for( $room, $uid );
	if ( ! $sec ) {
		return 0;
	}
	$last = (int) get_transient( 'myc_sl_' . (int) $room['id'] . '_' . (int) $uid );
	return max( 0, $last + $sec - time() );
}

function myc_slow_mark( $room, $uid ) {
	$sec = myc_slow_for( $room, $uid );
	if ( $sec ) {
		set_transient( 'myc_sl_' . (int) $room['id'] . '_' . (int) $uid, time(), $sec + 5 );
	}
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/slow', array( 'methods' => 'POST', 'callback' => 'myc_rest_slow', 'permission_callback' => 'is_user_logged_in' ) );
} );

function myc_rest_slow( WP_REST_Request $req ) {
	$uid  = get_current_user_id();
	$room = myc_room( (int) $req['id'] );
	$ok   = $room && ( current_user_can( 'manage_options' ) || ( 'channel' === $room['kind'] && 'owner' === myc_role( $room, $uid ) ) );
	if ( ! $ok ) {
		return myc_err( 'myc_role', 'Pomalý režim mení zakladateľ kanála alebo správca.', 403 );
	}
	$sec = (int) $req->get_param( 'sec' );
	if ( ! in_array( $sec, myc_slow_options(), true ) ) {
		$sec = 0;
	}
	$all = (array) get_option( 'myc_slow', array() );
	if ( $sec ) {
		$all[ (int) $room['id'] ] = $sec;
	} else {
		unset( $all[ (int) $room['id'] ] );
	}
	update_option( 'myc_slow', $all, false );
	if ( 'channel' === $room['kind'] ) {
		myc_modlog( $room['id'], $uid, 'slow_set', 0, $sec ? $sec . ' s' : 'vypnutý' );
	}
	myc_bump();
	return rest_ensure_response( array( 'ok' => true, 'slow' => $sec ) );
}

/* Predvolene zapnutý pomalý režim 30 s v Politike, Konšpiráciách a Hoaxoch (raz). */
add_action( 'init', function () {
	if ( get_option( 'myc_slow_v1' ) ) {
		return;
	}
	update_option( 'myc_slow_v1', 1, false );
	global $wpdb;
	$all = (array) get_option( 'myc_slow', array() );
	foreach ( array( 'politika', 'konspiracie', 'hoaxy' ) as $slug ) {
		$id = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . " WHERE slug = %s AND kind = 'room'", $slug ) ); // phpcs:ignore
		if ( $id && ! isset( $all[ $id ] ) ) {
			$all[ $id ] = 30;
		}
	}
	update_option( 'myc_slow', $all, false );
}, 30 );

/* Pravidlá verejných miestností (0.79.0): pripravené texty pre debatné miestnosti Spoločnosti (raz, povinný súhlas). */
add_action( 'init', function () {
	if ( get_option( 'myc_rules_rooms_v1' ) ) {
		return;
	}
	update_option( 'myc_rules_rooms_v1', 1, false );
	global $wpdb;
	$base = array(
		'Správaj sa slušne: kritizuj názory, nie ľudí. Bez nadávok, urážok a vyhrážok.',
		'Žiadna nenávisť voči skupinám ľudí (národnosť, náboženstvo, pohlavie, orientácia, zdravie).',
		'Bez spamu, reklamy a opakovania tej istej správy.',
		'Nezverejňuj súkromné údaje iných ľudí (adresy, telefóny, fotky bez súhlasu).',
		'Porušenie pravidiel môže správca zmazať a autora dočasne alebo natrvalo zablokovať.',
	);
	$extra = array(
		'politika'    => array( 'Píš k politike a verejným veciam; tvrdenia o faktoch podlož zdrojom (odkazom).', 'Žiadna volebná agitácia ani výzvy na násilie.' ),
		'konspiracie' => array( 'Teórie môžeš rozoberať, ale jasne odlíš, čo je overený fakt a čo domnienka.', 'Kto tvrdí, dokazuje: pri faktoch pridaj zdroj. Zosmiešňovanie ľudí za otázky nie je povolené.' ),
		'hoaxy'       => array( 'Sem patrí overovanie podozrivých správ – pridaj odkaz alebo snímku a čo ti na nej nesedí.', 'Hoax nezdieľaj ďalej mimo chatu; pri overení uveď zdroj (napr. Demagóg, AFP Fakty, Infosecurity).' ),
		'podvody'     => array( 'Varuj pred podvodmi, ale nezverejňuj celé čísla účtov, kariet ani heslá – ani svoje, ani cudzie.', 'Na podozrivé odkazy neklikaj; zdieľaj ich len ako text a s upozornením.' ),
	);
	$all = (array) get_option( 'myc_rules', array() );
	foreach ( $extra as $slug => $add ) {
		$id = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . " WHERE slug = %s AND kind = 'room'", $slug ) ); // phpcs:ignore
		if ( $id && empty( $all[ $id ]['list'] ) ) {
			$all[ $id ] = array( 'on' => 1, 'list' => array_merge( $add, $base ), 'ver' => time() );
		}
	}
	update_option( 'myc_rules', $all, false );
}, 31 );

/* Pravidlá pre Investovanie a krypto (0.88.1, raz; ak už miestnosť pravidlá má, nemení ich). */
add_action( 'init', function () {
	if ( get_option( 'myc_rules_rooms_v2' ) ) {
		return;
	}
	update_option( 'myc_rules_rooms_v2', 1, false );
	global $wpdb;
	$id = (int) $wpdb->get_var( "SELECT id FROM " . myc_t( 'rooms' ) . " WHERE slug = 'investovanie' AND kind = 'room'" ); // phpcs:ignore
	$all = (array) get_option( 'myc_rules', array() );
	if ( ! $id || ! empty( $all[ $id ]['list'] ) ) {
		return;
	}
	$all[ $id ] = array(
		'on'   => 1,
		'list' => array(
			'Nič tu nie je investičné poradenstvo. Píš svoj názor a skúsenosť, nie „kúp/predaj“ ako istotu. Za svoje rozhodnutia zodpovedá každý sám.',
			'Nikdy nezverejňuj čísla účtov, kariet, IBAN, heslá, prístupové kódy, súkromné kľúče ani obnovovacie (seed) frázy peňaženiek – ani svoje, ani cudzie.',
			'Nikto z chatu ťa nemá čo žiadať o kľúče, heslá alebo poslanie peňazí. Kto o to žiada, nahlás ho.',
			'Zakázané: „zaručené“ zisky, pyramídy, signálové a VIP skupiny, ponuky spravovať cudzie peniaze, dohody na umelé zdvíhanie ceny (pump & dump) a odkazy s províziou (referral).',
			'Správaj sa slušne: kritizuj názory, nie ľudí. Bez nadávok, urážok, spamu a reklamy.',
			'Porušenie pravidiel môže správca zmazať a autora dočasne alebo natrvalo zablokovať.',
		),
		'ver'  => time(),
	);
	update_option( 'myc_rules', $all, false );
	myc_bump();
}, 32 );

/* ------------------------------------------------------------------ len text (0.94.0, Robo 20. 11. 2026) */
/* Úroveň pre miestnosť: 0 = všetko, 1 = bez príloh, GIF-ov a nálepiek, 2 = len písaný text (ani odkazy). Voľba myc_textonly {id: úroveň}. */

function myc_txo_get( $room_id ) {
	$all = (array) get_option( 'myc_textonly', array() );
	return (int) ( $all[ (int) $room_id ] ?? 0 );
}

/** Platí obmedzenie pre $uid? (správca webu, zakladateľ a moderátori kanála nie) */
function myc_txo_for( $room, $uid ) {
	$l = myc_txo_get( $room['id'] );
	if ( ! $l || ( $uid && user_can( $uid, 'manage_options' ) ) ) {
		return 0;
	}
	if ( $uid && 'room' !== $room['kind'] && in_array( myc_role( $room, $uid ), array( 'owner', 'mod' ), true ) ) {
		return 0;
	}
	return $l;
}

/** Kontrola pred odoslaním: vráti WP_Error alebo null. */
function myc_txo_check( $room, $uid, $text, $files, $e2e ) {
	$l = myc_txo_for( $room, $uid );
	if ( ! $l ) {
		return null;
	}
	$t     = (string) $text;
	$media = '~(https?://\S*(klipy\.com|/uploads/my-storage/)\S*|https?://\S+\.(gif|png|jpe?g|webp|avif|svg|mp4|webm|mov|mp3|ogg|wav|m4a|pdf|zip)(\?\S*)?)~i';
	if ( ! empty( $files ) || ( ! $e2e && preg_match( $media, $t ) ) ) {
		return new WP_Error( 'myc_textonly', '📝 V tejto miestnosti sú len písané správy – prílohy, obrázky, GIF-y a nálepky sú vypnuté.', array( 'status' => 403 ) );
	}
	if ( $l >= 2 && ! $e2e && preg_match( '~(https?://|www\.)\S+~i', $t ) ) {
		return new WP_Error( 'myc_textonly', '📝 V tejto miestnosti je len písaný text – bez odkazov, príloh a GIF-ov.', array( 'status' => 403 ) );
	}
	return null;
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/rooms/(?P<id>\d+)/textonly', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $req ) {
			$uid  = get_current_user_id();
			$room = myc_room( (int) $req['id'] );
			$ok   = $room && ( current_user_can( 'manage_options' ) || ( 'channel' === $room['kind'] && 'owner' === myc_role( $room, $uid ) ) );
			if ( ! $ok ) {
				return myc_err( 'myc_role', 'Toto mení zakladateľ kanála alebo správca.', 403 );
			}
			$l   = max( 0, min( 2, (int) $req->get_param( 'lvl' ) ) );
			$all = (array) get_option( 'myc_textonly', array() );
			if ( $l ) {
				$all[ (int) $room['id'] ] = $l;
			} else {
				unset( $all[ (int) $room['id'] ] );
			}
			update_option( 'myc_textonly', $all, false );
			myc_bump();
			return rest_ensure_response( array( 'ok' => true, 'lvl' => $l ) );
		},
	) );
} );

/* Vtip dňa: predvolene len písaný text (raz). */
add_action( 'init', function () {
	if ( get_option( 'myc_txo_v1' ) || ! function_exists( 'myc_joke_room_id' ) ) {
		return;
	}
	$id = myc_joke_room_id();
	if ( ! $id ) {
		return;
	}
	update_option( 'myc_txo_v1', 1, false );
	$all        = (array) get_option( 'myc_textonly', array() );
	$all[ $id ] = 2;
	update_option( 'myc_textonly', $all, false );
}, 36 );
