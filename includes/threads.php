<?php
/**
 * My Chat: vlákna (0.64.0) – debata k správe bokom, aby nezahlcovala kanál.
 * Odpoveď vo vlákne je bežná správa v tej istej miestnosti so stĺpcom thread = ID hlavnej správy; v hlavnom zozname
 * miestnosti sa neukazuje (poll ju vynechá) a do neprečítaných sa nepočíta. Hlavná správa má th_n (počet) a th_t (posledná).
 * Upozornenie dostane autor hlavnej správy a všetci, čo vo vlákne písali.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'plugins_loaded', function () {
	if ( 1 === (int) get_option( 'myc_th_db' ) ) {
		return;
	}
	global $wpdb;
	$mt = myc_t( 'messages' );
	$c  = (array) $wpdb->get_col( "SHOW COLUMNS FROM $mt" ); // phpcs:ignore
	if ( ! $c ) {
		return;
	}
	if ( ! in_array( 'thread', $c, true ) ) {
		$wpdb->query( "ALTER TABLE $mt ADD COLUMN thread bigint(20) unsigned NOT NULL DEFAULT 0, ADD COLUMN th_n int(11) NOT NULL DEFAULT 0, ADD COLUMN th_t int(10) unsigned NOT NULL DEFAULT 0, ADD KEY thread (thread)" ); // phpcs:ignore
	}
	update_option( 'myc_th_db', 1, false );
}, 5 );

/** Hlavná správa vlákna, ak do nej smie písať: riadok alebo WP_Error. */
function myc_th_root( $id, $room ) {
	global $wpdb;
	$r = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $id ), ARRAY_A );
	if ( ! $r || (int) $r['room_id'] !== (int) $room['id'] || (int) $r['thread'] || (int) $r['deleted'] || ( (int) $r['exp'] && (int) $r['exp'] < time() ) ) {
		return new WP_Error( 'myc_th', 'Správa, ku ktorej je vlákno, už neexistuje.', array( 'status' => 404 ) );
	}
	if ( 'dm' === $room['kind'] ) {
		return new WP_Error( 'myc_th', 'V súkromnom rozhovore vlákna nie sú.', array( 'status' => 400 ) );
	}
	return $r;
}

/** Prepočíta počet odpovedí a čas poslednej pri hlavnej správe a dá o tom vedieť prehliadačom. */
function myc_th_recount( $root ) {
	global $wpdb;
	$mt = myc_t( 'messages' );
	$x  = $wpdb->get_row( $wpdb->prepare( "SELECT COUNT(*) n, MAX(created) t FROM $mt WHERE thread = %d AND deleted = 0", (int) $root ), ARRAY_A ); // phpcs:ignore
	$wpdb->update( $mt, array( 'th_n' => (int) $x['n'], 'th_t' => (int) $x['t'] ), array( 'id' => (int) $root ) );
	if ( function_exists( 'myc_mark_edit' ) ) {
		myc_mark_edit( (int) $root, time() );
	}
}

/** Po odpovedi vo vlákne: počet pri hlavnej správe a notifikácia účastníkom. */
function myc_th_sent( $mid, $room, $me, $text, $e2e, $root ) {
	global $wpdb;
	myc_th_recount( $root );
	if ( ! function_exists( 'myc_push_queue' ) ) {
		return;
	}
	$mt   = myc_t( 'messages' );
	$ids  = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( "SELECT user_id FROM $mt WHERE (id = %d OR thread = %d) AND user_id > 0 AND deleted = 0 GROUP BY user_id", (int) $root, (int) $root ) ) ); // phpcs:ignore
	$name = myc_name( $me );
	$body = $e2e ? '🔐 Šifrovaná správa' : wp_strip_all_tags( mb_substr( (string) $text, 0, 180 ) );
	$url  = myc_push_url( $room['id'] ) . '&thread=' . (int) $root;
	$men  = array_map( 'intval', (array) ( $GLOBALS['myc_men_uids'] ?? array() ) );
	// spomenutí @menom vo vlákne: vlastná notifikácia (aj keď vo vlákne ešte nepísali)
	foreach ( $men as $u ) {
		myc_push_queue( $u, array( 'k' => 'thread', 'title' => '@ ' . $name . ' ťa spomenul vo vlákne · ' . $room['name'], 'body' => $body, 'url' => $url, 'tag' => 'myc-th-' . (int) $root, 'room' => 0, 'mid' => 0 ) );
	}
	foreach ( $ids as $u ) {
		if ( $u === (int) $me || in_array( $u, $men, true ) || ! myc_can_read( $room, $u ) || myc_ignored_by( $u, $me ) ) {
			continue;
		}
		myc_push_queue( $u, array( 'k' => 'thread', 'title' => '🧵 ' . $name . ' vo vlákne · ' . $room['name'], 'body' => $body, 'url' => myc_push_url( $room['id'] ) . '&thread=' . (int) $root, 'tag' => 'myc-th-' . (int) $root, 'room' => 0, 'mid' => 0 ) );
	}
}

