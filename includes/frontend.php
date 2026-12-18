<?php
/**
 * My Chat: bublina vpravo dole na každej stránke webu (okrem hier My Snooker a My Rooms, tie majú vlastné stránky
 * bez pätičky webu a chat dostanú s vlastným rozhraním). Filter myc_show_bubble ju vie vypnúť.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

function myc_bubble_on() {
	if ( is_admin() || wp_doing_ajax() || ( defined( 'REST_REQUEST' ) && REST_REQUEST ) || is_feed() || is_embed() ) {
		return false;
	}
	return (bool) apply_filters( 'myc_show_bubble', myc_ui_full() && (int) myc_settings()['bubble'] === 1 ); // 1.0.31: v režime jadra bez bubliny
}

function myc_asset_ver( $f ) {
	$p = MYC_DIR . 'assets/' . $f;
	return MYC_VERSION . '.' . ( file_exists( $p ) ? filemtime( $p ) : 0 );
}

/**
 * 1.0.54: skripty rozšírení iných doplnkov (filter myc_ext_scripts) – adresy bez domény, aby fungovali aj na chat.hedlajner.sk.
 * Skript sa zaregistruje do window.MYC_EXT (tlačidlo pri písaní, karta v správe), pomocníci sú vo window.MYC_API.
 */
function myc_ext_scripts() {
	$out = array();
	foreach ( (array) apply_filters( 'myc_ext_scripts', array() ) as $src ) {
		$src = (string) $src;
		if ( '' !== $src ) {
			$out[] = 0 === strpos( $src, 'http' ) ? (string) wp_parse_url( $src, PHP_URL_PATH ) . ( wp_parse_url( $src, PHP_URL_QUERY ) ? '?' . wp_parse_url( $src, PHP_URL_QUERY ) : '' ) : $src;
		}
	}
	return $out;
}

