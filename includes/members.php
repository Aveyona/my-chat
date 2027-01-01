<?php
/**
 * My Chat: skupiny len pre prihlásených pod Vysielačkou (0.98.0, Robo 22. 11. 2026).
 * 0.98.1: jedna skupina Hedlajner klub so štyrmi miestnosťami; hostia ich v zozname nevidia (guest_read = 0).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Skupiny miestností: kľúč => názov (pre administráciu). */
function myc_room_groups() {
	return array(
		'general'    => 'Všeobecné',
		'club'       => 'Hedlajner klub',
		'society'    => 'Spoločnosť',
		'snooker'    => 'Snooker',
		'trains'     => 'Vlaky',
		'planes'     => 'Lietadlá',
		'secure'     => 'Tajný kanál',
	);
}

add_action( 'init', function () {
	if ( get_option( 'myc_members_v1' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_members_v1', 1, false );
	$rooms = array(
		array( 'klubovna', 'Klubovňa', 'members', 'Pokojnejšia diskusia na rôzne témy', '🛋️' ),
		array( 'nasa-hlavna', 'Prúdnica', 'community', 'Tu sa prúdi o aktuálnych problémoch', '🚒' ),
		array( 'kaviaren', 'Kaviareň', 'formembers', 'Šifrovaný pokec', '☕' ),
	);
	foreach ( $rooms as $i => $r ) {
		if ( $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $T WHERE slug = %s", $r[0] ) ) ) { // phpcs:ignore
			continue;
		}
		$wpdb->insert( $T, array(
			'slug'       => $r[0],
			'name'       => $r[1],
			'grp'        => $r[2],
			'descr'      => $r[3],
			'sort'       => 30 + $i,
			'active'     => 1,
			'kind'       => 'room',
			'keep'       => 0,
			'created'    => time(),
			'guest_read' => 0,
			'icon'       => $r[4],
		) );
	}
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 36 );

/* 0.98.1 (Robo): len jedna skupina – všetky štyri miestnosti do Hedlajner klubu. */
add_action( 'init', function () {
	if ( get_option( 'myc_members_v2' ) || ! get_option( 'myc_members_v1' ) ) {
		return;
	}
	global $wpdb;
	update_option( 'myc_members_v2', 1, false );
	$T = myc_t( 'rooms' );
	foreach ( array( 'klubovna', 'nasa-hlavna', 'kaviaren' ) as $i => $slug ) {
		$wpdb->update( $T, array( 'grp' => 'club', 'sort' => 30 + $i ), array( 'slug' => $slug, 'kind' => 'room' ) );
	}
	$wpdb->query( "UPDATE $T SET grp = 'club' WHERE kind = 'room' AND grp IN ('members', 'community', 'formembers')" ); // phpcs:ignore
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 37 );

/* 0.98.1 (Robo): Naša Hlavná sa volá Prúdnica. */
add_action( 'init', function () {
	if ( get_option( 'myc_members_v3' ) || ! get_option( 'myc_members_v1' ) ) {
		return;
	}
	global $wpdb;
	update_option( 'myc_members_v3', 1, false );
	$wpdb->update( myc_t( 'rooms' ), array( 'name' => 'Prúdnica' ), array( 'slug' => 'nasa-hlavna', 'kind' => 'room' ) );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 38 );

/* 0.98.2 (Robo): Prúdnica prvá (hasiči), Klubovňa druhá – pokojnejšia, pomalý režim 30 s; Kaviareň šifrovaná; Klub zrušený. */
add_action( 'init', function () {
	if ( get_option( 'myc_members_v4' ) || ! get_option( 'myc_members_v1' ) ) {
		return;
	}
	global $wpdb;
	update_option( 'myc_members_v4', 1, false );
	$T = myc_t( 'rooms' );
	$wpdb->update( $T, array( 'name' => 'Prúdnica', 'icon' => '🚒', 'sort' => 29, 'descr' => 'Tu sa prúdi o aktuálnych problémoch' ), array( 'slug' => 'nasa-hlavna', 'kind' => 'room' ) );
	$wpdb->update( $T, array( 'sort' => 30, 'descr' => 'Pokojnejšia diskusia na rôzne témy' ), array( 'slug' => 'klubovna', 'kind' => 'room' ) );
	// miestnosť Klub zrušená (Robo) – aj s prípadnými správami
	$clb = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'klub' AND kind = 'room'" ); // phpcs:ignore
	if ( $clb ) {
		$wpdb->delete( myc_t( 'messages' ), array( 'room_id' => $clb ) );
		$wpdb->delete( myc_t( 'members' ), array( 'room_id' => $clb ) );
		$wpdb->delete( $T, array( 'id' => $clb ) );
	}
	$wpdb->update( $T, array( 'e2ee' => 1 ), array( 'slug' => 'kaviaren', 'kind' => 'room' ) ); // šifrované správy – server ich neprečíta
	$kid = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'klubovna' AND kind = 'room'" ); // phpcs:ignore
	if ( $kid ) {
		$all         = (array) get_option( 'myc_slow', array() );
		$all[ $kid ] = 30; // ďalšia správa najskôr o 30 sekúnd
		update_option( 'myc_slow', $all, false );
	}
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 39 );

/* 0.99.2 (Robo): Kaviareň má popis Šifrovaný pokec. */
add_action( 'init', function () {
	if ( get_option( 'myc_members_v5' ) || ! get_option( 'myc_members_v1' ) ) {
		return;
	}
	global $wpdb;
	update_option( 'myc_members_v5', 1, false );
	$wpdb->update( myc_t( 'rooms' ), array( 'descr' => 'Šifrovaný pokec' ), array( 'slug' => 'kaviaren', 'kind' => 'room' ) );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 40 );

/* 0.99.3 (Robo 23. 11. 2026): skupina Správy (Domáce, Svet, Tech, Vojna, Drive, Haluze, aj skryté Ekonomika a Šport) zrušená aj so všetkými správami. */
add_action( 'init', function () {
	if ( get_option( 'myc_news_gone' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_news_gone', 1, false );
	$ids = array_map( 'intval', (array) $wpdb->get_col( "SELECT id FROM $T WHERE kind = 'room' AND (grp = 'news' OR slug IN ('domace','svet','tech','vojna','drive','haluze','ekonomika','sport'))" ) ); // phpcs:ignore
	if ( ! $ids ) {
		return;
	}
	$in = implode( ',', $ids );
	$M  = myc_t( 'messages' );
	$rx = function_exists( 'myc_rx_table' ) ? myc_rx_table() : '';
	if ( $rx && $wpdb->get_var( "SHOW TABLES LIKE '$rx'" ) ) { // phpcs:ignore
		$wpdb->query( "DELETE x FROM $rx x JOIN $M m ON m.id = x.msg_id WHERE m.room_id IN ($in)" ); // phpcs:ignore
	}
	foreach ( array( 'mentions', 'reports', 'presence', 'members', 'messages' ) as $t ) {
		$tt = myc_t( $t );
		if ( $wpdb->get_var( "SHOW TABLES LIKE '$tt'" ) ) { // phpcs:ignore
			$wpdb->query( "DELETE FROM $tt WHERE room_id IN ($in)" ); // phpcs:ignore
		}
	}
	$wpdb->query( "DELETE FROM $T WHERE id IN ($in)" ); // phpcs:ignore
	update_option( 'myc_news_gone_log', array( 't' => time(), 'rooms' => $ids ), false );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 41 );

/* 1.0.6 (Robo 30. 11. 2026): nepoužívané miestnosti Tajného kanála zrušené aj so správami. Ostáva Tajná miestnosť a Spovednica. */
add_action( 'init', function () {
	if ( get_option( 'myc_secure_gone' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_secure_gone', 1, false );
	$ids = array_map( 'intval', (array) $wpdb->get_col( "SELECT id FROM $T WHERE kind = 'room' AND slug IN ('pocul','praca','oznam','zdravie','vztahy','peniaze','sukromie')" ) ); // phpcs:ignore
	if ( ! $ids ) {
		return;
	}
	$in = implode( ',', $ids );
	$M  = myc_t( 'messages' );
	$n  = (int) $wpdb->get_var( "SELECT COUNT(*) FROM $M WHERE room_id IN ($in)" ); // phpcs:ignore
	$rx = function_exists( 'myc_rx_table' ) ? myc_rx_table() : '';
	if ( $rx && $wpdb->get_var( "SHOW TABLES LIKE '$rx'" ) ) { // phpcs:ignore
		$wpdb->query( "DELETE x FROM $rx x JOIN $M m ON m.id = x.msg_id WHERE m.room_id IN ($in)" ); // phpcs:ignore
	}
	foreach ( array( 'mentions', 'reports', 'presence', 'members', 'messages' ) as $t ) {
		$tt = myc_t( $t );
		if ( $wpdb->get_var( "SHOW TABLES LIKE '$tt'" ) ) { // phpcs:ignore
			$wpdb->query( "DELETE FROM $tt WHERE room_id IN ($in)" ); // phpcs:ignore
		}
	}
	$wpdb->query( "DELETE FROM $T WHERE id IN ($in)" ); // phpcs:ignore
	update_option( 'myc_secure_gone_log', array( 't' => time(), 'rooms' => $ids, 'msgs' => $n ), false );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 41 );

/* 1.0.7 (Robo 30. 11. 2026): nepoužívané snookerové miestnosti Liga, Tréning a tágá a Diváci zrušené aj so správami. */
add_action( 'init', function () {
	if ( get_option( 'myc_snkrooms_gone' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_snkrooms_gone', 1, false );
	$ids = array_map( 'intval', (array) $wpdb->get_col( "SELECT id FROM $T WHERE kind = 'room' AND slug IN ('liga','trening','divaci')" ) ); // phpcs:ignore
	if ( ! $ids ) {
		return;
	}
	$in = implode( ',', $ids );
	$M  = myc_t( 'messages' );
	$n  = (int) $wpdb->get_var( "SELECT COUNT(*) FROM $M WHERE room_id IN ($in)" ); // phpcs:ignore
	$rx = function_exists( 'myc_rx_table' ) ? myc_rx_table() : '';
	if ( $rx && $wpdb->get_var( "SHOW TABLES LIKE '$rx'" ) ) { // phpcs:ignore
		$wpdb->query( "DELETE x FROM $rx x JOIN $M m ON m.id = x.msg_id WHERE m.room_id IN ($in)" ); // phpcs:ignore
	}
	foreach ( array( 'mentions', 'reports', 'presence', 'members', 'messages' ) as $t ) {
		$tt = myc_t( $t );
		if ( $wpdb->get_var( "SHOW TABLES LIKE '$tt'" ) ) { // phpcs:ignore
			$wpdb->query( "DELETE FROM $tt WHERE room_id IN ($in)" ); // phpcs:ignore
		}
	}
	$wpdb->query( "DELETE FROM $T WHERE id IN ($in)" ); // phpcs:ignore
	update_option( 'myc_snkrooms_gone_log', array( 't' => time(), 'rooms' => $ids, 'msgs' => $n ), false );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 41 );

/* 1.0.8 (Robo 30. 11. 2026): Spoločnosť – Včerajšia téma, Hudba a Môj región zrušené aj so správami (aj vlákna). */
add_action( 'init', function () {
	if ( get_option( 'myc_soc_gone' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_soc_gone', 1, false );
	$ids = array_map( 'intval', (array) $wpdb->get_col( "SELECT id FROM $T WHERE kind = 'room' AND slug IN ('tema-dna','hudba','region')" ) ); // phpcs:ignore
	if ( ! $ids ) {
		return;
	}
	$in = implode( ',', $ids );
	$M  = myc_t( 'messages' );
	$n  = (int) $wpdb->get_var( "SELECT COUNT(*) FROM $M WHERE room_id IN ($in)" ); // phpcs:ignore
	$rx = function_exists( 'myc_rx_table' ) ? myc_rx_table() : '';
	if ( $rx && $wpdb->get_var( "SHOW TABLES LIKE '$rx'" ) ) { // phpcs:ignore
		$wpdb->query( "DELETE x FROM $rx x JOIN $M m ON m.id = x.msg_id WHERE m.room_id IN ($in)" ); // phpcs:ignore
	}
	foreach ( array( 'mentions', 'reports', 'presence', 'members', 'messages' ) as $t ) {
		$tt = myc_t( $t );
		if ( $wpdb->get_var( "SHOW TABLES LIKE '$tt'" ) ) { // phpcs:ignore
			$wpdb->query( "DELETE FROM $tt WHERE room_id IN ($in)" ); // phpcs:ignore
		}
	}
	$wpdb->query( "DELETE FROM $T WHERE id IN ($in)" ); // phpcs:ignore
	update_option( 'myc_soc_gone_log', array( 't' => time(), 'rooms' => $ids, 'msgs' => $n ), false );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 41 );

/* 1.0.0 (Robo 24. 11. 2026): staré správy zo Školy a detí (miestnosť je od 18. 11. 14:25 Investovanie a krypto) zmazané natrvalo. */
add_action( 'init', function () {
	if ( get_option( 'myc_skola_gone' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	$M = myc_t( 'messages' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_skola_gone', 1, false );
	$rid = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'investovanie' AND kind = 'room'" ); // phpcs:ignore
	if ( ! $rid ) {
		return;
	}
	$cut = 1795009200; // 18. 11. 2026 14:40 – premenovanie Škola a deti → Investovanie a krypto
	$ids = array_map( 'intval', (array) $wpdb->get_col( $wpdb->prepare( "SELECT id FROM $M WHERE room_id = %d AND created < %d", $rid, $cut ) ) ); // phpcs:ignore
	if ( ! $ids ) {
		update_option( 'myc_skola_gone_log', array( 't' => time(), 'n' => 0 ), false );
		return;
	}
	$in  = implode( ',', $ids );
	$all = array_map( 'intval', (array) $wpdb->get_col( "SELECT id FROM $M WHERE id IN ($in) OR (room_id = $rid AND thread IN ($in))" ) ); // phpcs:ignore
	$in  = implode( ',', $all );
	$rx  = function_exists( 'myc_rx_table' ) ? myc_rx_table() : '';
	if ( $rx && $wpdb->get_var( "SHOW TABLES LIKE '$rx'" ) ) { // phpcs:ignore
		$wpdb->query( "DELETE FROM $rx WHERE msg_id IN ($in)" ); // phpcs:ignore
	}
	$mt = myc_t( 'mentions' );
	if ( $wpdb->get_var( "SHOW TABLES LIKE '$mt'" ) ) { // phpcs:ignore
		$wpdb->query( "DELETE FROM $mt WHERE msg_id IN ($in)" ); // phpcs:ignore
	}
	$wpdb->query( "DELETE FROM $M WHERE id IN ($in)" ); // phpcs:ignore
	update_option( 'myc_skola_gone_log', array( 't' => time(), 'n' => count( $all ) ), false );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 42 );

/* 1.0.75 (Robo 25. 12. 2026): skupina Vlaky – miestnosti Vlaky a Nahlásenie poruchy, píše sa do nich aj z hry My Trains. */
add_action( 'init', function () {
	if ( get_option( 'myc_trains_v1' ) || ! myc_ui_full() ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_trains_v1', 1, false );
	$sort = (int) $wpdb->get_var( "SELECT MAX(sort) FROM $T WHERE kind = 'room' AND grp = 'snooker'" ); // phpcs:ignore
	myc_api_room_ensure( 'vlaky', array( 'name' => 'Vlaky', 'descr' => 'Železnica, rušne a hra My Trains', 'grp' => 'trains', 'sort' => $sort + 1, 'icon' => '🚂' ) );
	myc_api_room_ensure( 'vlaky-porucha', array( 'name' => 'Nahlásenie poruchy', 'descr' => 'Poruchy vlakov a chyby v hre My Trains, píše sa aj priamo z vlaku', 'grp' => 'trains', 'sort' => $sort + 2, 'icon' => '🛠️' ) );
}, 42 );

/* 1.0.81 (Robo 1. 1. 2027): skupina Lietadlá hneď pod Vlakmi – miestnosti Lietadlá a Nahlásenie poruchy pre hru My Planes. Miestnosti Letisko a Misie pridáva hra. */
add_action( 'init', function () {
	if ( get_option( 'myc_planes_v1' ) || ! get_option( 'myc_trains_v1' ) || ! myc_ui_full() ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_planes_v1', 1, false );
	$sort = (int) $wpdb->get_var( "SELECT MAX(sort) FROM $T WHERE kind = 'room' AND grp IN ('snooker', 'trains')" ); // phpcs:ignore
	myc_api_room_ensure( 'lietadla', array( 'name' => 'Lietadlá', 'descr' => 'Lietanie, rogalá, letiská a hra My Planes', 'grp' => 'planes', 'sort' => $sort + 3, 'icon' => '✈️' ) );
	myc_api_room_ensure( 'lietadla-porucha', array( 'name' => 'Nahlásenie poruchy', 'descr' => 'Poruchy strojov a chyby v hre My Planes', 'grp' => 'planes', 'sort' => $sort + 4, 'icon' => '🛠️' ) );
}, 43 );