/** Videl som vlákno: posledná odpoveď v ňom (pre neprečítané zmienky vo vláknach), najviac 200 vlákien. */
function myc_th_seen( $me, $root ) {
	global $wpdb;
	$mx = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(id) FROM ' . myc_t( 'messages' ) . ' WHERE thread = %d', (int) $root ) );
	$s  = get_user_meta( $me, 'myc_th_seen', true );
	$s  = is_array( $s ) ? $s : array();
	if ( $mx && (int) ( $s[ $root ] ?? 0 ) < $mx ) {
		unset( $s[ $root ] );
		$s[ $root ] = $mx;
		update_user_meta( $me, 'myc_th_seen', array_slice( $s, -200, null, true ) );
	}
}

// zmazaná odpoveď vo vlákne: prepočítať
add_action( 'myc_msg_deleted', function ( $id ) {
	global $wpdb;
	$t = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT thread FROM ' . myc_t( 'messages' ) . ' WHERE id = %d', (int) $id ) );
	if ( $t ) {
		myc_th_recount( $t );
	}
} );

add_action( 'rest_api_init', function () {
	// vlákno: hlavná správa a odpovede (after = len novšie)
	register_rest_route( 'my-chat/v1', '/thread/(?P<id>\d+)', array( 'methods' => 'GET', 'permission_callback' => '__return_true', 'callback' => function ( WP_REST_Request $req ) {
		global $wpdb;
		$me    = get_current_user_id();
		$guest = $me ? null : myc_guest_from_request( $req );
		$gid   = $guest ? $guest['gid'] : '';
		$mt    = myc_t( 'messages' );
		$r     = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM $mt WHERE id = %d", (int) $req['id'] ), ARRAY_A ); // phpcs:ignore
		$room  = $r ? myc_room( (int) $r['room_id'] ) : null;
		if ( ! $r || (int) $r['thread'] || ! $room || ! myc_can_read( $room, $me ) || ( (int) $r['exp'] && (int) $r['exp'] < time() ) || (int) $r['created'] < myc_cut( $room ) ) {
			return new WP_Error( 'myc_none', 'Správa, ku ktorej je vlákno, už neexistuje.', array( 'status' => 404 ) );
		}
		$after = (int) $req->get_param( 'after' );
		if ( $me ) {
			myc_th_seen( $me, (int) $r['id'] ); // zmienky v tomto vlákne sú prečítané
		}
		$rows  = (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE thread = %d AND id > %d AND (exp = 0 OR exp > %d) ORDER BY id ASC LIMIT 300", (int) $r['id'], $after, time() ), ARRAY_A ); // phpcs:ignore
		$out   = array(
			'root'     => myc_msg_out( $r, $me, $gid ),
			'room'     => (int) $room['id'],
			'messages' => array_map( function ( $x ) use ( $me, $gid ) {
				return myc_msg_out( $x, $me, $gid );
			}, $rows ),
		);
		if ( $after ) {
			// zmeny (úpravy, smajlíky, zmazanie) v odpovediach vlákna
			$ed = array_map( 'intval', array_keys( (array) get_option( 'myc_edits', array() ) ) );
			if ( $ed ) {
				$er             = (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $mt WHERE thread = %d AND id IN (" . implode( ',', $ed ) . ')', (int) $r['id'] ), ARRAY_A ); // phpcs:ignore
				$out['edited'] = array_map( function ( $x ) use ( $me, $gid ) {
					return myc_msg_out( $x, $me, $gid );
				}, $er );
			}
		}
		return rest_ensure_response( $out );
	} ) );
} );
