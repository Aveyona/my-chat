<?php
/**
 * My Chat: tabuľky.
 * {prefix}myc_rooms     miestnosti (kind room: skupina general alebo snooker), vlastné kanály (kind channel) a súkromné rozhovory (kind dm)
 *                       s vlastnosťami: viditeľnosť, len na čítanie, tajná komunikácia (mazanie po keep sekundách), šifrovaná, pozvánka
 * {prefix}myc_members   členovia kanálov a rozhovorov (rola owner, mod, member)
 * {prefix}myc_messages  správy: text je zašifrovaný (crypto.php), po 24 hodinách sa mažú
 * {prefix}myc_presence  kto je online (posledný dopyt prihláseného)
 * {prefix}myc_reports   nahlásené správy
 * {prefix}myc_guests    hostia (neprihlásení s prezývkou): počet správ za deň, zablokovanie
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_DB = 31; // 1.0.82: Tajný kanál zrušený, Tajná miestnosť a Spovednica v Spoločnosti pod Vojnou
const MYC_E2E_KEEP = 2 * HOUR_IN_SECONDS; // (už sa nepoužíva na mazanie: šifrované sa mažú len podľa miestnosti alebo časovača)
const MYC_KEEP = DAY_IN_SECONDS; // okno pre počty správ (za 24 h) a prehľad v administrácii; mazanie len podľa keep miestnosti
const MYC_ONLINE = 75; // online = celý dopyt za posledných 75 s (prehliadač ho posiela aspoň raz za 30 s)

function myc_t( $name ) {
	global $wpdb;
	return $wpdb->prefix . 'myc_' . $name;
}

function myc_install() {
	global $wpdb;
	require_once ABSPATH . 'wp-admin/includes/upgrade.php';
	$c = $wpdb->get_charset_collate();
	dbDelta( 'CREATE TABLE ' . myc_t( 'rooms' ) . " (
		id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
		slug varchar(60) NOT NULL,
		name varchar(80) NOT NULL,
		grp varchar(20) NOT NULL DEFAULT 'general',
		descr varchar(190) NOT NULL DEFAULT '',
		sort int(11) NOT NULL DEFAULT 0,
		active tinyint(1) NOT NULL DEFAULT 1,
		kind varchar(10) NOT NULL DEFAULT 'room',
		owner bigint(20) unsigned NOT NULL DEFAULT 0,
		vis varchar(10) NOT NULL DEFAULT 'public',
		ro tinyint(1) NOT NULL DEFAULT 0,
		secret tinyint(1) NOT NULL DEFAULT 0,
		keep int(10) unsigned NOT NULL DEFAULT 0,
		e2ee tinyint(1) NOT NULL DEFAULT 0,
		voices text NULL,
		guest_read tinyint(1) NOT NULL DEFAULT 0,
		code varchar(16) NOT NULL DEFAULT '',
		icon varchar(16) NOT NULL DEFAULT '',
		created int(10) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (id),
		UNIQUE KEY slug (slug),
		KEY kind (kind,vis)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'members' ) . " (
		room_id bigint(20) unsigned NOT NULL,
		user_id bigint(20) unsigned NOT NULL,
		role varchar(10) NOT NULL DEFAULT 'member',
		joined int(10) unsigned NOT NULL DEFAULT 0,
		muted tinyint(1) NOT NULL DEFAULT 0,
		PRIMARY KEY  (room_id,user_id),
		KEY user_id (user_id)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'messages' ) . " (
		id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
		room_id bigint(20) unsigned NOT NULL,
		user_id bigint(20) unsigned NOT NULL,
		guest char(16) NOT NULL DEFAULT '',
		nick varchar(40) NOT NULL DEFAULT '',
		body mediumtext NOT NULL,
		created int(10) unsigned NOT NULL,
		e2e tinyint(1) NOT NULL DEFAULT 0,
		exp int(10) unsigned NOT NULL DEFAULT 0,
		exp_lock tinyint(1) NOT NULL DEFAULT 0,
		edited int(10) unsigned NOT NULL DEFAULT 0,
		reply_to bigint(20) unsigned NOT NULL DEFAULT 0,
		deleted int(10) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (id),
		KEY room (room_id,id),
		KEY created (created)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'presence' ) . " (
		user_id bigint(20) unsigned NOT NULL,
		seen int(10) unsigned NOT NULL,
		room_id bigint(20) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (user_id),
		KEY seen (seen)
	) $c;" );
	// 1.0.65: hostia s otvoreným chatom (kto je online) – kľúč prezývky alebo prehliadača, žiadne osobné údaje
	dbDelta( 'CREATE TABLE ' . myc_t( 'gpresence' ) . " (
		k char(32) NOT NULL,
		nick varchar(60) NOT NULL DEFAULT '',
		seen int(10) unsigned NOT NULL,
		room_id bigint(20) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (k),
		KEY seen (seen)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'reports' ) . " (
		id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
		msg_id bigint(20) unsigned NOT NULL,
		room_id bigint(20) unsigned NOT NULL,
		author_id bigint(20) unsigned NOT NULL,
		guest char(16) NOT NULL DEFAULT '',
		nick varchar(40) NOT NULL DEFAULT '',
		user_id bigint(20) unsigned NOT NULL,
		body text NOT NULL,
		created int(10) unsigned NOT NULL,
		done tinyint(1) NOT NULL DEFAULT 0,
		PRIMARY KEY  (id),
		KEY done (done)
	) $c;" );
	dbDelta( 'CREATE TABLE ' . myc_t( 'guests' ) . " (
		gid char(16) NOT NULL,
		nick varchar(40) NOT NULL,
		ip char(16) NOT NULL DEFAULT '',
		created int(10) unsigned NOT NULL,
		day char(10) NOT NULL DEFAULT '',
		cnt int(11) NOT NULL DEFAULT 0,
		banned tinyint(1) NOT NULL DEFAULT 0,
		mute int(10) unsigned NOT NULL DEFAULT 0,
		PRIMARY KEY  (gid),
		KEY ip (ip)
	) $c;" );
	if ( myc_ui_full() && ! (int) $wpdb->get_var( 'SELECT COUNT(*) FROM ' . myc_t( 'rooms' ) ) ) { // 1.0.31: v režime jadra bez predvolených miestností
		$rooms = array(
			array( 'hlavna', 'Hlavná', 'general', 'Čokoľvek, privítanie nových' ),
			array( 'hedlajner', 'Hedlajner', 'general', 'Debata k článkom a správam na webe' ),
			array( 'oddych', 'Oddych a zábava', 'general', 'Voľná debata, hudba, filmy, vtipy' ),
			array( 'pomoc', 'Pomoc a nápady', 'general', 'Otázky k webu, chyby a návrhy' ),
			array( 'snooker', 'Snooker', 'snooker', 'Hlavná snookerová miestnosť' ),
			array( 'super', 'Hľadám súpera', 'snooker', 'Kto si zahrá?' ),
			array( 'profi', 'Profi snooker', 'snooker', 'Turnaje a hráči' ), // 1.0.7: Liga, Tréning a tágá, Diváci zrušené
		);
		foreach ( $rooms as $i => $r ) {
			$wpdb->insert( myc_t( 'rooms' ), array( 'slug' => $r[0], 'name' => $r[1], 'grp' => $r[2], 'descr' => $r[3], 'sort' => $i * 10, 'active' => 1 ) );
		}
	}
	// poistka: stĺpce šifrovaných správ
	$mc = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'messages' ) );
	if ( $mc && ! in_array( 'e2e', $mc, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'messages' ) . ' ADD COLUMN e2e tinyint(1) NOT NULL DEFAULT 0, ADD COLUMN exp int(10) unsigned NOT NULL DEFAULT 0, MODIFY body mediumtext NOT NULL' );
	}
	$mc = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'messages' ) );
	if ( $mc && ! in_array( 'exp_lock', $mc, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'messages' ) . ' ADD COLUMN exp_lock tinyint(1) NOT NULL DEFAULT 0' ); // časovač nastavil správca, autor ho nemení
	}
	$mc = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'messages' ) );
	if ( $mc && ! in_array( 'reply_to', $mc, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'messages' ) . ' ADD COLUMN reply_to bigint(20) unsigned NOT NULL DEFAULT 0' ); // odpoveď na správu (id pôvodnej)
	}
	if ( $mc && ! in_array( 'edited', $mc, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'messages' ) . ' ADD COLUMN edited int(10) unsigned NOT NULL DEFAULT 0' ); // kedy autor správu naposledy upravil
	}
	if ( myc_ui_full() ) {
		myc_seed_hedlajner_rooms(); // 1.0.31: miestnosti a prechody Hedlajner (Spoločnosť, Tajný kanál…) len v plnom režime
	}
	// pôvodné miestnosti
	$cols = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'rooms' ) );
	if ( in_array( 'kind', $cols, true ) ) {
		$wpdb->query( 'UPDATE ' . myc_t( 'rooms' ) . " SET created = 1 WHERE kind = 'room' AND created = 0" );
	}
	// 0.16.0: miestnosť Upozornenia (oznamy správcu) je zrušená (skrytá); neprihlásení čítajú Všeobecné, Správy a
	// Spoločnosť (písať nemôžu), v zozname je o tom žltý výkričník. Raz pri prechode, neskoršie zmeny sa neprepisujú.
	if ( ! get_option( 'myc_guest_public' ) ) {
		$T = myc_t( 'rooms' );
		$wpdb->query( "UPDATE $T SET active = 0 WHERE slug = 'upozornenia'" ); // phpcs:ignore
		$wpdb->query( "UPDATE $T SET guest_read = IF(grp IN ('general', 'news', 'society') AND e2ee = 0 AND secret = 0, 1, 0) WHERE kind = 'room'" ); // phpcs:ignore
		update_option( 'myc_guest_public', 1, false );
	}
	// 0.42.1: neprihlásení vidia len Všeobecné (a vysielačku, kanály 1–4); Správy a Spoločnosť len prihlásení. Raz pri prechode.
	if ( ! get_option( 'myc_guest_general' ) ) {
		$T = myc_t( 'rooms' );
		$wpdb->query( "UPDATE $T SET guest_read = IF(grp = 'general' AND e2ee = 0 AND secret = 0, 1, 0) WHERE kind = 'room'" ); // phpcs:ignore
		update_option( 'myc_guest_general', 1, false );
	}
	// 0.17.0: samy sa mažú len správy v Tajnej miestnosti (po hodine); ostatné miestnosti predvolene nemažú,
	// mazanie si každý zapne časovačom ⏳ pri písaní. Raz pri prechode.
	if ( ! get_option( 'myc_keep_off' ) ) {
		$T = myc_t( 'rooms' );
		$wpdb->query( "UPDATE $T SET keep = 0, secret = 0 WHERE kind = 'room' AND slug <> 'tajna'" ); // phpcs:ignore
		$wpdb->query( $wpdb->prepare( "UPDATE $T SET keep = %d, secret = 1 WHERE slug = 'tajna'", HOUR_IN_SECONDS ) ); // phpcs:ignore
		update_option( 'myc_keep_off', 1, false );
	}
	// 0.19.3: ani Tajná miestnosť sa sama nemaže (šifrovanie neznamená mazanie). Raz pri prechode.
	if ( ! get_option( 'myc_tajna_keep_off' ) ) {
		$wpdb->query( 'UPDATE ' . myc_t( 'rooms' ) . " SET keep = 0, secret = 0 WHERE slug = 'tajna'" ); // phpcs:ignore
		update_option( 'myc_tajna_keep_off', 1, false );
	}
	// 0.23.0: hlas je v každej miestnosti (hlasové podmiestnosti, stĺpec voices); samostatná skupina Hlasové kanály je zrušená
	$rc = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'rooms' ) );
	if ( $rc && ! in_array( 'voices', $rc, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'rooms' ) . ' ADD COLUMN voices text NULL' ); // JSON [{k, n, max}], prázdne = jedna podmiestnosť Hlas
	}
	$wpdb->query( 'UPDATE ' . myc_t( 'rooms' ) . " SET active = 0 WHERE grp = 'voice'" ); // phpcs:ignore
	$mc = (array) $wpdb->get_col( 'SHOW COLUMNS FROM ' . myc_t( 'messages' ) );
	if ( $mc && ! in_array( 'deleted', $mc, true ) ) {
		$wpdb->query( 'ALTER TABLE ' . myc_t( 'messages' ) . ' ADD COLUMN deleted int(10) unsigned NOT NULL DEFAULT 0' ); // zmazaná správa: ostane „Správa bola vymazaná“
	}
	update_option( 'myc_db', MYC_DB, false );
	if ( ! wp_next_scheduled( 'myc_cleanup' ) ) {
		wp_schedule_event( time() + 300, 'hourly', 'myc_cleanup' );
	}
}

/** Miestnosti a prechody rozhrania Hedlajner (Správy, Spoločnosť, Tajný kanál…). Len v plnom režime (myc_ui_full). */
function myc_seed_hedlajner_rooms() {
	global $wpdb;
	// skupina Správy (spravodajstvo, nad Snookerom): doplní sa aj do existujúceho chatu
	$news = array(
		// 0.84.1 (Robo 18. 11. 2026): ako rubriky webu – Domáce, Svet, Tech, Vojna, Drive, Haluze; Ekonomika a Šport skryté
		array( 'domace', 'Domáce', 'Čo sa deje na Slovensku', 30 ),
		array( 'svet', 'Svet', 'Zahraničie a svetové udalosti', 31 ),
		array( 'tech', 'Tech', 'Technológie, internet, veda, hry', 32 ),
		array( 'vojna', 'Vojna', 'Vojny a konflikty vo svete – Ukrajina, Blízky východ a ďalšie', 33 ),
		array( 'drive', 'Drive', 'Autá, doprava, elektromobily a cesty', 34 ),
		array( 'haluze', 'Haluze', 'Kuriozity, vtipné a zvláštne správy z médií', 35 ),
	);
	if ( ! get_option( 'myc_news_v2' ) ) {
		$T = myc_t( 'rooms' );
		$M = myc_t( 'messages' );
		foreach ( $news as $n ) {
			$wpdb->update( $T, array( 'sort' => $n[3] ), array( 'slug' => $n[0], 'kind' => 'room' ) );
		}
		// zrušené: správy Ekonomiky prejdú do Drahoty a daní, Športu do Oddychu a zábavy
		foreach ( array( 'ekonomika' => 'drahota', 'sport' => 'oddych' ) as $from => $to ) {
			$fid = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $T WHERE slug = %s AND kind = 'room'", $from ) ); // phpcs:ignore
			$tid = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $T WHERE slug = %s AND kind = 'room'", $to ) ); // phpcs:ignore
			if ( $fid ) {
				if ( $tid ) {
					$wpdb->query( $wpdb->prepare( "UPDATE $M SET room_id = %d WHERE room_id = %d", $tid, $fid ) ); // phpcs:ignore
				}
				$wpdb->update( $T, array( 'active' => 0 ), array( 'id' => $fid ) );
			}
		}
		update_option( 'myc_news_v2', 1, false );
	}
	// 0.99.3 (Robo 23. 11. 2026): skupina Správy zrušená aj so správami – už sa nezakladá (myc_news_gone)
	// Tajná miestnosť (skupina Bezpečnosť, pod Snookerom): šifrovaná, správy sa mažú po hodine, len pre prihlásených
	// skupina Spoločnosť (spoločenské témy, medzi Správami a Snookerom), mazanie po 24 hodinách
	// 0.71.0 (Robo 17. 11. 2026): nové témy – konšpirácie, hoaxy, podvody, záhady, drahota, AI; Doprava, Príroda a Kultúra zrušené
	// 1.0.8 (Robo 30. 11. 2026): Hudba a Môj región zrušené aj so správami (myc_soc_gone) – už sa nezakladajú
	$soc = array(
		array( 'politika', 'Politika a moc', 'Vláda, opozícia, voľby, kto s kým a proti komu' ),
		array( 'drahota', 'Drahota a dane', 'Ceny, energie, odvody a ako ušetriť' ),
		array( 'investovanie', 'Investovanie a krypto', 'Akcie, ETF, krypto, sporenie – skúsenosti a názory, nie finančné rady' ),
		array( 'bazar', 'Bazár', 'Predám, kúpim, darujem, vymením – inzeráty od ľudí z chatu' ),
		array( 'zahady', 'Záhady a nevysvetlené', 'UFO, paranormálne javy, historické záhady' ),
		array( 'spiritualita', 'Spiritualita a mystika', 'Duchovné cesty, meditácia, energie, mystika a sebapoznanie' ), // 1.0.21
		array( 'zdravotnictvo', 'Zdravie a medicína', 'Nemocnice, lekári, lieky, alternatívna liečba' ),
		array( 'konspiracie', 'Konšpirácie', 'Teórie a čo sa tají – názory, nie overené fakty' ),
		array( 'hoaxy', 'Hoaxy a overovanie', 'Je to pravda? Pošli to sem a spoločne overíme' ),
		array( 'podvody', 'Podvody a varovania', 'Podvodné SMS a hovory, falošné e-shopy, investičné podvody' ), // 1.0.22: presunuté nad AI
		array( 'ai', 'AI a budúcnosť', 'Umelá inteligencia, sledovanie, digitálne peniaze, práca budúcnosti' ),
	);
	// 0.83.1 (Robo 18. 11. 2026): Škola a deti → Investovanie a krypto (tá istá miestnosť, nový názov) a výmena poradia s Konšpiráciami
	if ( ! get_option( 'myc_society_v3' ) ) {
		$T   = myc_t( 'rooms' );
		$sid = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'skolstvo'" ); // phpcs:ignore
		$kid = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'konspiracie'" ); // phpcs:ignore
		if ( $sid && ! $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'investovanie'" ) ) { // phpcs:ignore
			$ss = (int) $wpdb->get_var( $wpdb->prepare( "SELECT sort FROM $T WHERE id = %d", $sid ) ); // phpcs:ignore
			$ks = $kid ? (int) $wpdb->get_var( $wpdb->prepare( "SELECT sort FROM $T WHERE id = %d", $kid ) ) : $ss; // phpcs:ignore
			$wpdb->update( $T, array( 'slug' => 'investovanie', 'name' => 'Investovanie a krypto', 'descr' => 'Akcie, ETF, krypto, sporenie – skúsenosti a názory, nie finančné rady', 'sort' => $ks ), array( 'id' => $sid ) );
			if ( $kid ) {
				$wpdb->update( $T, array( 'sort' => $ss ), array( 'id' => $kid ) );
			}
		}
		update_option( 'myc_society_v3', 1, false );
	}
	// 0.83.8 (Robo 18. 11. 2026): Bývanie a reality → Hudba (tá istá miestnosť, nový názov, rovnaké miesto v zozname)
	if ( ! get_option( 'myc_society_v4' ) ) {
		$T   = myc_t( 'rooms' );
		$bid = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'byvanie'" ); // phpcs:ignore
		if ( $bid && ! $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'hudba'" ) ) { // phpcs:ignore
			$wpdb->update( $T, array( 'slug' => 'hudba', 'name' => 'Hudba', 'descr' => 'Novinky, koncerty, obľúbené pesničky a čo práve počúvaš' ), array( 'id' => $bid ) );
		}
		update_option( 'myc_society_v4', 1, false );
	}
	// 0.83.9 (Robo 18. 11. 2026): Hoaxy a overovanie nižšie, hneď pod Konšpirácie – poradie Spoločnosti podľa zoznamu $soc
	if ( ! get_option( 'myc_society_v5' ) ) {
		foreach ( $soc as $i => $n ) {
			$wpdb->update( myc_t( 'rooms' ), array( 'sort' => 37 + $i ), array( 'slug' => $n[0], 'kind' => 'room' ) );
		}
		update_option( 'myc_society_v5', 1, false );
	}
	// 0.84.6 (Robo 18. 11. 2026): nová miestnosť Bazár pod Investovaním a kryptom – vloží ju cyklus nižšie, tu len prečíslovanie
	if ( ! get_option( 'myc_society_v6' ) ) {
		$T = myc_t( 'rooms' );
		if ( ! $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'bazar'" ) ) { // phpcs:ignore
			$wpdb->insert( $T, array( 'slug' => 'bazar', 'name' => 'Bazár', 'grp' => 'society', 'descr' => 'Predám, kúpim, darujem, vymením – inzeráty od ľudí z chatu', 'sort' => 40, 'active' => 1, 'kind' => 'room', 'keep' => 0, 'created' => 1, 'guest_read' => 0 ) );
		}
		foreach ( $soc as $i => $n ) {
			$wpdb->update( $T, array( 'sort' => 37 + $i ), array( 'slug' => $n[0], 'kind' => 'room' ) );
		}
		// pravidlá Bazáru (povinný súhlas)
		$bid = (int) $wpdb->get_var( "SELECT id FROM $T WHERE slug = 'bazar'" ); // phpcs:ignore
		$all = (array) get_option( 'myc_rules', array() );
		if ( $bid && empty( $all[ $bid ]['list'] ) ) {
			$all[ $bid ] = array( 'on' => 1, 'ver' => time(), 'list' => array(
				'Jeden inzerát = jedna správa: čo, stav, cena alebo „darujem“, mesto a fotka. Ten istý inzerát najviac raz za deň.',
				'Dohodnite sa v súkromnej správe. Neposielaj zálohy vopred neznámym ľuďom a uprednostni osobné odovzdanie alebo dobierku.',
				'Nezverejňuj čísla účtov, kariet, kódy ani heslá – ani svoje, ani cudzie.',
				'Zakázané: zbrane, drogy, lieky na predpis, alkohol a tabak, falzifikáty, kradnuté veci, zvieratá a služby pre dospelých.',
				'Bez reklamy firiem a e-shopov – Bazár je pre ľudí z chatu.',
				'Podozrivý inzerát alebo podvodníka nahlás (⋯ pri správe); správca ho zmaže a autora môže zablokovať.',
			) );
			update_option( 'myc_rules', $all, false );
		}
		update_option( 'myc_society_v6', 1, false );
	}
	// 1.0.37 (Robo 16. 12. 2026): Bazár neprihlásení nevidia – skupina Spoločnosť sa hosťom nezobrazí
	if ( ! get_option( 'myc_bazar_noguest' ) ) {
		$wpdb->update( myc_t( 'rooms' ), array( 'guest_read' => 0 ), array( 'slug' => 'bazar', 'kind' => 'room' ) );
		update_option( 'myc_bazar_noguest', 1, false );
	}
	$soc_new = ! get_option( 'myc_society_v2' );
	foreach ( $soc as $i => $n ) {
		$id = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . ' WHERE slug = %s', $n[0] ) );
		if ( ! $id ) {
			$wpdb->insert( myc_t( 'rooms' ), array( 'slug' => $n[0], 'name' => $n[1], 'grp' => 'society', 'descr' => $n[2], 'sort' => 37 + $i, 'active' => 1, 'kind' => 'room', 'keep' => 0, 'created' => 1 ) );
		} elseif ( $soc_new ) {
			$wpdb->update( myc_t( 'rooms' ), array( 'name' => $n[1], 'descr' => $n[2], 'sort' => 37 + $i, 'active' => 1 ), array( 'id' => $id ) );
		}
	}
	// 1.0.21 (Robo 1. 12. 2026): nová miestnosť Spiritualita a mystika pod Záhadami – vložil ju cyklus vyššie, tu prečíslovanie
	if ( ! get_option( 'myc_society_v8' ) ) { // v8 (1.0.22): Podvody a varovania nad AI a budúcnosť
		update_option( 'myc_society_v8', 1, false );
		delete_option( 'myc_society_v7' );
	}
	if ( ! get_option( 'myc_society_v7' ) ) {
		foreach ( $soc as $i => $n ) {
			$wpdb->update( myc_t( 'rooms' ), array( 'sort' => 37 + $i ), array( 'slug' => $n[0], 'kind' => 'room' ) );
		}
		update_option( 'myc_society_v7', 1, false );
		if ( function_exists( 'myc_bump' ) ) {
			myc_bump();
		}
	}
	if ( $soc_new ) {
		// zrušené miestnosti sa skryjú, ich správy (aj vlákna) prejdú do Môjho regiónu, kultúra do Oddychu a zábavy
		$T     = myc_t( 'rooms' );
		$M     = myc_t( 'messages' );
		$merge = array( 'doprava' => 'region', 'priroda' => 'region', 'kultura' => 'oddych' );
		foreach ( $merge as $from => $to ) {
			$fid = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $T WHERE slug = %s", $from ) ); // phpcs:ignore
			$tid = (int) $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $T WHERE slug = %s", $to ) ); // phpcs:ignore
			if ( $fid && $tid ) {
				$wpdb->query( $wpdb->prepare( "UPDATE $M SET room_id = %d WHERE room_id = %d", $tid, $fid ) ); // phpcs:ignore
				$wpdb->update( $T, array( 'active' => 0 ), array( 'id' => $fid ) );
			}
		}
		update_option( 'myc_society_v2', 1, false );
	}
	// skupina Tajný kanál: všetky miestnosti šifrované, mazanie po hodine, len prihlásení
	// 1.0.6 (Robo 30. 11. 2026): nepoužívané Počul som, Práca a šéf, Oznamovatelia, Zdravie a psychika, Vzťahy a rodina,
	// Peniaze a dlhy, Súkromie a šifrovanie zrušené (myc_secure_gone) – už sa nezakladajú
	$sec = array(
		array( 'tajna', 'Tajná miestnosť', 'Čokoľvek, čo nemá ostať na serveri' ),
		array( 'spoved', 'Spovednica', 'Čo by si inde nepovedal, bez súdenia' ),
	);
	foreach ( $sec as $i => $n ) {
		// šifrovanie neznamená mazanie: šifrované správy sa samy nemažú (len časovačom ⏳ autora)
		// 1.0.82 (Robo 1. 1. 2027): skupina Tajný kanál zrušená, miestnosti sú v Spoločnosti hneď pod Vojnou (sort 48)
		$f = array( 'name' => $n[1], 'grp' => 'society', 'descr' => $n[2], 'sort' => 49 + $i, 'active' => 1, 'kind' => 'room', 'e2ee' => 1, 'secret' => 0, 'keep' => 0, 'guest_read' => 0, 'created' => 1 );
		$id = $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . ' WHERE slug = %s', $n[0] ) );
		if ( ! $id ) {
			$wpdb->insert( myc_t( 'rooms' ), array_merge( array( 'slug' => $n[0] ), $f ) );
		} elseif ( 'tajna' === $n[0] ) {
			$wpdb->update( myc_t( 'rooms' ), array( 'descr' => $n[2] ), array( 'id' => $id ) );
		}
		if ( $id && ! get_option( 'myc_secure_gone_v2' ) ) {
			$wpdb->update( myc_t( 'rooms' ), array( 'grp' => 'society', 'sort' => 49 + $i, 'guest_read' => 0 ), array( 'id' => $id ) );
		}
	}
	update_option( 'myc_secure_gone_v2', 1, false );
}