/** Nastavenie pre skript chatu (aj pre hry, ktoré chat vložia samy). */
function myc_client_config() {
	$uid = get_current_user_id();
	return array(
		'version' => MYC_VERSION,
		'jsver'   => myc_asset_ver( 'chat.js' ), // 0.97.1: porovnanie s verziou na serveri (oznam o novej verzii)
		'rest'    => esc_url_raw( rest_url( 'my-chat/v1/' ) ),
		'nonce'   => $uid ? wp_create_nonce( 'wp_rest' ) : '',
		'ajax'    => wp_parse_url( admin_url( 'admin-ajax.php' ), PHP_URL_PATH ), // 1.0.27: obnova nonce (bez domény = funguje aj na chat.)
		'user'    => $uid ? array( 'id' => $uid, 'name' => myc_name( $uid ) ) : null,
		'login'   => myc_login_url(),
		'privacy' => esc_url_raw( get_privacy_policy_url() ? get_privacy_policy_url() : home_url( '/zasady-ochrany-osobnych-udajov/' ) ), // 0.75.4
		'logout'  => $uid ? wp_specialchars_decode( wp_logout_url( esc_url_raw( home_url( wp_unslash( $_SERVER['REQUEST_URI'] ?? '/' ) ) ) ) ) : '',
		'nbg'     => function_exists( 'myc_newbie_guard_until' ) ? myc_newbie_guard_until( $uid ) : 0, // ochrana nováčika do (0.87.0)
		'onb'     => function_exists( 'myc_onb_todo' ) && myc_onb_todo( $uid ), // sprievodca pre nový účet (0.83.0)
		'gifs'    => $uid && function_exists( 'myc_klipy_key' ) && '' !== myc_klipy_key(), // GIF-y a nálepky KLIPY (0.81.0)
		'live'    => function_exists( 'myc_live_url' ) ? myc_live_url() : '',
		'ws'      => function_exists( 'myc_live_ws' ) ? myc_live_ws() : '',
		'wsToken' => $uid && function_exists( 'myc_live_token' ) ? myc_live_token( $uid ) : '',
		'appUrl'  => function_exists( 'myc_app_url' ) ? myc_app_url() : '',
		'icon'    => MYC_URL . 'assets/icons/icon-192.png',
		'mark'    => myc_brand( 'mark' ), // 1.0.35: malá ikonka pred „Chat“ v bubline, odkaz na celý chat
		'logo'    => myc_brand( 'logo' ), // logo webu pred slovom Chat (desktop), filter myc_brand
		'maxWords' => (int) myc_settings()['max_words'],
		'guests'  => (int) myc_settings()['guests'],
		'guestDay' => (int) myc_settings()['guest_day'],
		'pk'      => $uid && function_exists( 'my_users_pk_enabled' ) && my_users_pk_enabled() ? wp_parse_url( rest_url( 'my-users/v1/pk/' ), PHP_URL_PATH ) : '', // prístupové kľúče (My Users), cesta bez domény
		'vapid'   => $uid && function_exists( 'myc_vapid' ) && ( $vk = myc_vapid() ) ? $vk['pub'] : '',
		'artCats' => $uid && function_exists( 'myc_push_art_cats' ) ? myc_push_art_cats() : array(), // 1.0.42: rubriky pre notifikácie o článkoch
		'sounds'  => function_exists( 'myc_sounds' ) ? myc_sounds() : array(),
		'synth'   => function_exists( 'myc_synth_defs' ) ? array_map( function ( $d ) { return $d[1]; }, myc_synth_defs() ) : array(),
		'adminUrl' => current_user_can( 'manage_options' ) ? admin_url( 'admin.php?page=my-chat' ) : '',
		'emoji'   => function_exists( 'myc_emoji_list' ) ? myc_emoji_list() : array(), // vlastné smajlíky (:kod:)
		'storage' => apply_filters( 'myc_storage', null ), // prílohy (doplnok My Storage)
		'lkJs'    => function_exists( 'myc_lk_on' ) && myc_lk_on() ? MYC_URL . 'assets/livekit-client.umd.js?ver=2.23.0' : '',
		// šifrovanie hovoru a rozmazanie pozadia: vlastná adresa (bez domény), aby fungovali aj na chat.hedlajner.sk (Worker a WASM len z tej istej adresy)
		'lkE2ee'  => wp_parse_url( MYC_URL, PHP_URL_PATH ) . 'assets/livekit-client.e2ee.worker.js?ver=2.23.0',
		'blur'    => wp_parse_url( MYC_URL, PHP_URL_PATH ) . 'assets/blur/',
		'rnn'     => wp_parse_url( MYC_URL, PHP_URL_PATH ) . 'assets/rnnoise/', // 0.99.11: AI potlačenie šumu (RNNoise)
	);
}

add_action( 'wp_enqueue_scripts', function () {
	if ( ! myc_bubble_on() ) {
		return;
	}
	wp_enqueue_style( 'my-chat', MYC_URL . 'assets/chat.css', array(), myc_asset_ver( 'chat.css' ) );
	$deps = array();
	foreach ( myc_ext_scripts() as $i => $src ) { // 1.0.54: rozšírenia doplnkov sa načítajú pred chatom (window.MYC_EXT)
		wp_enqueue_script( 'my-chat-ext-' . $i, $src, array(), null, true ); // phpcs:ignore
		$deps[] = 'my-chat-ext-' . $i;
	}
	wp_enqueue_script( 'my-chat', MYC_URL . 'assets/chat.js', $deps, myc_asset_ver( 'chat.js' ), true );
	wp_add_inline_script( 'my-chat', 'window.MYC_CONFIG = ' . wp_json_encode( myc_client_config() ) . ';', 'before' );
} );


/* 1.0.27: nový nonce pre REST (aplikácia otvorená dlhšie ako platnosť nonce) – cez admin-ajax, lebo REST so starým nonce neprihlási */
add_action( 'wp_ajax_myc_nonce', function () {
	nocache_headers();
	wp_send_json( array( 'nonce' => wp_create_nonce( 'wp_rest' ) ) );
} );
add_action( 'wp_ajax_nopriv_myc_nonce', function () {
	nocache_headers();
	wp_send_json( array( 'nonce' => '', 'out' => 1 ) );
} );
