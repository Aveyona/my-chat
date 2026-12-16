<?php
/**
 * Vlastné smajlíky: prihlásení si ich vyrobia vo Výrobni (skladačka z častí alebo vlastný obrázok), používajú ich
 * všetci ako :nazov: v správe. Obrázok sa na serveri vždy znovu uloží ako PNG 160 × 160 (GD), nič iné sa neuloží.
 * Súbory: uploads/my-chat-media/emoji/, tabuľka {prefix}myc_emoji.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_EMOJI_SIZE = 160;

function myc_emoji_table() {
	global $wpdb;
	return $wpdb->prefix . 'myc_emoji';
}

add_action( 'plugins_loaded', function () {
	if ( '1' === get_option( 'myc_emoji_db' ) ) {
		return;
	}
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	dbDelta( 'CREATE TABLE ' . myc_emoji_table() . " (
  id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  code varchar(32) NOT NULL DEFAULT '',
  user_id bigint(20) unsigned NOT NULL DEFAULT 0,
  file varchar(120) NOT NULL DEFAULT '',
  created int(10) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY  (id),
  UNIQUE KEY code (code),
  KEY user_id (user_id)
) " . $wpdb->get_charset_collate() . ';' );
	update_option( 'myc_emoji_db', '1', false );
} );

function myc_emoji_dir() {
	$u = wp_upload_dir();
	return array( $u['basedir'] . '/my-chat-media/emoji', $u['baseurl'] . '/my-chat-media/emoji' );
}

/** Zoznam pre klienta: [ {id, c: kód, u: url, by: meno, mine: bool} ]. */
function myc_emoji_list() {
	global $wpdb;
	$l = wp_cache_get( 'myc_emoji_list', 'my-chat' );
	if ( false === $l ) {
		$l = (array) $wpdb->get_results( 'SELECT id, code, user_id, file FROM ' . myc_emoji_table() . ' ORDER BY id DESC LIMIT 1000', ARRAY_A ); // phpcs:ignore
		wp_cache_set( 'myc_emoji_list', $l, 'my-chat', 300 );
	}
	$url = myc_emoji_dir()[1];
	$me  = get_current_user_id();
	return array_map( function ( $r ) use ( $url, $me ) {
		return array( 'id' => (int) $r['id'], 'c' => $r['code'], 'u' => $url . '/' . $r['file'], 'by' => myc_name( (int) $r['user_id'] ), 'mine' => $me && (int) $r['user_id'] === $me );
	}, $l );
}

/** Kód smajlíka: malé písmená bez diakritiky, číslice a podčiarkovník, 2 – 24 znakov. */
function myc_emoji_code( $s ) {
	$s = strtolower( remove_accents( trim( (string) $s, " \t:" ) ) );
	$s = trim( preg_replace( '/[^a-z0-9]+/', '_', $s ), '_' );
	return preg_match( '/^[a-z0-9_]{2,24}$/', $s ) ? $s : '';
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/emoji', array(
		array(
			'methods'             => 'GET',
			'callback'            => function () {
				return array( 'emoji' => myc_emoji_list() );
			},
			'permission_callback' => '__return_true',
		),
		array(
			'methods'             => 'POST',
			'callback'            => 'myc_rest_emoji_add',
			'permission_callback' => 'is_user_logged_in',
		),
	) );
	register_rest_route( 'my-chat/v1', '/emoji/(?P<id>\d+)', array(
		'methods'             => 'DELETE',
		'callback'            => 'myc_rest_emoji_del',
		'permission_callback' => 'is_user_logged_in',
	) );
} );

