<?php
/** My Chat: nastavenia a pomocné funkcie (meno, stlmenie, filter slov). */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_settings() {
	$s = get_option( 'myc_settings' );
	if ( is_array( $s ) && ! get_option( 'myc_gd0' ) ) { // 0.69.11: denný limit hostí vypnutý (raz)
		$s['guest_day'] = 0;
		update_option( 'myc_settings', $s );
		update_option( 'myc_gd0', 1 );
	}
	return wp_parse_args( is_array( $s ) ? $s : array(), array(
		'bubble' => 1, // bublina na webe
		'rate'   => 3, // (staré) sekúnd medzi správami, už sa nepoužíva
		'maxlen' => 500, // (staré) znakov
		'per_min'   => 10, // najviac správ za minútu (každý)
		'max_words' => 500, // najdlhšia správa v slovách
		'guests'    => 1, // hostia (neprihlásení) môžu písať s prezývkou
		'guest_day' => 0, // hosť najviac správ za deň (0 = bez obmedzenia)
		'voice_max' => 10, // hlasové kanály: najviac ľudí v jednom hovore
		'words'  => '', // zakázané slová (jedno na riadok), nahradia sa hviezdičkami
	) );
}

/** Meno v chate: vlastné meno z nastavení chatu, inak prezývka z My Snookera, inak zobrazované meno. */
function myc_name( $id ) {
	if ( function_exists( 'myc_prefs' ) ) {
		$n = myc_prefs( $id )['nick'];
		if ( '' !== $n ) {
			return $n;
		}
	}
	if ( function_exists( 'mysn_name' ) ) {
		return mysn_name( $id );
	}
	$u = get_userdata( (int) $id );
	return $u ? $u->display_name : 'Používateľ';
}

/** Stlmený alebo zablokovaný: vráti text dôvodu, inak prázdne. */
function myc_blocked( $uid ) {
	if ( function_exists( 'myc_ban_user' ) ) {
		return myc_ban_text( myc_ban_user( $uid ) ); // 0.97.0: s dôvodom a časom, prepadnutý zákaz sa zruší
	}
	if ( get_user_meta( $uid, 'myc_ban', true ) ) {
		return 'Písanie v chate máš zablokované.';
	}
	$m = (int) get_user_meta( $uid, 'myc_mute', true );
	if ( $m > time() ) {
		return 'Písanie v chate máš dočasne stlmené (do ' . wp_date( 'j. n. H:i', $m ) . ').';
	}
	return '';
}

function myc_filter( $text ) {
	$words = array_filter( array_map( 'trim', preg_split( '/\r?\n/', (string) myc_settings()['words'] ) ) );
	foreach ( $words as $w ) {
		$text = preg_replace( '/' . preg_quote( $w, '/' ) . '/iu', str_repeat( '*', max( 3, mb_strlen( $w ) ) ), $text );
	}
	return $text;
}

/** Počet slov v správe (oddelené medzerami). */
function myc_words( $text ) {
	$w = preg_split( '/\s+/u', trim( (string) $text ), -1, PREG_SPLIT_NO_EMPTY );
	return is_array( $w ) ? count( $w ) : 0;
}

/** Odtlačok IP adresy (samotná adresa sa neukladá). */
function myc_ip_hash() {
	$ip = isset( $_SERVER['REMOTE_ADDR'] ) ? (string) $_SERVER['REMOTE_ADDR'] : '';
	return substr( hash_hmac( 'sha256', $ip, wp_salt( 'nonce' ) ), 0, 16 );
}

/** Kľúč hosťa: gid.podpis (podpisuje web, nedá sa vymyslieť). */
function myc_guest_token( $gid ) {
	return $gid . '.' . substr( hash_hmac( 'sha256', 'myc-guest-' . $gid, wp_salt( 'auth' ) ), 0, 24 );
}

/** Hosť podľa hlavičky X-MyChat-Guest (alebo null). */
function myc_guest_from_request( $req ) {
	global $wpdb;
	$tok = (string) $req->get_header( 'x_mychat_guest' );
	if ( ! preg_match( '/^([a-f0-9]{16})\.[a-f0-9]{24}$/', $tok, $m ) || ! hash_equals( myc_guest_token( $m[1] ), $tok ) ) {
		return null;
	}
	return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE gid = %s', $m[1] ), ARRAY_A );
}

/** Je prezývka voľná (nie je to meno registrovaného používateľa)? */
function myc_nick_free( $nick ) {
	global $wpdb;
	$n = mb_strtolower( trim( $nick ) );
	if ( $wpdb->get_var( $wpdb->prepare( "SELECT ID FROM {$wpdb->users} WHERE LOWER(display_name) = %s OR LOWER(user_login) = %s OR LOWER(user_nicename) = %s LIMIT 1", $n, $n, $n ) ) ) {
		return false;
	}
	if ( $wpdb->get_var( $wpdb->prepare( "SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'myc_nick' AND LOWER(meta_value) = %s LIMIT 1", $n ) ) ) {
		return false;
	}
	if ( $wpdb->get_var( $wpdb->prepare( "SELECT user_id FROM {$wpdb->usermeta} WHERE meta_key = 'mysn_player' AND LOWER(meta_value) LIKE %s LIMIT 1", '%"nick";s:%:"' . $wpdb->esc_like( $n ) . '"%' ) ) ) {
		return false;
	}
	return ! in_array( $n, array( 'admin', 'administrator', 'hedlajner', 'moderator', 'správca', 'spravca', 'robo', 'system' ), true );
}

function myc_login_url() {
	$back = home_url( add_query_arg( array() ) );
	$url  = function_exists( 'my_users_login_page_url' ) ? my_users_login_page_url( array( 'redirect_to' => rawurlencode( $back ) ) ) : wp_login_url( $back );
	return (string) apply_filters( 'myc_login_url', $url, $back ); // 1.0.31: nadstavba môže mať vlastné prihlásenie (napr. /moj-ucet/)
}
