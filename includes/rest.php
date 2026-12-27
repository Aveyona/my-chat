<?php
/**
 * My Chat: REST my-chat/v1.
 * GET  poll      miestnosti s neprečítanými, kto je online, nové správy v otvorenej miestnosti (aj pre hostí, bez písania)
 * POST messages  nová správa (prihlásený, nestlmený, obmedzenie rýchlosti a dĺžky, filter slov)
 * POST report    nahlásenie správy
 * DELETE messages/{id}  zmazanie (admin)
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'rest_api_init', function () {
	$ns = 'my-chat/v1';
	register_rest_route( $ns, '/poll', array(
		'methods'             => 'GET',
		'callback'            => 'myc_rest_poll',
		'permission_callback' => '__return_true',
	) );
	register_rest_route( $ns, '/older', array(
		'methods'             => 'GET',
		'callback'            => 'myc_rest_older',
		'permission_callback' => '__return_true', // ako poll: hosť číta miestnosti pre hostí
	) );
	register_rest_route( $ns, '/messages', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_send',
		'permission_callback' => '__return_true', // prihlásený alebo hosť s kľúčom (kontrola v myc_rest_send)
	) );
	register_rest_route( $ns, '/guest', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_guest',
		'permission_callback' => '__return_true',
	) );
	register_rest_route( $ns, '/report', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_report',
		'permission_callback' => 'is_user_logged_in',
	) );
	register_rest_route( $ns, '/messages/(?P<id>\d+)', array(
		'methods'             => 'DELETE',
		'callback'            => 'myc_rest_delete',
		'permission_callback' => 'is_user_logged_in', // správca webu alebo zakladateľ a moderátor kanála (kontrola v myc_rest_delete)
	) );
	register_rest_route( $ns, '/messages/(?P<id>\d+)/edit', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_edit',
		'permission_callback' => 'is_user_logged_in', // len autor svojej správy (kontrola v myc_rest_edit)
	) );
	register_rest_route( $ns, '/messages/(?P<id>\d+)/expire', array(
		'methods'             => 'POST',
		'callback'            => 'myc_rest_expire',
		'permission_callback' => 'is_user_logged_in', // autor na svojej správe, správca webu na každej
	) );
} );

/** Časovač mazania správy: sekundy => popis (0 = nemazať). */
function myc_ttl_options() {
	return array(
		300                 => '5 minút',
		3600                => '1 hodina',
		DAY_IN_SECONDS      => '24 hodín',
		7 * DAY_IN_SECONDS  => '7 dní',
		30 * DAY_IN_SECONDS => '30 dní',
	);
}

/** Zmena času zmazania dá vedieť ostatným (poll vráti posledné zmeny). */
function myc_exp_changed( $id, $exp, $lock = 0 ) {
	$list               = (array) get_option( 'myc_exps', array() );
	$list[ (int) $id ] = array( (int) $exp, (int) $lock );
	if ( count( $list ) > 100 ) {
		$list = array_slice( $list, -100, null, true );
	}
	update_option( 'myc_exps', $list, false );
	myc_bump();
}

/** Úprava vlastnej správy (prihlásený autor). Šifrovaná príde znova zašifrovaná z prehliadača. */
function myc_rest_edit( WP_REST_Request $req ) {
	global $wpdb;
	$uid  = get_current_user_id();
	$m    = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $req['id'] ), ARRAY_A );
	$room = $m ? myc_room( (int) $m['room_id'] ) : null;
	if ( ! $m || ! $room || ! myc_can_read( $room, $uid ) || ( (int) $m['exp'] && (int) $m['exp'] <= time() ) ) {
		return new WP_Error( 'myc_none', 'Správa už neexistuje.', array( 'status' => 404 ) );
	}
	if ( (int) $m['user_id'] !== $uid ) {
		return new WP_Error( 'myc_role', 'Upraviť môžeš len svoju správu.', array( 'status' => 403 ) );
	}
	if ( (int) ( $m['deleted'] ?? 0 ) ) {
		return new WP_Error( 'myc_none', 'Správa je vymazaná.', array( 'status' => 404 ) );
	}
	$wd = myc_write_denied( $room, $uid );
	$b  = $wd ? $wd : myc_blocked( $uid );
	if ( $b ) {
		return new WP_Error( 'myc_denied', $b, array( 'status' => 403 ) );
	}
	$text = trim( preg_replace( '/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string) $req->get_param( 'text' ) ) );
	if ( '' === $text ) {
		return new WP_Error( 'myc_empty', 'Prázdna správa. Ak ju chceš odstrániť, zmaž ju.', array( 'status' => 400 ) );
	}
	$e2e = (bool) (int) $m['e2e'];
	if ( $e2e !== (bool) $req->get_param( 'e2e' ) || ( $e2e && ! myc_e2e_valid( $text ) ) ) {
		return new WP_Error( 'myc_e2e', 'Šifrovaná správa je poškodená, obnov stránku a skús znova.', array( 'status' => 400 ) );
	}
	if ( ! $e2e ) {
		// úprava preposlanej správy: hlavička „Preposlané od“ ostane pôvodná
		$text = trim( preg_replace( '/^\[\[fwd:[^\]]*\]\]\n?/u', '', $text ) );
		if ( preg_match( '/^\[\[fwd:[^\]]*\]\]\n?/u', (string) myc_decrypt( $m['body'] ), $fm ) ) {
			$text = rtrim( $fm[0], "\n" ) . "\n" . $text;
		}
	}
	$s    = myc_settings();
	$maxw = max( 10, (int) $s['max_words'] );
	if ( ! $e2e && ( myc_words( $text ) > $maxw || mb_strlen( $text ) > $maxw * 12 ) ) {
		return new WP_Error( 'myc_long', 'Správa je dlhá, najviac ' . $maxw . ' slov.', array( 'status' => 400 ) );
	}
	if ( ! $e2e ) {
		$text = myc_filter( $text );
	}
	$now = time();
	$wpdb->update( myc_t( 'messages' ), array( 'body' => myc_encrypt( $text ), 'edited' => $now ), array( 'id' => (int) $m['id'] ) );
	$list                     = (array) get_option( 'myc_edits', array() );
	unset( $list[ (int) $m['id'] ] );
	$list[ (int) $m['id'] ] = $now;
	update_option( 'myc_edits', array_slice( $list, -100, null, true ), false );
	myc_bump();
	$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $m['id'] ), ARRAY_A );
	return rest_ensure_response( myc_msg_out( $r, $uid ) );
}