function myc_rest_emoji_add( WP_REST_Request $req ) {
	global $wpdb;
	$me   = get_current_user_id();
	$code = myc_emoji_code( $req->get_param( 'code' ) );
	if ( '' === $code ) {
		return new WP_Error( 'myc_emoji', 'Názov: 2 až 24 písmen alebo číslic (napr. moj_usmev).', array( 'status' => 400 ) );
	}
	if ( $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_emoji_table() . ' WHERE code = %s', $code ) ) ) { // phpcs:ignore
		return new WP_Error( 'myc_emoji', 'Smajlík :' . $code . ': už existuje, vyber iný názov.', array( 'status' => 409 ) );
	}
	if ( ! current_user_can( 'manage_options' ) ) {
		$mine = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_emoji_table() . ' WHERE user_id = %d', $me ) ); // phpcs:ignore
		$day  = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_emoji_table() . ' WHERE user_id = %d AND created > %d', $me, time() - DAY_IN_SECONDS ) ); // phpcs:ignore
		if ( $mine >= 50 || $day >= 15 ) {
			return new WP_Error( 'myc_emoji', $mine >= 50 ? 'Máš už 50 vlastných smajlíkov, niektorý zmaž.' : 'Dnes si vyrobil dosť smajlíkov, ďalšie zajtra.', array( 'status' => 429 ) );
		}
	}
	$png = (string) $req->get_param( 'png' );
	if ( ! preg_match( '#^data:image/png;base64,([A-Za-z0-9+/=]+)$#', $png, $m ) || strlen( $m[1] ) > 700000 ) {
		return new WP_Error( 'myc_emoji', 'Obrázok smajlíka chýba alebo je príliš veľký.', array( 'status' => 400 ) );
	}
	$bin = base64_decode( $m[1], true );
	$inf = $bin ? @getimagesizefromstring( $bin ) : false; // phpcs:ignore
	if ( ! $inf || IMAGETYPE_PNG !== $inf[2] || ! function_exists( 'imagecreatefromstring' ) ) {
		return new WP_Error( 'myc_emoji', 'Neplatný obrázok.', array( 'status' => 400 ) );
	}
	$src = @imagecreatefromstring( $bin ); // phpcs:ignore
	if ( ! $src ) {
		return new WP_Error( 'myc_emoji', 'Neplatný obrázok.', array( 'status' => 400 ) );
	}
	$n   = MYC_EMOJI_SIZE;
	$dst = imagecreatetruecolor( $n, $n );
	imagealphablending( $dst, false );
	imagesavealpha( $dst, true );
	imagefill( $dst, 0, 0, imagecolorallocatealpha( $dst, 0, 0, 0, 127 ) );
	imagecopyresampled( $dst, $src, 0, 0, 0, 0, $n, $n, imagesx( $src ), imagesy( $src ) );
	list( $dir ) = myc_emoji_dir();
	wp_mkdir_p( $dir );
	$file = $code . '-' . wp_generate_password( 6, false ) . '.png';
	$ok   = imagepng( $dst, $dir . '/' . $file, 9 );
	imagedestroy( $src );
	imagedestroy( $dst );
	if ( ! $ok ) {
		return new WP_Error( 'myc_emoji', 'Smajlíka sa nepodarilo uložiť.', array( 'status' => 500 ) );
	}
	$wpdb->insert( myc_emoji_table(), array( 'code' => $code, 'user_id' => $me, 'file' => $file, 'created' => time() ) );
	wp_cache_delete( 'myc_emoji_list', 'my-chat' );
	return array( 'ok' => true, 'code' => $code, 'emoji' => myc_emoji_list() );
}

function myc_rest_emoji_del( WP_REST_Request $req ) {
	global $wpdb;
	$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_emoji_table() . ' WHERE id = %d', (int) $req['id'] ), ARRAY_A ); // phpcs:ignore
	if ( ! $r ) {
		return new WP_Error( 'myc_emoji', 'Smajlík neexistuje.', array( 'status' => 404 ) );
	}
	if ( (int) $r['user_id'] !== get_current_user_id() && ! current_user_can( 'manage_options' ) ) {
		return new WP_Error( 'myc_emoji', 'Zmazať môže len autor alebo správca.', array( 'status' => 403 ) );
	}
	$wpdb->delete( myc_emoji_table(), array( 'id' => (int) $r['id'] ) );
	$f = myc_emoji_dir()[0] . '/' . basename( $r['file'] );
	if ( file_exists( $f ) ) {
		wp_delete_file( $f );
	}
	wp_cache_delete( 'myc_emoji_list', 'my-chat' );
	return array( 'ok' => true, 'emoji' => myc_emoji_list() );
}

/* ---------------------------------------------------------------- Reakcie: smajlík na správu */

function myc_rx_table() {
	global $wpdb;
	return $wpdb->prefix . 'myc_reactions';
}

add_action( 'plugins_loaded', function () {
	if ( '1' === get_option( 'myc_rx_db' ) ) {
		return;
	}
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	dbDelta( 'CREATE TABLE ' . myc_rx_table() . " (
  id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  msg_id bigint(20) unsigned NOT NULL DEFAULT 0,
  user_id bigint(20) unsigned NOT NULL DEFAULT 0,
  emoji varchar(40) NOT NULL DEFAULT '',
  created int(10) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY  (id),
  UNIQUE KEY one (msg_id,user_id,emoji),
  KEY msg_id (msg_id)
) " . $wpdb->get_charset_collate() . ';' );
	update_option( 'myc_rx_db', '1', false );
} );

/** Reakcie na správu pre klienta: [ {e, n, mine, who} ] v poradí prvého použitia. */
function myc_rx_out( $msg_id, $me ) {
	global $wpdb;
	if ( '1' !== get_option( 'myc_rx_db' ) ) {
		return array();
	}
	$rows = (array) $wpdb->get_results( $wpdb->prepare( 'SELECT emoji, user_id FROM ' . myc_rx_table() . ' WHERE msg_id = %d ORDER BY id ASC', $msg_id ), ARRAY_A ); // phpcs:ignore
	$out  = array();
	foreach ( $rows as $r ) {
		$e = $r['emoji'];
		if ( ! isset( $out[ $e ] ) ) {
			$out[ $e ] = array( 'e' => $e, 'n' => 0, 'mine' => false, 'who' => array() );
		}
		++$out[ $e ]['n'];
		$out[ $e ]['mine'] = $out[ $e ]['mine'] || ( $me && (int) $r['user_id'] === $me );
		if ( count( $out[ $e ]['who'] ) < 12 ) {
			$out[ $e ]['who'][] = myc_name( (int) $r['user_id'] );
		}
	}
	return array_values( $out );
}

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/messages/(?P<id>\d+)/react', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_react',
		'permission_callback' => 'is_user_logged_in',
	) );
} );

