<?php
/**
 * 1.0.8: ZRUŠENÉ – miestnosť zmazaná, nič sa nezverejňuje; ostáva len myc_topic_author (autor privítaní a pod.).
 * Včerajšia téma (0.80.0 ako Téma dňa, premenované 0.84.0): každé ráno o 7:30 jeden článok z hedlajner.sk (prednostne včerajší)
 * v miestnosti Včerajšia téma (skupina Spoločnosť, slug tema-dna),
 * pripnutý do ďalšej témy, diskusia vo vlákne. Píše asistent Hedlajner (My Hermes), inak prvý správca webu.
 * Výber: ručne zvolený článok na zajtra, inak najnovší zverejnený článok (s obrázkom) za posledných 36 h, ktorý ešte
 * nebol témou; ak taký nie je, najnovší nepoužitý za 7 dní. Nič nové = v ten deň sa nepošle nič.
 * Voľby: myc_topic (on, next, last_msg, used[]).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_topic_cfg() {
	return array_merge( array( 'on' => 1, 'next' => 0, 'last_msg' => 0, 'last_post' => 0, 'last_t' => 0, 'used' => array() ), (array) get_option( 'myc_topic', array() ) );
}

function myc_topic_save( $c ) {
	update_option( 'myc_topic', $c, false );
}

/** Miestnosť Téma dňa (vytvorí sa raz, navrchu Spoločnosti). */
function myc_topic_room_id() {
	global $wpdb;
	$T  = myc_t( 'rooms' );
	$id = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'tema-dna' AND kind = 'room'" ); // phpcs:ignore
	if ( ! $id && ! get_option( 'myc_topic_room_v1' ) && ! get_option( 'myc_soc_gone' ) ) {
		update_option( 'myc_topic_room_v1', 1, false );
		$wpdb->insert( $T, array( 'slug' => 'tema-dna', 'name' => 'Včerajšia téma', 'grp' => 'society', 'descr' => 'Každé ráno jeden včerajší článok z hedlajner.sk na debatu', 'sort' => 36, 'active' => 1, 'kind' => 'room', 'keep' => 0, 'created' => 1 ) );
		$id = (int) $wpdb->insert_id;
	}
	if ( $id && ! get_option( 'myc_topic_room_v2' ) ) {
		update_option( 'myc_topic_room_v2', 1, false ); // 0.84.0 (Robo 18. 11. 2026): Téma dňa → Včerajšia téma
		$wpdb->update( $T, array( 'name' => 'Včerajšia téma', 'descr' => 'Každé ráno jeden včerajší článok z hedlajner.sk na debatu' ), array( 'id' => $id ) );
	}
	return $id;
}
add_action( 'init', 'myc_topic_room_id', 32 );

/** Kto tému zverejní: asistent Hedlajner, inak prvý správca webu. */
function myc_topic_author() {
	if ( function_exists( 'mhr_bot' ) && mhr_bot() ) {
		return (int) mhr_bot();
	}
	$a = get_users( array( 'role' => 'administrator', 'number' => 1, 'orderby' => 'ID', 'order' => 'ASC', 'fields' => 'ID' ) );
	return $a ? (int) $a[0] : 0;
}

/** Kandidáti na tému: najnovšie zverejnené články. */
function myc_topic_recent( $n = 12, $days = 7 ) {
	return get_posts( array(
		'post_type'        => 'post',
		'post_status'      => 'publish',
		'posts_per_page'   => $n,
		'orderby'          => 'date',
		'order'            => 'DESC',
		'date_query'       => array( array( 'after' => $days . ' days ago' ) ),
		'suppress_filters' => false,
		'has_password'     => false,
	) );
}

function myc_topic_pick() {
	$c = myc_topic_cfg();
	if ( $c['next'] && 'publish' === get_post_status( (int) $c['next'] ) ) {
		return get_post( (int) $c['next'] );
	}
	// 0.84.0: Včerajšia téma – prednostne článok zverejnený včera (s obrázkom), inak najnovší nepoužitý za 7 dní
	$yday  = wp_date( 'Y-m-d', time() - DAY_IN_SECONDS );
	$used  = array_map( 'intval', (array) $c['used'] );
	$yest  = null;
	$yany  = null;
	$any   = null;
	foreach ( myc_topic_recent( 30, 7 ) as $p ) {
		if ( in_array( (int) $p->ID, $used, true ) ) {
			continue;
		}
		if ( ! $any ) {
			$any = $p;
		}
		if ( get_the_date( 'Y-m-d', $p ) === $yday ) {
			if ( ! $yany ) {
				$yany = $p;
			}
			if ( ! $yest && has_post_thumbnail( $p ) ) {
				$yest = $p;
			}
		}
	}
	return $yest ? $yest : ( $yany ? $yany : $any );
}