/** Nastaví alebo zruší automatické zmazanie správy. sec = 0 zruší. */
function myc_rest_expire( WP_REST_Request $req ) {
	global $wpdb;
	$uid = get_current_user_id();
	$m   = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $req['id'] ), ARRAY_A );
	if ( ! $m || ! myc_can_read( myc_room( (int) $m['room_id'] ), $uid ) ) {
		return new WP_Error( 'myc_none', 'Správa už neexistuje.', array( 'status' => 404 ) );
	}
	$admin = current_user_can( 'manage_options' );
	if ( (int) $m['user_id'] !== $uid && ! $admin ) {
		return new WP_Error( 'myc_role', 'Čas zmazania môžeš nastaviť len na svojej správe.', array( 'status' => 403 ) );
	}
	if ( (int) $m['exp_lock'] && ! $admin ) {
		return new WP_Error( 'myc_lock', 'Čas zmazania tejto správy nastavil správca, zmeniť ho nemôžeš.', array( 'status' => 403 ) );
	}
	$sec = (int) $req->get_param( 'sec' );
	if ( $sec && ! isset( myc_ttl_options()[ $sec ] ) ) {
		return new WP_Error( 'myc_ttl', 'Neplatný čas.', array( 'status' => 400 ) );
	}
	$exp = $sec ? time() + $sec : 0; // aj šifrovaná sa maže len podľa časovača (alebo podľa miestnosti, napr. Tajná miestnosť)
	// časovač od správcu na cudzej správe je zamknutý (autor ho nemôže zmeniť ani zrušiť)
	$lock = $admin && (int) $m['user_id'] !== $uid && $exp ? 1 : 0;
	$wpdb->update( myc_t( 'messages' ), array( 'exp' => $exp, 'exp_lock' => $lock ), array( 'id' => (int) $m['id'] ) );
	myc_exp_changed( (int) $m['id'], $exp, $lock );
	return rest_ensure_response( array( 'id' => (int) $m['id'], 'exp' => $exp, 'lock' => (bool) $lock ) );
}