function myc_rest_react( WP_REST_Request $req ) {
	global $wpdb;
	$me = get_current_user_id();
	$m  = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $req['id'] ), ARRAY_A ); // phpcs:ignore
	$rm = $m ? myc_room( (int) $m['room_id'] ) : null;
	if ( ! $m || (int) ( $m['deleted'] ?? 0 ) || ! $rm || ! myc_can_read( $rm, $me ) ) {
		return new WP_Error( 'myc_rx', 'Správa neexistuje.', array( 'status' => 404 ) );
	}
	$e = trim( (string) $req->get_param( 'e' ) );
	if ( preg_match( '/^:([a-z0-9_]{2,24}):$/', $e, $c ) ) {
		if ( ! $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_emoji_table() . ' WHERE code = %s', $c[1] ) ) ) { // phpcs:ignore
			return new WP_Error( 'myc_rx', 'Taký smajlík nie je.', array( 'status' => 400 ) );
		}
	} elseif ( '' === $e || mb_strlen( $e ) > 16 || ! preg_match( '/^[\p{So}\p{Sk}\x{FE0F}\x{200D}\x{20E3}\x{1F3FB}-\x{1F3FF}\x{1F1E6}-\x{1F1FF}\x{E0020}-\x{E007F}#*0-9\x{2000}-\x{2BFF}\x{3030}\x{303D}\x{3297}\x{3299}]+$/u', $e ) || ! preg_match( '/[^\x00-\x7F]/', $e ) ) {
		return new WP_Error( 'myc_rx', 'Neplatný smajlík.', array( 'status' => 400 ) );
	}
	$t  = myc_rx_table();
	$ex = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $t WHERE msg_id = %d AND user_id = %d AND emoji = %s", $m['id'], $me, $e ) ); // phpcs:ignore
	if ( $ex ) {
		$wpdb->delete( $t, array( 'id' => $ex ) );
	} else {
		$mine  = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM $t WHERE msg_id = %d AND user_id = %d", $m['id'], $me ) ); // phpcs:ignore
		$kinds = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(DISTINCT emoji) FROM $t WHERE msg_id = %d", $m['id'] ) ); // phpcs:ignore
		if ( $mine >= 10 || $kinds >= 20 ) {
			return new WP_Error( 'myc_rx', 'Na túto správu už je smajlíkov dosť.', array( 'status' => 429 ) );
		}
		$wpdb->insert( $t, array( 'msg_id' => (int) $m['id'], 'user_id' => $me, 'emoji' => $e, 'created' => time() ) );
		myc_rx_notify( $m, $rm, $me, $e );
		do_action( 'myc_rx_added', $m, $rm, $me, $e ); // napr. zamávanie nováčikovi (newbie.php)
	}
	myc_mark_edit( (int) $m['id'], time() ); // ostatní dostanú správu znova (zoznam úprav v poll)
	return rest_ensure_response( myc_msg_out( $m, $me ) );
}

/** Upozornenie autorovi správy na reakciu (podľa nastavenia: len súkromné, všade, vypnuté), najviac raz za 10 min na správu. */
function myc_rx_notify( $m, $rm, $me, $e ) {
	$au = (int) $m['user_id'];
	if ( ! $au || $au === (int) $me || ! function_exists( 'myc_push_queue' ) || ! myc_can_read( $rm, $au ) ) {
		return;
	}
	$p = myc_prefs( $au );
	if ( 'off' === $p['rx_notify'] || ( 'dm' === $p['rx_notify'] && 'dm' !== $rm['kind'] ) || ( function_exists( 'myc_is_blocked_by' ) && myc_is_blocked_by( $au, $me ) ) || myc_ignored_by( $au, $me ) ) {
		return;
	}
	$k = 'myc_rxn_' . (int) $m['id'];
	if ( get_transient( $k ) ) {
		return;
	}
	set_transient( $k, 1, 10 * MINUTE_IN_SECONDS );
	$sm = false !== strpos( $e, ':' ) ? '😊' : $e;
	$tx = (int) $m['e2e'] ? '🔐 Šifrovaná správa' : wp_strip_all_tags( mb_substr( (string) ( myc_msg_out( $m, $au )['text'] ?? '' ), 0, 120 ) );
	myc_push_queue( $au, array( 'k' => 'rx', 'title' => $sm . ' ' . myc_name( $me ) . ' reagoval na tvoju správu', 'body' => $tx, 'url' => myc_push_url( $rm['id'] ), 'tag' => 'myc-rx-' . (int) $m['id'] ) );
}

add_action( 'myc_msg_deleted', function ( $id ) {
	global $wpdb;
	if ( '1' === get_option( 'myc_rx_db' ) ) {
		$wpdb->delete( myc_rx_table(), array( 'msg_id' => (int) $id ) );
	}
} );