add_action( 'plugins_loaded', function () {
	if ( (int) get_option( 'myc_db' ) !== MYC_DB ) {
		myc_install();
	}
} );

/** Mazanie starých správ (každú hodinu; tajná komunikácia s kratším časom sa skrýva aj hneď pri čítaní). */
function myc_cleanup() {
	global $wpdb;
	// mažú sa len správy v miestnostiach a kanáloch s nastaveným časom (pôvodné miestnosti 24 h, tajná komunikácia podľa zakladateľa)
	$wpdb->query( 'DELETE m FROM ' . myc_t( 'messages' ) . ' m JOIN ' . myc_t( 'rooms' ) . ' r ON r.id = m.room_id WHERE r.keep > 0 AND m.created < ' . (int) time() . ' - r.keep' );
	// správy s časovačom: obsah sa zmaže, ostane „Správa sa vymazala po čase“ (deleted = 2)
	$wpdb->query( $wpdb->prepare( 'UPDATE ' . myc_t( 'messages' ) . " SET deleted = 2, body = '', edited = exp, exp = 0 WHERE exp > 0 AND exp < %d", time() ) );
	$wpdb->query( 'DELETE m FROM ' . myc_t( 'messages' ) . ' m LEFT JOIN ' . myc_t( 'rooms' ) . ' r ON r.id = m.room_id WHERE r.id IS NULL' );
	$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . myc_t( 'presence' ) . ' WHERE seen < %d', time() - DAY_IN_SECONDS ) );
	$wpdb->query( $wpdb->prepare( 'DELETE FROM ' . myc_t( 'reports' ) . ' WHERE created < %d', time() - 30 * DAY_IN_SECONDS ) );
	// obrázky z náhľadov odkazov staršie ako 30 dní (pri ďalšom zobrazení sa stiahnu znova); najviac 500 naraz
	$u   = wp_upload_dir();
	$dir = $u['basedir'] . '/my-chat-media/ext';
	if ( is_dir( $dir ) && ! get_transient( 'myc_pv_gc' ) ) {
		set_transient( 'myc_pv_gc', 1, DAY_IN_SECONDS );
		$n = 0;
		foreach ( (array) glob( $dir . '/*.{jpg,png,webp,gif}', GLOB_BRACE ) as $f ) {
			if ( $n >= 500 ) {
				break;
			}
			if ( is_file( $f ) && filemtime( $f ) < time() - 30 * DAY_IN_SECONDS ) {
				wp_delete_file( $f );
				$n++;
			}
		}
	}
}
add_action( 'myc_cleanup', 'myc_cleanup' );

function myc_rooms( $all = false ) {
	global $wpdb;
	$rows = $wpdb->get_results( 'SELECT * FROM ' . myc_t( 'rooms' ) . " WHERE kind = 'room'" . ( $all ? '' : ' AND active = 1' ) . ' ORDER BY sort, id', ARRAY_A );
	if ( $rows && ! $all && function_exists( 'myc_onair_hidden' ) ) {
		$me   = get_current_user_id();
		$rows = array_values( array_filter( $rows, function ( $r ) use ( $me ) {
			return ! myc_onair_hidden( $r, $me ) && ! ( function_exists( 'myc_kicked' ) && myc_kicked( $r, $me ) ); // LIVE vypnutá / vyhodený
		} ) );
	}
	return $rows ? $rows : array();
}

function myc_room( $id ) {
	global $wpdb;
	return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'rooms' ) . ' WHERE id = %d', $id ), ARRAY_A );
}