/** Citát pôvodnej správy pri odpovedi: autor a úryvok (pri šifrovanej len autor, text má citát v šifre). */
function myc_reply_out( $id ) {
	global $wpdb;
	static $cache = array();
	if ( ! $id ) {
		return null;
	}
	if ( ! array_key_exists( $id, $cache ) ) {
		$o = $wpdb->get_row( $wpdb->prepare( 'SELECT id, user_id, guest, nick, body, e2e, exp, deleted FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $id ), ARRAY_A );
		if ( ! $o || ( (int) $o['exp'] && (int) $o['exp'] <= time() ) || (int) $o['deleted'] ) {
			$cache[ $id ] = array( 'id' => $id, 'gone' => true );
		} else {
			$guest        = ! (int) $o['user_id'] && '' !== $o['guest'];
			$text         = (int) $o['e2e'] ? '' : preg_replace( '/\s+/u', ' ', myc_decrypt( $o['body'] ) );
			$cache[ $id ] = array(
				'id'   => $id,
				'uid'  => (int) $o['user_id'],
				'name' => $guest ? (string) $o['nick'] : myc_name( (int) $o['user_id'] ),
				'text' => mb_strlen( $text ) > 160 ? mb_substr( $text, 0, 157 ) . '…' : $text,
				'e2e'  => (bool) (int) $o['e2e'],
			);
		}
	}
	return $cache[ $id ];
}

function myc_msg_out( $r, $me, $gid = '' ) {
	if ( (int) ( $r['exp'] ?? 0 ) && (int) $r['exp'] <= time() ) {
		// vypršala (zmazala sa po čase): ostane len „Správa sa vymazala po čase“
		$r['deleted'] = 2;
		$r['edited']  = (int) $r['exp'];
		$r['exp']     = 0;
	}
	$guest = ! (int) $r['user_id'] && ! empty( $r['guest'] );
	$txt   = (int) ( $r['deleted'] ?? 0 ) ? '' : myc_decrypt( $r['body'] ); // rozšifrované raz (text, anketa, udalosť)
	$plain = '' !== $txt && ! (int) ( $r['e2e'] ?? 0 );
	return array(
		'id'    => (int) $r['id'],
		'room'  => (int) $r['room_id'],
		'user'  => $guest ? array( 'id' => 'g' . $r['guest'], 'name' => (string) $r['nick'], 'guest' => true ) : array_merge( array( 'id' => (int) $r['user_id'], 'name' => myc_name( (int) $r['user_id'] ) ), myc_user_look( (int) $r['user_id'] ) ),
		'text'  => $txt,
		'e2e'   => (bool) (int) ( $r['e2e'] ?? 0 ), // text je šifra, otvorí ju len prehliadač člena
		'exp'   => (int) ( $r['exp'] ?? 0 ), // kedy sa správa sama zmaže (0 = nemaže sa)
		'lock'  => (bool) (int) ( $r['exp_lock'] ?? 0 ), // časovač nastavil správca
		'edited' => (int) ( $r['edited'] ?? 0 ), // kedy autor správu upravil (0 = neupravená); pri zmazaní čas zmazania
		'del'    => (int) ( $r['deleted'] ?? 0 ), // zmazaná: 1 = „Správa bola vymazaná“, 2 = vymazala sa po čase
		'bot'    => ! $guest && (bool) apply_filters( 'myc_is_bot', false, (int) $r['user_id'] ), // asistent (napr. Hedlajner)
		'reply'  => myc_reply_out( (int) ( $r['reply_to'] ?? 0 ) ), // na ktorú správu odpovedá (citát)
		'poll'   => $plain && function_exists( 'myc_poll_out' ) ? myc_poll_out( (int) $r['id'], $txt, $me ) : null, // anketa
		'wl'     => $plain && ( 0 === strpos( $txt, '👋 Nový v chate: ' ) || 0 === strpos( $txt, '🎱 Hráč My Snooker prišiel do chatu: ' ) || 0 === strpos( $txt, '🎱 Nový hráč My Snooker: ' ) || 0 === strpos( $txt, '🚂 Nový rušňovodič My Trains: ' ) ) && function_exists( 'myc_welcome_map' ) ? (int) ( myc_welcome_map()[ (int) $r['id'] ] ?? 0 ) : 0, // privítanie nováčika (0.86.0)
		'ev'     => $plain && function_exists( 'myc_event_out' ) ? myc_event_out( (int) $r['id'], $txt, $me ) : null, // udalosť (0.82.0)
		'th'     => (int) ( $r['th_n'] ?? 0 ), // vlákno: počet odpovedí
		'tht'    => (int) ( $r['th_t'] ?? 0 ), // čas poslednej odpovede vo vlákne
		'thr'    => (int) ( $r['thread'] ?? 0 ), // táto správa je odpoveď vo vlákne k správe thr
		'rx'     => function_exists( 'myc_rx_out' ) ? myc_rx_out( (int) $r['id'], $me ) : array(), // smajlíky na správe (reakcie)
		't'     => (int) $r['created'],
		'mine'  => $guest ? ( $gid && $gid === $r['guest'] ) : ( $me && (int) $r['user_id'] === $me ),
	);
}

/** Hosť dnes: koľko správ ešte môže napísať (počíta sa podľa kľúča aj odtlačku IP adresy). */
function myc_guest_left( $g ) {
	global $wpdb;
	$s     = myc_settings();
	if ( (int) $s['guest_day'] <= 0 ) {
		return -1; // bez denného obmedzenia
	}
	$day   = wp_date( 'Y-m-d' );
	$mine  = $g['day'] === $day ? (int) $g['cnt'] : 0;
	$by_ip = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT SUM(cnt) FROM ' . myc_t( 'guests' ) . ' WHERE ip = %s AND day = %s', $g['ip'], $day ) );
	return max( 0, (int) $s['guest_day'] - max( $mine, $by_ip ) );
}

/** Hosť si zvolí prezývku a dostane kľúč (uloží si ho prehliadač). */
function myc_rest_guest( WP_REST_Request $req ) {
	global $wpdb;
	if ( is_user_logged_in() ) {
		return new WP_Error( 'myc_logged', 'Si prihlásený, píšeš pod svojím menom.', array( 'status' => 400 ) );
	}
	if ( ! (int) myc_settings()['guests'] ) {
		return new WP_Error( 'myc_noguest', 'Písať môžu len prihlásení.', array( 'status' => 403 ) );
	}
	$nick = trim( preg_replace( '/\s+/u', ' ', wp_strip_all_tags( (string) $req->get_param( 'nick' ) ) ) );
	if ( mb_strlen( $nick ) < 2 || mb_strlen( $nick ) > 24 || ! preg_match( '/^[\p{L}\p{N} ._\-]+$/u', $nick ) ) {
		return new WP_Error( 'myc_nick', 'Prezývka musí mať 2 až 24 znakov (písmená, čísla, medzera, bodka, pomlčka).', array( 'status' => 400 ) );
	}
	if ( myc_filter( $nick ) !== $nick || ! myc_nick_free( $nick ) ) {
		return new WP_Error( 'myc_nick_taken', 'Túto prezývku nemôžeš použiť, vyber si inú.', array( 'status' => 400 ) );
	}
	$ip = myc_ip_hash();
	if ( function_exists( 'myc_ban_sweep' ) ) {
		myc_ban_sweep(); // prepadnuté zákazy hostí už neblokujú IP adresu
	}
	if ( (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'guests' ) . ' WHERE ip = %s AND banned = 1', $ip ) ) ) {
		return new WP_Error( 'myc_banned', 'Písanie v chate máš zablokované.', array( 'status' => 403 ) );
	}
	$old = myc_guest_from_request( $req );
	if ( $old ) {
		$wpdb->update( myc_t( 'guests' ), array( 'nick' => $nick ), array( 'gid' => $old['gid'] ) );
		return rest_ensure_response( array( 'token' => myc_guest_token( $old['gid'] ), 'nick' => $nick ) );
	}
	$gid = bin2hex( random_bytes( 8 ) );
	$wpdb->insert( myc_t( 'guests' ), array( 'gid' => $gid, 'nick' => $nick, 'ip' => $ip, 'created' => time(), 'day' => wp_date( 'Y-m-d' ), 'cnt' => 0 ) );
	return rest_ensure_response( array( 'token' => myc_guest_token( $gid ), 'nick' => $nick ) );
}

/** Prečítané: id poslednej prečítanej správy v každej miestnosti (prvýkrát = všetko staré prečítané). */
function myc_read_map( $uid ) {
	global $wpdb;
	$read = get_user_meta( $uid, 'myc_read', true );
	if ( ! is_array( $read ) ) {
		$max  = (int) $wpdb->get_var( 'SELECT MAX(id) FROM ' . myc_t( 'messages' ) );
		$read = array();
		foreach ( myc_rooms() as $r ) {
			$read[ (int) $r['id'] ] = $max;
		}
		update_user_meta( $uid, 'myc_read', $read );
	}
	return $read;
}

