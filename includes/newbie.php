<?php
/**
 * My Chat: privítanie nováčika (0.86.0).
 * - Keď nový účet (registrovaný po zapnutí funkcie, najviac pred 14 dňami) prvý raz otvorí chat,
 *   v miestnosti Hlavná sa objaví správa „👋 Nový v chate: Meno“ (od 1.0.19 bez „– privítajte ho!“, od 1.0.18 bez 🌱; hráč My Snooker: „🎱 Nový hráč My Snooker: …“) od asistenta Hedlajner
 *   (inak od prvého správcu webu). Pri nej je tlačidlo Zamávať (= reakcia 👋); nováčik dostane upozornenie.
 * - 🌱 pri mene 7 dní od registrácie (myc_user_look → nw).
 * Voľby: myc_newbie_since (od kedy), myc_welcome_msgs (id správy → id nováčika, posledných 300).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_WELCOME_PREFIX = '👋 Nový v chate: ';
const MYC_WELCOME_PREFIX_SNK = '🎱 Nový hráč My Snooker: '; // 1.0.16 (predtým „Hráč My Snooker prišiel do chatu“ – prišiel do hry, nie do chatu)
const MYC_WELCOME_PREFIX_TRN = '🚂 Nový rušňovodič My Trains: '; // 1.0.76: účet založený v hre My Trains
const MYC_WELCOME_PREFIX_SNK_OLD = '🎱 Hráč My Snooker prišiel do chatu: ';

/**
 * Hráč My Snooker? (1.0.5) Účet registrovaný v hre (my_users_reg_site = snooker),
 * pri starších účtoch bez záznamu podľa toho, či má v hre odohratú partiu alebo skóre.
 */
function myc_is_snooker_player( $uid ) {
	global $wpdb;
	$uid = (int) $uid;
	if ( ! $uid ) {
		return false;
	}
	$src = function_exists( 'my_users_reg_site' ) ? my_users_reg_site( $uid ) : '';
	if ( 'snooker' === $src ) {
		return true;
	}
	if ( ! function_exists( 'mysn_table' ) ) {
		return false;
	}
	static $c = array();
	if ( ! isset( $c[ $uid ] ) ) {
		$wpdb->suppress_errors( true );
		// 1.0.8: aj kto hru len otvoril (uvítanie hry, návod, skúsenosti, profil hráča, ELO)
		$c[ $uid ] = (bool) $wpdb->get_var( $wpdb->prepare( "SELECT 1 FROM $wpdb->usermeta WHERE user_id = %d AND meta_key IN ('mysn_welcomed','mysn_tut','mysn_xp','mysn_player','mysn_elo') LIMIT 1", $uid ) ) // phpcs:ignore
			|| (bool) $wpdb->get_var( $wpdb->prepare( 'SELECT 1 FROM ' . mysn_table( 'matches' ) . ' WHERE p1 = %d OR p2 = %d LIMIT 1', $uid, $uid ) )
			|| (bool) $wpdb->get_var( $wpdb->prepare( 'SELECT 1 FROM ' . mysn_table( 'scores' ) . ' WHERE user_id = %d LIMIT 1', $uid ) );
		$wpdb->suppress_errors( false );
	}
	return $c[ $uid ];
}

function myc_newbie_since() {
	$t = (int) get_option( 'myc_newbie_since' );
	if ( ! $t ) {
		$t = time();
		update_option( 'myc_newbie_since', $t, false );
	}
	return $t;
}
add_action( 'init', 'myc_newbie_since', 35 );

/** Registrovaný pred menej ako $days dňami? */
function myc_is_newbie( $uid, $days = 7 ) {
	$u = $uid ? get_userdata( (int) $uid ) : null;
	if ( ! $u ) {
		return false;
	}
	$reg = strtotime( $u->user_registered . ' UTC' );
	return $reg && $reg > time() - $days * DAY_IN_SECONDS;
}

function myc_welcome_map() {
	return (array) get_option( 'myc_welcome_msgs', array() );
}

