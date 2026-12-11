<?php
/**
 * My Chat: miestnosť Vtip dňa (0.93.0, Robo 20. 11. 2026).
 * - Všeobecné, pod Pomocou a nápadmi. Od 0.99.0 len pre prihlásených s potvrdeným vekom 18+ (user meta myj_adult –
 *   rovnaké potvrdenie ako miestnosť Vtipy v My Jokes).
 * - Každé ráno o 8:00 asistent Hedlajner pošle vtip dňa: od 0.99.0 z My Jokes (JokeAPI, preklad My Translator,
 *   so zdrojom), keď My Jokes nie je aktívny, zo zoznamu nižšie (bez opakovania, kým sa neminú).
 * - Zoznam vtipov upravuje správca v My Chat → Nastavenia (oddelené prázdnym riadkom).
 * Voľby: myc_jokes (vlastný zoznam; prázdne = vstavaný), myc_joke_state {i, last_t, last_msg}.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

const MYC_JOKE_SLUG = 'vtip-dna';

/** Vstavané vtipy (slušné, pre všetkých). */
function myc_jokes_builtin() {
	return array(
		"Príde chlap k lekárovi:\n– Pán doktor, všetci ma ignorujú.\n– Ďalší, prosím!",
		"– Mami, v škole mi hovoria, že som zábudlivý.\n– A kto ti to hovorí?\n– Kto mi čo hovorí?",
		"Učiteľka: – Jožko, povedz mi dve zámená.\nJožko: – Kto? Ja?\n– Výborne, jednotka!",
		"– Prečo nosíš na hlave dva klobúky?\n– Lebo ten druhý je náhradný.",
		"Stretnú sa dve ryby. Jedna hovorí: – Čau, ako sa máš?\nDruhá: – Ale, hlboko.",
		"– Pán čašník, v polievke mám muchu!\n– Nekričte tak, lebo ju bude chcieť každý.",
		"Optimista hovorí: horšie to už byť nemôže.\nPesimista: ale môže, môže!",
		"Programátor ide do obchodu. Manželka mu hovorí: „Kúp chlieb, a ak budú mať vajcia, kúp desať.“\nPríde domov s desiatimi chlebmi.",
		"– Ocko, kúpiš mi psa?\n– Nie, budeš sa hrať s mačkou ako všetky normálne deti.\n– Ale my nemáme mačku!\n– No vidíš, ani psa.",
		"Hovorí jedna sviečka druhej: – Dnes večer idem von.\nDruhá: – Tak nezhasni.",
		"– Prečo sa kostlivec nebil?\n– Nemal na to odvahu… ani vnútornosti.",
		"Zubár: – Ako dlho ste neboli u zubára?\nPacient: – Asi tak dlho, ako vy na dovolenke.",
		"– Viete, prečo majú žirafy dlhý krk?\n– Lebo im strašne smrdia nohy.",
		"– Ako sa volá medveď bez zubov?\n– Gumový medvedík.",
		"Šéf: – Prečo meškáte?\nZamestnanec: – Na ceste bola značka „Škola – pomaly“.",
		"– Prečo matematická učebnica nikdy nie je veselá?\n– Lebo má plno problémov.",
		"Rozprávajú sa dve krávy na lúke.\n– Počula si o tej besnote kráv?\n– Mňa sa to netýka, ja som helikoptéra.",
		"– Čo robí upratovačka v kostole?\n– Svätí prach.",
		"Príde žaba do obchodu: – Máte muchy?\nPredavač: – Nie.\nŽaba príde na druhý deň: – Máte muchy?\n– Nie! Ak sa ešte raz opýtaš, priklincujem ťa k dverám!\nTretí deň: – Máte klince?\n– Nie.\n– A muchy?",
		"– Ako zistíš, že sa ti sused vrátil z dovolenky?\n– Wifi zrazu ide pomalšie.",
		"Učiteľ: – Kto bol prvý človek na Mesiaci?\nŽiak: – Neviem, ja som bol na Slovensku.",
		"– Čo povie nula osmičke?\n– Pekný opasok!",
		"Muž v obchode s elektronikou: – Dobrý deň, chcel by som televízor.\nPredavač: – Pre vás nemáme.\n– Prečo?\n– Lebo toto je mikrovlnka.",
		"– Čo robí počítač, keď je hladný?\n– Dá si pár bajtov.",
		"Pýta sa malý Jožko: – Ocko, odkiaľ sa vzali deti?\n– Od bociana.\n– A odkiaľ sa vzal bocian?\n– Choď sa radšej hrať.",
		"Policajt zastaví vodiča: – Viete, že ste išli 120?\n– To je nemožné, vyrazil som len pred desiatimi minútami!",
		"– Aký je rozdiel medzi poštou a lenivým človekom?\n– Pošta aspoň niekedy niečo doručí.",
		"Na hodine biológie: – Jožko, koľko nôh má pavúk?\n– Osem, pani učiteľka.\n– A koľko má stonožka?\n– To záleží, či je po víkende.",
		"– Ako nazveš dinosaura, ktorý veľa spí?\n– Dinochrápus.",
		"Lekár: – Musíte prestať fajčiť, piť a ponocovať.\nPacient: – A čo si zaslúžim, pán doktor?\n– Dlhý a nudný život.",
		"– Prečo sa ceruzka rozplakala?\n– Lebo stratila hrot.",
		"Rozprávajú sa dvaja kamaráti:\n– Včera som kúpil kalendár na dva roky.\n– Prečo?\n– Bola zľava 50 %.",
	);
}