/** Zverejní tému dňa (článok $post alebo vybraný automaticky). Vráti id správy alebo WP_Error. */
function myc_topic_publish( $post = null ) {
	global $wpdb;
	$rid  = myc_topic_room_id();
	$room = $rid ? myc_room( $rid ) : null;
	$uid  = myc_topic_author();
	$post = $post ? $post : myc_topic_pick();
	if ( ! $room || ! (int) $room['active'] || ! $uid ) {
		return new WP_Error( 'myc_topic', 'Miestnosť Včerajšia téma alebo autor nie je dostupný.' );
	}
	if ( ! $post ) {
		return new WP_Error( 'myc_topic', 'Nie je nový článok na včerajšiu tému.' );
	}
	$ex = trim( wp_strip_all_tags( get_the_excerpt( $post ) ) );
	$ex = preg_replace( '/\s+/u', ' ', $ex );
	if ( mb_strlen( $ex ) > 220 ) {
		$ex = rtrim( mb_substr( $ex, 0, 217 ) ) . '…';
	}
	$title = html_entity_decode( get_the_title( $post ), ENT_QUOTES, 'UTF-8' );
	$text  = '🗞️ **Včerajšia téma:** ' . $title . "\n" . get_permalink( $post ) . ( '' !== $ex ? "\n\n" . $ex : '' ) . "\n\nČo si o tom myslíte? 💬 Diskutujte vo vlákne pod touto správou.";
	$wpdb->insert( myc_t( 'messages' ), array( 'room_id' => (int) $room['id'], 'user_id' => $uid, 'guest' => '', 'nick' => '', 'body' => myc_encrypt( $text ), 'created' => time(), 'e2e' => 0, 'exp' => 0, 'reply_to' => 0 ) );
	$id = (int) $wpdb->insert_id;
	if ( ! $id ) {
		return new WP_Error( 'myc_topic', 'Správa sa neuložila.' );
	}
	// pripnutá je len aktuálna téma
	$c    = myc_topic_cfg();
	$pins = array_values( array_diff( myc_pins( $room['id'] ), array( (int) $c['last_msg'] ) ) );
	array_unshift( $pins, $id );
	myc_pins( $room['id'], array_slice( $pins, 0, 25 ) );
	$c['used']      = array_slice( array_merge( array( (int) $post->ID ), array_map( 'intval', (array) $c['used'] ) ), 0, 60 );
	$c['last_msg']  = $id;
	$c['last_post'] = (int) $post->ID;
	$c['last_t']    = time();
	$c['next']      = 0;
	myc_topic_save( $c );
	do_action( 'myc_sent', $id, $room, $uid, $text, false, 0, myc_name( $uid ) ); // upozornenia
	myc_bump();
	return $id;
}

/* ------------------------------------------------------------------ každé ráno o 7:30 */

function myc_topic_next_ts() {
	$tz = wp_timezone();
	$d  = new DateTime( 'today 07:30', $tz );
	if ( $d->getTimestamp() <= time() ) {
		$d->modify( '+1 day' );
	}
	return $d->getTimestamp();
}

/* 1.0.8 (Robo 30. 11. 2026): automatické ranné zverejňovanie Včerajšej témy zrušené aj s miestnosťou – plán sa zmaže. */
add_action( 'init', function () {
	if ( wp_next_scheduled( 'myc_topic_daily' ) ) {
		wp_clear_scheduled_hook( 'myc_topic_daily' );
	}
}, 33 );
add_action( 'myc_topic_daily', '__return_null' );

/* ------------------------------------------------------------------ správa (len správca webu) */

add_action( 'rest_api_init', function () {
	$adm = function () {
		return current_user_can( 'manage_options' );
	};
	register_rest_route( 'my-chat/v1', '/topic', array(
		array( 'methods' => 'GET', 'callback' => 'myc_rest_topic', 'permission_callback' => $adm ),
		array( 'methods' => 'POST', 'callback' => 'myc_rest_topic_set', 'permission_callback' => $adm ),
	) );
} );

function myc_rest_topic() {
	$c    = myc_topic_cfg();
	$used = array_map( 'intval', (array) $c['used'] );
	$auto = myc_topic_pick();
	return rest_ensure_response( array(
		'on'     => (bool) $c['on'],
		'next'   => (int) $c['next'],
		'auto'   => $auto ? (int) $auto->ID : 0,
		'at'     => wp_date( 'j. n. H:i', (int) wp_next_scheduled( 'myc_topic_daily' ) ),
		'last'   => $c['last_post'] ? array( 'title' => html_entity_decode( get_the_title( (int) $c['last_post'] ), ENT_QUOTES, 'UTF-8' ), 't' => wp_date( 'j. n. H:i', (int) $c['last_t'] ) ) : null,
		'recent' => array_map( function ( $p ) use ( $used ) {
			return array( 'id' => (int) $p->ID, 'title' => html_entity_decode( get_the_title( $p ), ENT_QUOTES, 'UTF-8' ), 'date' => get_the_date( 'j. n. H:i', $p ), 'used' => in_array( (int) $p->ID, $used, true ) );
		}, myc_topic_recent( 12, 7 ) ),
	) );
}

function myc_rest_topic_set( WP_REST_Request $req ) {
	$c = myc_topic_cfg();
	if ( null !== $req->get_param( 'on' ) ) {
		$c['on'] = $req->get_param( 'on' ) ? 1 : 0;
	}
	if ( null !== $req->get_param( 'next' ) ) {
		$n         = (int) $req->get_param( 'next' );
		$c['next'] = $n && 'post' === get_post_type( $n ) ? $n : 0;
	}
	myc_topic_save( $c );
	if ( $req->get_param( 'now' ) ) {
		$p = (int) $req->get_param( 'now' );
		$r = myc_topic_publish( $p > 0 && 'post' === get_post_type( $p ) ? get_post( $p ) : null );
		if ( is_wp_error( $r ) ) {
			return myc_err( 'myc_topic', $r->get_error_message(), 400 );
		}
	}
	return myc_rest_topic();
}