/** Prvé otvorenie chatu novým účtom: privítanie v Hlavnej (raz). Volá myc_rest_poll. */
function myc_newbie_hello( $me ) {
	global $wpdb;
	if ( ! $me || get_user_meta( $me, 'myc_hello', true ) ) {
		return;
	}
	update_user_meta( $me, 'myc_hello', time() );
	$u = get_userdata( $me );
	if ( ! $u ) {
		return;
	}
	$reg = strtotime( $u->user_registered . ' UTC' );
	if ( $reg < myc_newbie_since() || $reg < time() - 14 * DAY_IN_SECONDS ) {
		return; // starší účet: bez ohlásenia
	}
	$rid = (int) $wpdb->get_var( "SELECT id FROM " . myc_t( 'rooms' ) . " WHERE slug = 'hlavna' AND kind = 'room' AND active = 1" ); // phpcs:ignore
	$by  = function_exists( 'myc_topic_author' ) ? myc_topic_author() : 0;
	if ( ! $rid || ! $by || $by === $me ) {
		return;
	}
	$name = myc_name( $me );
	$src  = function_exists( 'my_users_reg_site' ) ? my_users_reg_site( $me ) : '';
	$trn  = 'trains' === $src;
	$snk  = 'snooker' === ( function_exists( 'my_users_reg_site' ) ? my_users_reg_site( $me ) : '' ) || myc_is_snooker_player( $me );
	$text = ( $trn ? MYC_WELCOME_PREFIX_TRN : ( $snk ? MYC_WELCOME_PREFIX_SNK : MYC_WELCOME_PREFIX ) ) . $name; // 1.0.19: bez „– privítajte ho!“ · 1.0.18: bez 🌱 · 1.0.5: hráč My Snooker má vlastný text
	$wpdb->insert( myc_t( 'messages' ), array( 'room_id' => $rid, 'user_id' => $by, 'guest' => '', 'nick' => '', 'body' => myc_encrypt( $text ), 'created' => time(), 'e2e' => 0, 'exp' => 0, 'reply_to' => 0 ) );
	$id = (int) $wpdb->insert_id;
	if ( ! $id ) {
		return;
	}
	$map        = myc_welcome_map();
	$map[ $id ] = $me;
	if ( count( $map ) > 300 ) {
		$map = array_slice( $map, -300, null, true );
	}
	update_option( 'myc_welcome_msgs', $map, true );
	myc_bump();
}

/* Zamávanie (reakcia 👋 na privítanie): nováčik dostane upozornenie ako pri @zmienke. */
add_action( 'myc_rx_added', function ( $m, $rm, $me, $e ) {
	if ( 0 !== strpos( $e, '👋' ) ) {
		return;
	}
	$map = myc_welcome_map();
	$to  = (int) ( $map[ (int) $m['id'] ] ?? 0 );
	if ( ! $to || $to === (int) $me || ! function_exists( 'myc_men_store' ) ) {
		return;
	}
	myc_men_store( (int) $m['id'], $rm, (int) $me, '@' . myc_name( $to ) . ' 👋', false, array( $to ) ); // mieri na privítanie; text musí obsahovať @meno
}, 10, 4 );

/* ------------------------------------------------------------------ ochrana pred spamom nováčikov (0.87.0) */

const MYC_NEWBIE_GUARD_H   = 24; // koľko hodín po registrácii platí
const MYC_NEWBIE_GUARD_GAP = 10; // najviac 1 správa za toľko sekúnd

/** Do kedy platí ochrana pre $uid (0 = neplatí: starší účet alebo správca). */
function myc_newbie_guard_until( $uid ) {
	$u = $uid ? get_userdata( (int) $uid ) : null;
	if ( ! $u || user_can( $u, 'manage_options' ) || user_can( $u, 'edit_others_posts' ) ) {
		return 0;
	}
	$until = strtotime( $u->user_registered . ' UTC' ) + MYC_NEWBIE_GUARD_H * HOUR_IN_SECONDS;
	return $until > time() ? $until : 0;
}