/** Staršie správy pri rolovaní hore (0.68.0): 50 správ pred správou before, more = sú ešte staršie. */
function myc_rest_older( WP_REST_Request $req ) {
	global $wpdb;
	$me     = get_current_user_id();
	$guest  = $me ? null : myc_guest_from_request( $req );
	$gid    = $guest ? $guest['gid'] : '';
	$room   = myc_room( (int) $req->get_param( 'room' ) );
	$before = (int) $req->get_param( 'before' );
	if ( ! $room || ! myc_can_read( $room, $me ) ) {
		return new WP_Error( 'myc_none', 'Do tejto miestnosti nemáš prístup.', array( 'status' => 403 ) );
	}
	$n     = 50;
	$mt    = myc_t( 'messages' );
	$after = (int) $req->get_param( 'after' );
	// neprihlásený vidí len posledné správy z prvého načítania (0.69.16) – staršie po prihlásení
	if ( ! $me && $after <= 0 && $before > 0 ) {
		return rest_ensure_response( array( 'messages' => array(), 'more' => false, 'login' => true ) );
	}
	if ( $after > 0 ) {
		// bočný stĺpec (0.69.0): nové správy po after, zmeny (úpravy, smajlíky, zmazanie) a prečítané
		$rows = (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE room_id = %d AND thread = 0 AND id > %d AND created >= %d ORDER BY id ASC LIMIT 100", $room['id'], $after, myc_cut( $room ) ), ARRAY_A ); // phpcs:ignore
		$out  = array(
			'messages' => array_map( function ( $r ) use ( $me, $gid ) {
				return myc_msg_out( $r, $me, $gid );
			}, $rows ),
			'more'     => true,
		);
		$ed = array_map( 'intval', array_keys( (array) get_option( 'myc_edits', array() ) ) );
		if ( $ed ) {
			$er             = (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE room_id = %d AND thread = 0 AND id <= %d AND id IN (" . implode( ',', $ed ) . ')', $room['id'], $after ), ARRAY_A ); // phpcs:ignore
			$out['edited'] = array_map( function ( $r ) use ( $me, $gid ) {
				return myc_msg_out( $r, $me, $gid );
			}, $er );
		}
		if ( $me && $req->get_param( 'read' ) && $rows ) {
			myc_mark_read( $me, (int) $room['id'], (int) end( $rows )['id'] );
		}
		return rest_ensure_response( $out );
	}
	$rows = array_reverse( (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE room_id = %d AND thread = 0 AND id < %d AND created >= %d ORDER BY id DESC LIMIT %d", $room['id'], $before > 0 ? $before : PHP_INT_MAX, myc_cut( $room ), $n + 1 ), ARRAY_A ) ); // phpcs:ignore
	$more = count( $rows ) > $n;
	if ( $more ) {
		array_shift( $rows );
	}
	if ( ! $me ) {
		$more = false; // hosť staršie nedočíta
	}
	if ( $me && $req->get_param( 'read' ) && $rows && $before <= 0 ) {
		myc_mark_read( $me, (int) $room['id'], (int) end( $rows )['id'] );
	}
	return rest_ensure_response( array(
		'messages' => array_map( function ( $r ) use ( $me, $gid ) {
			return myc_msg_out( $r, $me, $gid );
		}, $rows ),
		'more'     => $more,
	) );
}

function myc_rest_poll( WP_REST_Request $req ) {
	global $wpdb;
	$me    = get_current_user_id();
	$guest = $me ? null : myc_guest_from_request( $req );
	$gid   = $guest ? $guest['gid'] : '';
	$now   = time();
	$cut   = $now - MYC_KEEP;
	$room  = (int) $req->get_param( 'room' );
	$after = (int) $req->get_param( 'after' );
	$mt    = myc_t( 'messages' );
	$out   = array( 'now' => $now, 'messages' => array() );
	// úplný zákaz v chate (0.97.0): len informácia o zákaze, nič z chatu
	$xb = $me ? myc_ban_user( $me ) : ( $guest ? myc_ban_guest( $guest ) : null );
	if ( $xb && 'ban' === $xb['type'] ) {
		return rest_ensure_response( array( 'now' => $now, 'messages' => array(), 'rooms' => array(), 'xban' => myc_ban_out( $xb ) ) );
	}

	if ( ! $me ) {
		// 1.0.65: hosť s otvoreným chatom – do zoznamu online (zápis najviac raz za 20 s)
		$gk = md5( $gid ? 'g' . $gid : myc_ip_hash() . '|' . substr( (string) ( $_SERVER['HTTP_USER_AGENT'] ?? '' ), 0, 200 ) ); // phpcs:ignore
		if ( ! get_transient( 'myc_gp_' . $gk ) ) {
			set_transient( 'myc_gp_' . $gk, 1, 20 );
			$wpdb->replace( myc_t( 'gpresence' ), array( 'k' => $gk, 'nick' => $guest ? mb_substr( (string) $guest['nick'], 0, 60 ) : '', 'seen' => $now, 'room_id' => $room ) );
			if ( 1 === wp_rand( 1, 200 ) ) {
				$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . myc_t( 'gpresence' ) . ' WHERE seen < %d', $now - DAY_IN_SECONDS ) ); // phpcs:ignore
			}
		}
	}
	if ( $me ) {
		$wpdb->replace( myc_t( 'presence' ), array( 'user_id' => $me, 'seen' => $now, 'room_id' => $room ) );
		if ( function_exists( 'myc_newbie_hello' ) ) {
			myc_newbie_hello( $me ); // nový účet prvý raz v chate: privítanie v Hlavnej (0.86.0)
		}
		if ( $room > 0 ) {
			do_action( 'myc_room_opened', $room, $me ); // 1.0.46: prihlásený má otvorenú miestnosť (napr. privítanie asistenta – My Hermes)
		}
	}
	// správy v otvorenej miestnosti (kanáli, rozhovore), ak ju smie čítať
	$open = $room ? myc_room( $room ) : null;
	if ( $open && myc_can_read( $open, $me ) ) {
		myc_room_touch( $open, $me );
		$rc = myc_cut( $open );
		if ( $after > 0 ) {
			$rows = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE room_id = %d AND thread = 0 AND id > %d AND created >= %d ORDER BY id ASC LIMIT 100", $room, $after, $rc ), ARRAY_A );
		} else {
			$rows = array_reverse( (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE room_id = %d AND thread = 0 AND created >= %d ORDER BY id DESC LIMIT 60", $room, $rc ), ARRAY_A ) );
		}
		foreach ( (array) $rows as $r ) {
			$out['messages'][] = myc_msg_out( $r, $me, $gid );
		}
		// upravené správy v otvorenej miestnosti (posledných 100 úprav na webe)
		$ed = array_map( 'intval', array_keys( (array) get_option( 'myc_edits', array() ) ) );
		if ( $ed && $after > 0 ) {
			$er = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE room_id = %d AND created >= %d AND (exp = 0 OR exp > %d) AND id IN (" . implode( ',', $ed ) . ')', $room, $rc, $now ), ARRAY_A );
			$out['edited'] = array_map( function ( $r ) use ( $me, $gid ) {
				return myc_msg_out( $r, $me, $gid );
			}, (array) $er );
		}
	}
	// miestnosti a neprečítané
	$read = $me ? myc_read_map( $me ) : array();
	if ( $me && $room && $out['messages'] ) {
		$last = end( $out['messages'] );
		if ( $last['id'] > (int) ( $read[ $room ] ?? 0 ) ) {
			$read[ $room ] = $last['id'];
			update_user_meta( $me, 'myc_read', $read );
		}
	}
	$unread  = array();
	$replies = array();
	// miestnosti (hosť len 4 hlavné), moje kanály a súkromné rozhovory
	$rooms = array_values( array_filter( myc_rooms(), function ( $r ) use ( $me ) {
		return $me || (int) $r['guest_read'];
	} ) );
	if ( $me ) {
		$rooms = array_merge( $rooms, myc_my_rooms( $me ) );
	}
	if ( $me && $rooms ) {
		$cond = array();
		foreach ( $rooms as $r ) {
			$cond[] = $wpdb->prepare( '(room_id = %d AND id > %d AND created >= %d AND (exp = 0 OR exp > ' . (int) $now . '))', $r['id'], (int) ( $read[ (int) $r['id'] ] ?? 0 ), myc_cut( $r ) );
		}
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT room_id, COUNT(*) c FROM $mt WHERE user_id <> %d AND thread = 0 AND (" . implode( ' OR ', $cond ) . ') GROUP BY room_id', $me ), ARRAY_A );
		foreach ( (array) $rows as $u ) {
			$unread[ (int) $u['room_id'] ] = (int) $u['c'];
		}
		// neprečítané odpovede na moje správy (upozornia aj bez zvončeka)
		$cm = array();
		foreach ( $rooms as $r ) {
			$cm[] = $wpdb->prepare( '(m.room_id = %d AND m.id > %d AND m.created >= %d)', $r['id'], (int) ( $read[ (int) $r['id'] ] ?? 0 ), myc_cut( $r ) );
		}
		foreach ( (array) $wpdb->get_results( $wpdb->prepare( "SELECT m.room_id, COUNT(*) c FROM $mt m JOIN $mt o ON o.id = m.reply_to AND o.user_id = %d WHERE m.reply_to > 0 AND m.thread = 0 AND m.user_id <> %d AND (" . implode( ' OR ', $cm ) . ') GROUP BY m.room_id', $me, $me ), ARRAY_A ) as $u ) {
			$replies[ (int) $u['room_id'] ] = (int) $u['c'];
		}
		$mens = function_exists( 'myc_men_unread' ) ? myc_men_unread( $me, $read ) : array();
	}
	$counts = array();
	foreach ( (array) $wpdb->get_results( $wpdb->prepare( "SELECT room_id, COUNT(*) c FROM $mt WHERE created >= %d GROUP BY room_id", $cut ), ARRAY_A ) as $c ) {
		$counts[ (int) $c['room_id'] ] = (int) $c['c'];
	}
	$mutes        = $me ? array_map( 'intval', (array) ( myc_prefs( $me )['mutes'] ?? array() ) ) : array();
	$mens         = $mens ?? array();
	$out['rooms'] = array_map( function ( $r ) use ( $unread, $counts, $me, $replies, $mutes, $mens, $read ) {
		$o = myc_room_out( $r, $me, $unread[ (int) $r['id'] ] ?? 0, $counts[ (int) $r['id'] ] ?? 0 );
		if ( ! empty( $unread[ (int) $r['id'] ] ) ) {
			$o['rd'] = (int) ( $read[ (int) $r['id'] ] ?? 0 ); // posledná prečítaná správa (čiara Nové správy)
		}
		if ( ! empty( $replies[ (int) $r['id'] ] ) ) {
			$o['rp'] = $replies[ (int) $r['id'] ]; // neprečítané odpovede mne
		}
		if ( ! empty( $mens[ (int) $r['id'] ] ) ) {
			$o['mn'] = $mens[ (int) $r['id'] ]; // neprečítané zmienky @meno
		}
		if ( isset( $r['my_muted'] ) ) {
			$o['muted'] = (bool) (int) $r['my_muted'];
		} elseif ( $mutes && in_array( (int) $r['id'], $mutes, true ) ) {
			$o['muted'] = true; // stlmená verejná miestnosť (nastavenie pri účte)
		}
		return $o;
	}, $rooms );
	$out['canCreate'] = $me ? myc_can_create_channel( $me ) : false;
	$vp               = function_exists( 'myc_voice_people' ) ? myc_voice_people() : array();
	$out['voice']     = $me ? (object) $vp : (object) array( 'wt' => (object) ( $vp['wt'] ?? array() ) ); // kto je v hovoroch; hostia len počty na vysielačke
	if ( $me && function_exists( 'myc_ring_mine' ) ) {
		$out['ring'] = myc_ring_mine( $me ); // prichádzajúce hovory
	}
	if ( $me ) {
		// moji priatelia (Kontakty), online podľa posledného dopytu
		$onl            = array_flip( array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( 'SELECT user_id FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d', $now - MYC_ONLINE ) ) ) );
		$out['friends'] = array_values( array_filter( array_map( function ( $u ) use ( $onl ) {
			return get_userdata( $u ) ? myc_contact_out( $u, $onl ) : null;
		}, myc_friends( $me ) ) ) );
	}
	// kto je online
	$on            = $wpdb->get_results( $wpdb->prepare( 'SELECT user_id, room_id FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d ORDER BY seen DESC LIMIT 100', $now - MYC_ONLINE ), ARRAY_A );
	// neviditeľní sa v zozname online neukazujú (okrem seba)
	$on            = array_filter( (array) $on, function ( $o ) use ( $me ) {
		return (int) $o['user_id'] === $me || 'invisible' !== myc_prefs( (int) $o['user_id'] )['status'];
	} );
	$out['online'] = array_values( array_map( function ( $o ) {
		$l = myc_user_look( (int) $o['user_id'] );
		return array( 'id' => (int) $o['user_id'], 'name' => myc_name( (int) $o['user_id'] ), 'room' => (int) $o['room_id'], 'av' => $l['av'], 'st' => $l['st'], 'sx' => $l['sx'] );
	}, $on ) );
	// 1.0.65: hostia online (prezývka alebo bez nej, miestnosť len ak je verejná)
	$out['gon']    = array_values( array_map( function ( $g ) {
		$r = (int) $g['room_id'] ? myc_room( (int) $g['room_id'] ) : null;
		return array( 'nick' => (string) $g['nick'], 'room' => $r && 'room' === $r['kind'] && empty( $r['secret'] ) ? (int) $r['id'] : 0 );
	}, (array) $wpdb->get_results( $wpdb->prepare( 'SELECT nick, room_id FROM ' . myc_t( 'gpresence' ) . ' WHERE seen >= %d ORDER BY seen DESC LIMIT 100', $now - MYC_ONLINE ), ARRAY_A ) ) ); // phpcs:ignore
	$out['wst']    = $me && function_exists( 'myc_live_token' ) && myc_live_ws() ? myc_live_token( $me ) : '';
	$out['ver']    = myc_asset_ver( 'chat.js' ); // 0.97.1: otvorené okná zistia novú verziu
	$out['gone']   = array_slice( (array) get_option( 'myc_gone', array() ), 0, 30 );
	$out['exps']   = (object) get_option( 'myc_exps', array() );
	$out['ttls']   = myc_ttl_options();
	$out['me']     = $me ? array( 'id' => $me, 'name' => myc_name( $me ), 'admin' => current_user_can( 'manage_options' ), 'blocked' => myc_blocked( $me ), 'av' => myc_avatar( $me ), 'prefs' => myc_prefs( $me ), 'blocks' => myc_blocks( $me ), 'ignores' => myc_ignores( $me ), 'mod' => myc_can_ban( $me ) ) : null;
	if ( $guest ) {
		$out['me'] = array( 'id' => 'g' . $gid, 'name' => $guest['nick'], 'guest' => true, 'left' => myc_guest_left( $guest ), 'blocked' => myc_guest_blocked( $guest ) );
	}
	// oznámenie o reštarte servera chatu (My Hetzner): 30 min pred reštartom až 3 min po ňom
	$mn = get_option( 'myc_maint' );
	if ( is_array( $mn ) && ! empty( $mn['t'] ) && $now >= (int) $mn['t'] - 1800 && $now <= (int) $mn['t'] + 180 ) {
		$out['maint'] = array( 't' => (int) $mn['t'], 'msg' => (string) $mn['msg'] );
	}
	$out['guests'] = (int) myc_settings()['guests'];
	return rest_ensure_response( $out );
}

function myc_rest_send( WP_REST_Request $req ) {
	global $wpdb;
	$me    = get_current_user_id();
	$s     = myc_settings();
	$guest = null;
	if ( ! $me ) {
		$guest = (int) $s['guests'] ? myc_guest_from_request( $req ) : null;
		if ( ! $guest ) {
			return new WP_Error( 'myc_login', 'Na písanie sa prihlás alebo si zvoľ prezývku.', array( 'status' => 401 ) );
		}
	}
	$room = myc_room( (int) $req->get_param( 'room' ) );
	$text = trim( preg_replace( '/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string) $req->get_param( 'text' ) ) );
	if ( ! $room || ! $room['active'] || ! myc_can_read( $room, $me ) ) {
		return new WP_Error( 'myc_room', 'Miestnosť neexistuje alebo doň nemáš prístup.', array( 'status' => 404 ) );
	}
	$wd = myc_write_denied( $room, $me );
	if ( $wd ) {
		return new WP_Error( 'myc_denied', $wd, array( 'status' => 403 ) );
	}
	if ( '' === $text ) {
		return new WP_Error( 'myc_empty', 'Prázdna správa.', array( 'status' => 400 ) );
	}
	// šifrovaná komunikácia: server dostane len šifru (nevie ju prečítať ani skontrolovať slová)
	$e2e = ! empty( $room['e2ee'] ) && (int) $room['e2ee'];
	if ( $e2e !== (bool) $req->get_param( 'e2e' ) ) {
		return new WP_Error( 'myc_e2e', $e2e ? 'Tento rozhovor je šifrovaný, obnov stránku a pošli správu znova.' : 'Tento rozhovor nie je šifrovaný.', array( 'status' => 400 ) );
	}
	if ( $e2e && ! myc_e2e_valid( $text ) ) {
		return new WP_Error( 'myc_e2e', 'Šifrovaná správa je poškodená alebo príliš dlhá.', array( 'status' => 400 ) );
	}
	$b = $guest ? myc_guest_blocked( $guest ) : myc_blocked( $me );
	if ( $b ) {
		return new WP_Error( 'myc_blocked', $b, array( 'status' => 403 ) );
	}
	// preposlaná správa: hlavičku „Preposlané od“ doplní server podľa pôvodnej správy (ručne napísaná sa odstráni)
	if ( ! $e2e ) {
		$text = trim( preg_replace( '/^\[\[fwd:[^\]]*\]\]\n?/u', '', $text ) );
		$fwd  = (int) $req->get_param( 'fwd' );
		if ( $fwd && $me ) {
			$src = $wpdb->get_row( $wpdb->prepare( 'SELECT room_id, user_id, guest, nick FROM ' . myc_t( 'messages' ) . ' WHERE id = %d AND deleted = 0', $fwd ), ARRAY_A ); // phpcs:ignore
			$sr  = $src ? myc_room( (int) $src['room_id'] ) : null;
			if ( $sr && myc_can_read( $sr, $me ) ) {
				$cl   = function ( $v ) {
					return str_replace( array( '|', ']', '[', "\n" ), '', (string) $v );
				};
				$who  = (int) $src['user_id'] ? myc_name( (int) $src['user_id'] ) : (string) $src['nick'];
				$text = '[[fwd:' . $cl( $who ) . '|' . $cl( 'dm' === $sr['kind'] ? 'súkromný rozhovor' : $sr['name'] ) . ']]' . "\n" . $text;
			}
		}
		if ( '' === $text ) {
			return new WP_Error( 'myc_empty', 'Prázdna správa.', array( 'status' => 400 ) );
		}
	}
	$maxw = max( 10, (int) $s['max_words'] );
	if ( ! $e2e && ( myc_words( $text ) > $maxw || mb_strlen( $text ) > $maxw * 12 ) ) {
		return new WP_Error( 'myc_long', 'Správa je dlhá, najviac ' . $maxw . ' slov.', array( 'status' => 400 ) );
	}
	// najviac N správ za minútu (prihlásený podľa účtu, hosť podľa kľúča aj IP adresy)
	$key  = 'myc_rl_' . ( $guest ? 'g' . $guest['gid'] : 'u' . $me );
	$keys = array( $key );
	if ( $guest ) {
		$keys[] = 'myc_rl_ip' . $guest['ip'];
	}
	$now = time();
	foreach ( $keys as $k ) {
		$list = array_filter( (array) get_transient( $k ), function ( $t ) use ( $now ) {
			return $t > $now - 60;
		} );
		if ( count( $list ) >= max( 1, (int) $s['per_min'] ) ) {
			return new WP_Error( 'myc_rate', 'Pomalšie: najviac ' . (int) $s['per_min'] . ' správ za minútu.', array( 'status' => 429 ) );
		}
	}
	if ( $guest ) {
		if ( 0 === myc_guest_left( $guest ) ) {
			return new WP_Error( 'myc_login', 'Dnes si ako hosť napísal ' . (int) $s['guest_day'] . ' správ. Ak chceš písať ďalej, prihlás sa.', array( 'status' => 403 ) );
		}
		$day = wp_date( 'Y-m-d' );
		$cnt = $guest['day'] === $day ? (int) $guest['cnt'] + 1 : 1;
		$wpdb->update( myc_t( 'guests' ), array( 'day' => $day, 'cnt' => $cnt, 'ip' => myc_ip_hash() ), array( 'gid' => $guest['gid'] ) );
	}
	foreach ( $keys as $k ) {
		$list   = array_filter( (array) get_transient( $k ), function ( $t ) use ( $now ) {
			return $t > $now - 60;
		} );
		$list[] = $now;
		set_transient( $k, array_values( $list ), 70 );
	}
	if ( ! $e2e ) {
		$text = myc_filter( $text );
	}
	if ( 'channel' === $room['kind'] && '' === myc_role( $room, $me ) ) {
		// prvá správa vo verejnom kanáli: pridá sa ako člen
		$wpdb->insert( myc_t( 'members' ), array( 'room_id' => (int) $room['id'], 'user_id' => $me, 'role' => 'member', 'joined' => time() ) );
	}
	// ochrana pred spamom nováčikov (0.87.0): prvých 24 h bez cudzích odkazov, 1 správa za 10 s
	if ( $me && function_exists( 'myc_newbie_guard' ) ) {
		$ng = myc_newbie_guard( $me, $text, $e2e );
		if ( $ng ) {
			return $ng;
		}
	}
	// pravidlá verejnej miestnosti (0.79.0): pred prvou správou ich treba odsúhlasiť
	if ( $me && 'room' === $room['kind'] && function_exists( 'myc_rules_need' ) && myc_rules_need( $room, $me ) ) {
		return new WP_Error( 'myc_rules', 'Pred prvou správou odsúhlas pravidlá miestnosti (sú navrchu miestnosti).', array( 'status' => 403 ) );
	}
	// pomalý režim (0.78.0): jedna správa za X sekúnd
	if ( $me && function_exists( 'myc_slow_wait' ) ) {
		$sw = myc_slow_wait( $room, $me );
		if ( $sw > 0 ) {
			return new WP_Error( 'myc_slow', 'Pomalý režim: ďalšiu správu môžeš poslať o ' . $sw . ' s.', array( 'status' => 429, 'wait' => $sw ) );
		}
	}
	// len text (0.94.0): bez príloh/GIF-ov, prípadne aj bez odkazov
	if ( function_exists( 'myc_txo_check' ) ) {
		$tx = myc_txo_check( $room, $me, $text, $req->get_param( 'files' ), $e2e );
		if ( $tx ) {
			return $tx;
		}
	}
	// AutoMod a dočasné umlčanie v kanáloch
	if ( $me && function_exists( 'myc_am_check' ) ) {
		$am = myc_am_check( $room, $me, $text, $e2e );
		if ( '' !== $am ) {
			return new WP_Error( 'myc_automod', $am, array( 'status' => 403 ) );
		}
	}
	// odpoveď: len na správu v tej istej miestnosti
	$reply = (int) $req->get_param( 'reply' );
	if ( $reply && (int) $wpdb->get_var( $wpdb->prepare( 'SELECT room_id FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $reply ) ) !== (int) $room['id'] ) {
		$reply = 0;
	}
	// odpoveď vo vlákne (len prihlásený, nie v súkromnom rozhovore)
	$thread = (int) $req->get_param( 'thread' );
	if ( $thread ) {
		$tr = $me && function_exists( 'myc_th_root' ) ? myc_th_root( $thread, $room ) : new WP_Error( 'myc_th', 'Vo vlákne píšu len prihlásení.', array( 'status' => 403 ) );
		if ( is_wp_error( $tr ) ) {
			return $tr;
		}
		$reply = 0;
	}
	$row = array( 'room_id' => (int) $room['id'], 'user_id' => $me, 'guest' => $guest ? $guest['gid'] : '', 'nick' => $guest ? $guest['nick'] : '', 'body' => myc_encrypt( $text ), 'created' => time(), 'e2e' => $e2e ? 1 : 0, 'exp' => myc_send_exp( $req, $e2e, $me ), 'reply_to' => $reply );
	if ( $thread ) {
		$row['thread'] = $thread;
	}
	$wpdb->insert( myc_t( 'messages' ), $row );
	$id = (int) $wpdb->insert_id; // pred myc_sent: jeho háčiky môžu vkladať ďalšie riadky
	if ( $me && function_exists( 'myc_slow_mark' ) ) {
		myc_slow_mark( $room, $me );
	}
	if ( $me && function_exists( 'myc_spam_check' ) ) {
		myc_spam_check( $room, $me, $text, $e2e ); // filter spamu (pred notifikáciami)
	}
	if ( $me && function_exists( 'myc_men_store' ) ) {
		myc_men_store( $id, $room, $me, $text, $e2e, $req->get_param( 'men' ) ); // zmienky @meno (pred notifikáciami), aj vo vlákne
	}
	if ( $thread ) {
		myc_th_sent( $id, $room, $me, $text, $e2e, $thread ); // počet pri hlavnej správe, notifikácie účastníkom
	}
	if ( $me && ! $thread ) {
		do_action( 'myc_sent', $id, $room, $me, $text, $e2e, $reply, myc_name( $me ) ); // notifikácie (push.php)
	}
	if ( ! $me && $guest && ! $thread && ! $e2e ) {
		do_action( 'myc_guest_sent', $id, $room, $guest, $text, $reply ); // 1.0.38: správa hosťa (napr. asistent My Hermes v miestnosti Hlavná)
	}
	if ( $me && $req->get_param( 'files' ) ) {
		do_action( 'myc_attach', $id, (array) $req->get_param( 'files' ), $me ); // prílohy z My Storage
	}
	myc_bump();
	if ( 'dm' === $room['kind'] && $me ) {
		myc_mail_pm( $room, $me );
	}
	$r  = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $id ), ARRAY_A );
	return rest_ensure_response( myc_msg_out( $r, $me, $guest ? $guest['gid'] : '' ) );
}

function myc_rest_report( WP_REST_Request $req ) {
	global $wpdb;
	$id = (int) $req->get_param( 'id' );
	$m  = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', $id ), ARRAY_A );
	if ( ! $m || ! myc_can_read( myc_room( (int) $m['room_id'] ), get_current_user_id() ) ) {
		return new WP_Error( 'myc_none', 'Správa už neexistuje.', array( 'status' => 404 ) );
	}
	$rt = myc_t( 'reports' );
	if ( ! $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $rt WHERE msg_id = %d AND user_id = %d", $id, get_current_user_id() ) ) ) {
		// kópia textu ostane pre správcu aj po zmazaní správy (najviac 30 dní)
		// šifrovaná správa: správca dostane text, ktorý poslal ten, kto nahlasuje (server ho sám nevie prečítať)
		$body = (int) ( $m['e2e'] ?? 0 ) ? myc_encrypt( '[šifrovaná správa, text od nahlasujúceho] ' . mb_substr( sanitize_textarea_field( (string) $req->get_param( 'plain' ) ), 0, 4000 ) ) : $m['body'];
		$wpdb->insert( $rt, array( 'msg_id' => $id, 'room_id' => (int) $m['room_id'], 'author_id' => (int) $m['user_id'], 'guest' => (string) $m['guest'], 'nick' => (string) $m['nick'], 'user_id' => get_current_user_id(), 'body' => $body, 'created' => time(), 'done' => 0 ) );
	}
	return rest_ensure_response( array( 'ok' => true ) );
}

function myc_rest_delete( WP_REST_Request $req ) {
	global $wpdb;
	$m = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $req['id'] ), ARRAY_A );
	if ( ! $m ) {
		return rest_ensure_response( array( 'ok' => true ) );
	}
	$uid  = get_current_user_id();
	$room = myc_room( (int) $m['room_id'] );
	$ok   = current_user_can( 'manage_options' ) && ( ! $room || 'dm' !== $room['kind'] );
	if ( ! $ok && $room && 'channel' === $room['kind'] ) {
		$ok = in_array( myc_role( $room, $uid ), array( 'owner', 'mod' ), true );
	}
	if ( ! $ok && (int) $m['user_id'] === $uid && $room ) {
		$ok = true; // vlastnú správu všade (miestnosť, kanál, rozhovor)
	}
	if ( ! $ok && $room && 'dm' === $room['kind'] && '' !== myc_role( $room, $uid ) && apply_filters( 'myc_is_bot', false, (int) $m['user_id'] ) ) {
		$ok = true; // v rozhovore s asistentom zmaže človek aj jeho správy
	}
	if ( ! $ok ) {
		return new WP_Error( 'myc_role', 'Túto správu zmazať nemôžeš.', array( 'status' => 403 ) );
	}
	if ( (int) ( $m['deleted'] ?? 0 ) ) {
		return rest_ensure_response( array( 'ok' => true, 'message' => myc_msg_out( $m, $uid ) ) );
	}
	// zmazanie: obsah zo servera zmizne, v rozhovore ostane „Správa bola vymazaná“
	$now = time();
	$wpdb->update( myc_t( 'messages' ), array( 'body' => myc_encrypt( '' ), 'e2e' => 0, 'deleted' => $now, 'edited' => $now ), array( 'id' => (int) $m['id'] ) );
	myc_mark_edit( (int) $m['id'], $now );
	do_action( 'myc_msg_deleted', (int) $m['id'] ); // prílohy (My Storage)
	$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $m['id'] ), ARRAY_A );
	return rest_ensure_response( array( 'ok' => true, 'message' => myc_msg_out( $r, $uid ) ) );
}

/** Zapíše zmenu správy (úprava alebo zmazanie), aby si ju prehliadače dotiahli. */
function myc_mark_edit( $id, $now ) {
	$list = (array) get_option( 'myc_edits', array() );
	unset( $list[ $id ] );
	$list[ $id ] = $now;
	update_option( 'myc_edits', array_slice( $list, -100, null, true ), false );
	myc_bump();
}


/** Čas zmazania pri odoslaní: časovač, ktorý si prihlásený zvolil pri písaní (ttl); predvolene sa nemaže. */
function myc_send_exp( $req, $e2e, $me ) {
	$ttl = $me ? (int) $req->get_param( 'ttl' ) : 0;
	$exp = $ttl && isset( myc_ttl_options()[ $ttl ] ) ? time() + $ttl : 0;
	return $exp; // samy sa mažú len správy v Tajnej miestnosti (keep miestnosti) a podľa zvoleného časovača
}