/** Aktuálny zoznam vtipov (vlastný alebo vstavaný). */
function myc_jokes() {
	$own = (string) get_option( 'myc_jokes', '' );
	if ( '' === trim( $own ) ) {
		return myc_jokes_builtin();
	}
	$list = preg_split( "/\r?\n\s*\r?\n/u", trim( $own ) );
	return array_values( array_filter( array_map( 'trim', (array) $list ) ) );
}

function myc_joke_room_id() {
	global $wpdb;
	return (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM ' . myc_t( 'rooms' ) . " WHERE slug = %s AND kind = 'room'", MYC_JOKE_SLUG ) );
}

/** Pošle ďalší vtip dňa. Vráti id správy alebo 0. */
function myc_joke_publish() {
	global $wpdb;
	$rid  = myc_joke_room_id();
	$room = $rid ? myc_room( $rid ) : null;
	$uid  = function_exists( 'myc_topic_author' ) ? myc_topic_author() : 0;
	$list = myc_jokes();
	if ( ! $room || ! (int) $room['active'] || ! $uid || ! $list ) {
		return 0;
	}
	$st   = (array) get_option( 'myc_joke_state', array() );
	$i    = (int) ( $st['i'] ?? 0 ) % count( $list );
	$joke = $list[ $i ];
	$src  = '';
	// Vtip dňa z My Jokes (JokeAPI cez API, preložený) – rovnaký ako na stránke Vtipy.
	if ( function_exists( 'myj_day_joke' ) && function_exists( 'myj_public' ) ) {
		$j = myj_public( myj_day_joke() );
		if ( $j && '' !== trim( $j['a'] ) ) {
			$joke = trim( $j['a'] . ( '' !== trim( $j['b'] ) ? "\n\n– " . $j['b'] : '' ) );
			$src  = "\n\n" . '_Zdroj: ' . $j['source'] . ( $j['edited'] ? '' : ', strojový preklad' . ( 'en' !== $j['lang'] ? ' z jazyka ' . $j['lang_name'] : '' ) ) . '_';
			$i    = (int) ( $st['i'] ?? 0 ) - 1; // zoznam v My Chat sa neposúva
		}
	}
	$more = function_exists( 'myj_page_url' ) ? "\n" . '👉 Ďalšie vtipy (vyše 1 300): ' . myj_page_url() : ''; // odkaz na stránku Vtipy (0.99.1)
	$text = '😂 **Vtip dňa**' . "\n\n" . $joke . $src . "\n\n" . 'Máš lepší? Napíš ho sem 👇 a daj 😂 tým najlepším.' . $more;
	$wpdb->insert( myc_t( 'messages' ), array( 'room_id' => $rid, 'user_id' => $uid, 'guest' => '', 'nick' => '', 'body' => myc_encrypt( $text ), 'created' => time(), 'e2e' => 0, 'exp' => 0, 'reply_to' => 0 ) );
	$id = (int) $wpdb->insert_id;
	if ( ! $id ) {
		return 0;
	}
	update_option( 'myc_joke_state', array( 'i' => $i + 1, 'last_t' => time(), 'last_msg' => $id ), false );
	do_action( 'myc_sent', $id, $room, $uid, $text, false, 0, myc_name( $uid ) );
	myc_bump();
	return $id;
}

/* Založenie miestnosti (raz) pod Pomocou a nápadmi + prvý vtip hneď. */
add_action( 'init', function () {
	if ( get_option( 'myc_joke_v1' ) ) {
		return;
	}
	global $wpdb;
	$T = myc_t( 'rooms' );
	if ( ! $wpdb->get_var( "SHOW TABLES LIKE '$T'" ) ) { // phpcs:ignore
		return;
	}
	update_option( 'myc_joke_v1', 1, false );
	if ( ! myc_joke_room_id() ) {
		$ps = $wpdb->get_var( "SELECT sort FROM $T WHERE slug = 'pomoc' AND kind = 'room'" ); // phpcs:ignore
		$wpdb->insert( $T, array(
			'slug'       => MYC_JOKE_SLUG,
			'name'       => 'Vtip dňa',
			'grp'        => 'general',
			'descr'      => 'Každé ráno jeden vtip – pridaj aj svoj 😂',
			'sort'       => null === $ps ? 9 : (int) $ps + 1,
			'active'     => 1,
			'kind'       => 'room',
			'keep'       => 0,
			'created'    => time(),
			'guest_read' => 0,
			'icon'       => '😂',
		) );
	}
	myc_joke_publish();
}, 34 );

/* Každé ráno o 8:00. */
function myc_joke_next_ts() {
	$d = new DateTime( 'today 08:00', wp_timezone() );
	if ( $d->getTimestamp() <= time() ) {
		$d->modify( '+1 day' );
	}
	return $d->getTimestamp();
}

add_action( 'init', function () {
	if ( ! wp_next_scheduled( 'myc_joke_daily' ) ) {
		wp_schedule_single_event( myc_joke_next_ts(), 'myc_joke_daily' );
	}
}, 35 );

add_action( 'myc_joke_daily', function () {
	wp_schedule_single_event( myc_joke_next_ts(), 'myc_joke_daily' );
	$st = (array) get_option( 'myc_joke_state', array() );
	if ( ! empty( $st['last_t'] ) && time() - (int) $st['last_t'] < 20 * HOUR_IN_SECONDS ) {
		return;
	}
	myc_joke_publish();
} );

/* ---------- 0.99.0: len prihlásení s potvrdeným vekom 18+ ---------- */

/** Miestnosť vyžaduje potvrdenie veku 18+. */
function myc_room_adult( $room ) {
	return $room && 'room' === ( $room['kind'] ?? '' ) && MYC_JOKE_SLUG === ( $room['slug'] ?? '' );
}

/** Používateľ potvrdil vek 18+ (spoločné s My Jokes). */
function myc_age_ok( $uid ) {
	return $uid && (bool) get_user_meta( (int) $uid, 'myj_adult', true );
}

/* Raz: Vtip dňa už nevidia neprihlásení. */
add_action( 'init', function () {
	if ( get_option( 'myc_joke_v2' ) || ! get_option( 'myc_joke_v1' ) ) {
		return;
	}
	global $wpdb;
	update_option( 'myc_joke_v2', 1, false );
	$wpdb->update( myc_t( 'rooms' ), array( 'guest_read' => 0, 'descr' => 'Vtipy zo sveta bez cenzúry, každé ráno jeden – len od 18 rokov 😂' ), array( 'slug' => MYC_JOKE_SLUG, 'kind' => 'room' ) );
	if ( function_exists( 'myc_bump' ) ) {
		myc_bump();
	}
}, 36 );

add_action( 'rest_api_init', function () {
	register_rest_route( 'my-chat/v1', '/age', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function () {
			update_user_meta( get_current_user_id(), 'myj_adult', time() ); // vlastné potvrdenie veku 18+ (čas)
			return rest_ensure_response( array( 'ok' => true ) );
		},
	) );
} );