/**
 * Kontrola pred odoslaním: prvých 24 h bez odkazov mimo hedlajner.sk (a GIF-ov KLIPY)
 * a najviac jedna správa za 10 s. Vráti WP_Error alebo null.
 */
function myc_newbie_guard( $uid, $text, $e2e ) {
	$until = myc_newbie_guard_until( $uid );
	if ( ! $until ) {
		return null;
	}
	$left = max( 1, (int) ceil( ( $until - time() ) / HOUR_IN_SECONDS ) );
	if ( ! $e2e && preg_match_all( '~(?:https?://|www\.)([a-z0-9.-]+)~i', (string) $text, $mm ) ) {
		foreach ( $mm[1] as $host ) {
			$host = strtolower( $host );
			if ( ! preg_match( '~(^|\.)(hedlajner\.sk|klipy\.com)$~', $host ) ) {
				return new WP_Error( 'myc_newbie', '🌱 Prvých 24 hodín po registrácii nemôžeš posielať odkazy na iné weby (ochrana pred spamom). Odkazy na hedlajner.sk, obrázky a GIF-y môžeš. Ešte približne ' . $left . ' h.', array( 'status' => 403 ) );
			}
		}
	}
	$k    = 'myc_nbg_' . (int) $uid;
	$last = (int) get_transient( $k );
	if ( $last && time() - $last < MYC_NEWBIE_GUARD_GAP ) {
		$w = MYC_NEWBIE_GUARD_GAP - ( time() - $last );
		return new WP_Error( 'myc_slow', '🌱 Prvých 24 hodín môžeš poslať jednu správu za ' . MYC_NEWBIE_GUARD_GAP . ' s. Ďalšiu o ' . $w . ' s.', array( 'status' => 429, 'wait' => $w ) );
	}
	set_transient( $k, time(), MYC_NEWBIE_GUARD_GAP + 5 );
	return null;
}

/* 1.0.5: už poslané privítania hráčov My Snooker (posledných 300) dostanú text 🎱 Hráč My Snooker prišiel do chatu. Raz. */
add_action( 'init', function () {
	global $wpdb;
	if ( get_option( 'myc_welcome_snk_v5' ) ) {
		return;
	}
	update_option( 'myc_welcome_snk_v5', time(), false ); // v5 (1.0.19): aj bez „– privítajte ho!“ // v3 (1.0.16): „🎱 Nový hráč My Snooker: …“; v4 (1.0.18): bez 🌱 na konci
	$now = time();
	foreach ( myc_welcome_map() as $mid => $uid ) {
		$b  = $wpdb->get_var( $wpdb->prepare( 'SELECT body FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $mid ) ); // phpcs:ignore
		$t  = null === $b ? '' : (string) myc_decrypt( $b );
		$t0 = $t;
		if ( myc_is_snooker_player( $uid ) ) {
			if ( 0 === strpos( $t, MYC_WELCOME_PREFIX_SNK_OLD ) ) {
				$t = MYC_WELCOME_PREFIX_SNK . substr( $t, strlen( MYC_WELCOME_PREFIX_SNK_OLD ) );
			} elseif ( 0 === strpos( $t, MYC_WELCOME_PREFIX ) ) {
				$t = MYC_WELCOME_PREFIX_SNK . substr( $t, strlen( MYC_WELCOME_PREFIX ) );
			}
		}
		$t = preg_replace( '/\s*🌱\s*$/u', '', $t );
		$t = preg_replace( '/\s*[–-]\s*privítajte ho!\s*$/u', '', $t );
		if ( '' === $t || $t === $t0 ) {
			continue;
		}
		$wpdb->update( myc_t( 'messages' ), array( 'body' => myc_encrypt( $t ) ), array( 'id' => (int) $mid ) );
		if ( function_exists( 'myc_mark_edit' ) ) {
			myc_mark_edit( (int) $mid, $now );
		}
	}
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 60 );
