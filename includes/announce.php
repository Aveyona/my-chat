<?php
/**
 * My Chat: hlasové hlásenia v hovoroch (0.99.9, Robo 23. 11. 2026).
 * Slovenský ženský hlas z ElevenLabs (kľúč z My Rooms → Hlas). Nahrávky sa vygenerujú raz v administrácii
 * (My Chat → Hlásenia) a uložia do uploads/my-chat/ann/; v hovore sa už len prehrávajú.
 * Mená („Prichádza Rugent.“) sa generujú pri prvom vstupe prihláseného človeka do hovoru a uložia sa.
 * Hlási sa vo všetkých hovoroch okrem Vysielačky.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Hlásenia: id => [ popis, predvolený text ]. */
function myc_ann_lines() {
	return array(
		'welcome'    => array( 'Vstúpil si do hovoru (hosť alebo mená vypnuté)', 'Vitaj.' ),
		'welcome_name' => array( 'Vstúpil si do hovoru – prihlásený, {meno} sa nahradí tvojím menom', 'Vitaj, {meno}.' ),
		'alone'      => array( 'Vstúpil si a v hovore nikto nie je', 'Si tu zatiaľ sám.' ),
		'alone_left' => array( 'Posledný ostatný odišiel – ostal si sám', 'Ostal si v hovore sám.' ),
		'join'       => array( 'Niekto vošiel (hosť alebo mená vypnuté)', 'Niekto vošiel do miestnosti.' ),
		'leave'      => array( 'Niekto odišiel (hosť alebo mená vypnuté)', 'Niekto odišiel z miestnosti.' ),
		'join_name'  => array( 'Prihlásený vošiel – {meno} sa nahradí menom', 'Prichádza {meno}.' ),
		'leave_name' => array( 'Prihlásený odišiel – {meno} sa nahradí menom', 'Odchádza {meno}.' ),
		'mic_off'    => array( 'Vypol si mikrofón', 'Mikrofón vypnutý.' ),
		'mic_on'     => array( 'Zapol si mikrofón', 'Mikrofón zapnutý.' ),
		'screen'     => array( 'Spustil si zdieľanie obrazovky', 'Zdieľanie obrazovky spustené.' ),
		'screen_off' => array( 'Ukončil si zdieľanie obrazovky', 'Zdieľanie obrazovky ukončené.' ),
		'share'      => array( 'Niekto iný začal zdieľať obrazovku (hosť alebo mená vypnuté)', 'Niekto zdieľa obrazovku.' ),
		'share_name' => array( 'Prihlásený začal zdieľať obrazovku – {meno} sa nahradí menom', '{meno} zdieľa obrazovku.' ),
		'cam_on'     => array( 'Zapol si kameru', 'Kamera zapnutá.' ),
		'cam_off'    => array( 'Vypol si kameru', 'Kamera vypnutá.' ),
		'ring'       => array( 'Zazvonil si ostatným', 'Volám ostatných.' ),
		// 1.0.62: 🚬 idem si zapáliť – počujú všetci v hovore
		'smoke'      => array( 'Niekto si išiel zapáliť (hosť alebo mená vypnuté)', 'Niekto si išiel zapáliť.' ),
		'smoke_name' => array( 'Prihlásený si išiel zapáliť – {meno} sa nahradí menom', '{meno} si išiel zapáliť.' ),
		'smoke_back' => array( 'Niekto sa vrátil z cigarety (hosť alebo mená vypnuté)', 'Niekto sa spokojne vrátil z cigarety.' ),
		'smoke_back_name' => array( 'Prihlásený sa vrátil z cigarety – {meno} sa nahradí menom', '{meno} sa spokojne vrátil z cigarety.' ),
		'smoke_often' => array( 'Stlačil 🚬 príliš skoro po predchádzajúcej cigarete (počuje len on)', 'Fajčíš príliš často.' ),
		'smoke_count' => array( 'Po mene: koľká cigareta – {n} sa nahradí číslom (počítadlo každého používateľa, stále rastie)', 'Cigareta číslo {n}.' ),
		'lost'       => array( 'Spojenie sa prerušilo', 'Bol si odpojený.' ),
		'back'       => array( 'Spojenie sa obnovilo', 'Spojenie obnovené.' ),
		'end'        => array( 'Hovor skončil (odchod, ukončenie pre všetkých)', 'Hovor bol ukončený. Dovidenia.' ),
	);
}

function myc_ann_cfg() {
	$c = get_option( 'myc_ann' );
	$c = is_array( $c ) ? $c : array();
	$t = array();
	foreach ( myc_ann_lines() as $id => $l ) {
		$t[ $id ] = isset( $c['text'][ $id ] ) && '' !== trim( (string) $c['text'][ $id ] ) ? (string) $c['text'][ $id ] : $l[1];
	}
	return array(
		'on'    => isset( $c['on'] ) ? (int) $c['on'] : 1,
		'names' => isset( $c['names'] ) ? (int) $c['names'] : 1,
		'voice' => (string) ( $c['voice'] ?? '' ),
		'vname' => (string) ( $c['vname'] ?? '' ),
		'model' => (string) ( $c['model'] ?? 'eleven_multilingual_v2' ),
		'speed' => (int) ( $c['speed'] ?? 100 ),
		'text'  => $t,
		'own'   => (array) ( $c['own'] ?? array() ), // vlastné nahrávky: id => url
	);
}

function myc_ann_save( $c ) {
	$o = (array) get_option( 'myc_ann', array() );
	update_option( 'myc_ann', array_merge( $o, $c ), false );
}

function myc_ann_dir() {
	$u = wp_upload_dir( null, false );
	$d = $u['basedir'] . '/my-chat/ann';
	if ( ! is_dir( $d ) ) {
		wp_mkdir_p( $d );
	}
	return array( $d, $u['baseurl'] . '/my-chat/ann' );
}

/** Podpis súboru: text + hlas + model + rýchlosť. */
function myc_ann_sig( $text, $c = null ) {
	$c = $c ?: myc_ann_cfg();
	return substr( md5( trim( $text ) . '|' . $c['voice'] . '|' . $c['model'] . '|' . $c['speed'] ), 0, 10 );
}

/** Kľúč ElevenLabs (z My Rooms) alebo WP_Error. */
function myc_ann_key() {
	if ( ! function_exists( 'myrm_voice' ) ) {
		return new WP_Error( 'rooms', 'Hlas berie kľúč ElevenLabs z doplnku My Rooms, ten nie je zapnutý.' );
	}
	$k = (string) ( myrm_voice( 'slecna' )['key'] ?? '' );
	return $k ? $k : new WP_Error( 'key', 'Chýba API kľúč ElevenLabs (My Rooms → Hlas).' );
}

/** Namluví text: MP3 alebo WP_Error. $voice = iný hlas (ukážka). */
function myc_ann_tts( $text, $voice = '' ) {
	$key = myc_ann_key();
	if ( is_wp_error( $key ) ) {
		return $key;
	}
	$c     = myc_ann_cfg();
	$voice = preg_replace( '/[^A-Za-z0-9]/', '', $voice ? $voice : $c['voice'] );
	if ( ! $voice ) {
		return new WP_Error( 'voice', 'Najprv vyber hlas.' );
	}
	$r = wp_remote_post(
		'https://api.elevenlabs.io/v1/text-to-speech/' . $voice . '?output_format=mp3_44100_128',
		array(
			'timeout' => 60,
			'headers' => array( 'xi-api-key' => $key, 'Content-Type' => 'application/json', 'Accept' => 'audio/mpeg' ),
			'body'    => wp_json_encode( array(
				'text'           => trim( $text ),
				'model_id'       => $c['model'],
				'language_code'  => 'sk',
				'voice_settings' => array( 'stability' => 0.75, 'similarity_boost' => 0.85, 'style' => 0, 'use_speaker_boost' => true, 'speed' => max( 70, min( 120, $c['speed'] ) ) / 100 ),
				'seed'           => 23,
			) ),
		)
	);
	if ( is_wp_error( $r ) ) {
		return $r;
	}
	$code = (int) wp_remote_retrieve_response_code( $r );
	$mp3  = (string) wp_remote_retrieve_body( $r );
	if ( 200 !== $code || strlen( $mp3 ) < 500 ) {
		$j = json_decode( $mp3, true );
		$m = is_array( $j ) && isset( $j['detail'] ) ? ( is_array( $j['detail'] ) ? ( $j['detail']['message'] ?? wp_json_encode( $j['detail'] ) ) : (string) $j['detail'] ) : 'HTTP ' . $code;
		return new WP_Error( 'api', 'ElevenLabs: ' . $m );
	}
	return $mp3;
}

/** Súbor pre text (vygeneruje, ak chýba): URL alebo WP_Error. */
function myc_ann_file( $prefix, $text, $gen = true ) {
	list( $dir, $url ) = myc_ann_dir();
	$f = sanitize_file_name( $prefix ) . '-' . myc_ann_sig( $text ) . '.mp3';
	if ( is_file( $dir . '/' . $f ) ) {
		return $url . '/' . $f;
	}
	if ( ! $gen ) {
		return '';
	}
	$mp3 = myc_ann_tts( $text );
	if ( is_wp_error( $mp3 ) ) {
		return $mp3;
	}
	file_put_contents( $dir . '/' . $f, $mp3 ); // phpcs:ignore
	return $url . '/' . $f;
}

/** Hotové nahrávky pre hovor: id => url (vlastná má prednosť). */
function myc_ann_urls() {
	$c   = myc_ann_cfg();
	$out = array();
	foreach ( $c['text'] as $id => $t ) {
		if ( ! empty( $c['own'][ $id ] ) ) {
			$out[ $id ] = (string) $c['own'][ $id ];
		} elseif ( false === strpos( $t, '{meno}' ) && false === strpos( $t, '{n}' ) ) {
			$u = myc_ann_file( $id, $t, false );
			if ( $u ) {
				$out[ $id ] = $u;
			}
		}
	}
	return $out;
}

/** Meno pre hlas: bez emoji a zvláštnych znakov; prázdne = všeobecné hlásenie. */
function myc_ann_name_text( $uid ) {
	$n = (string) get_user_meta( $uid, 'myc_ann_say', true ); // výslovnosť nastavená správcom
	if ( '' === $n ) {
		$n = myc_name( $uid );
	}
	$n = trim( preg_replace( '/[^\p{L}\p{N} .\'-]+/u', ' ', $n ) );
	$n = preg_replace( '/\s+/u', ' ', $n );
	return mb_substr( $n, 0, 40 );
}

add_action( 'rest_api_init', function () {
	// pre hovor: hotové nahrávky (aj hostia)
	register_rest_route( 'my-chat/v1', '/ann', array(
		'methods'             => 'GET',
		'permission_callback' => '__return_true',
		'callback'            => function () {
			$c = myc_ann_cfg();
			$r = rest_ensure_response( array( 'on' => (bool) $c['on'] && ( '' !== $c['voice'] || ! empty( $c['own'] ) ), 'names' => (bool) $c['names'], 'urls' => $c['on'] ? myc_ann_urls() : array() ) );
			$r->header( 'Cache-Control', 'no-store' );
			return $r;
		},
	) );
	// meno prihláseného (vygeneruje raz, potom z disku); volá prihlásený účastník hovoru
	register_rest_route( 'my-chat/v1', '/ann/name/(?P<uid>\d+)', array(
		'methods'             => 'GET',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $r ) {
			$c   = myc_ann_cfg();
			$uid = (int) $r['uid'];
			if ( ! $c['on'] || ! $c['names'] || ! $c['voice'] || ! get_userdata( $uid ) ) {
				return array( 'join' => '', 'leave' => '' );
			}
			$n = myc_ann_name_text( $uid );
			if ( '' === $n ) {
				return array( 'join' => '', 'leave' => '' );
			}
			$out = array();
			// 1.0.51: aj privítanie a zdieľanie obrazovky s menom; vítanie len pre seba
			$keys = array( 'join', 'leave', 'share', 'smoke', 'smoke_back' ); // 1.0.62: 🚬
			if ( get_current_user_id() === $uid ) {
				$keys[] = 'welcome';
			}
			foreach ( $keys as $k ) {
				if ( empty( $c['text'][ $k . '_name' ] ) ) {
					continue;
				}
				$t   = str_replace( '{meno}', $n, $c['text'][ $k . '_name' ] );
				$has = myc_ann_file( 'u' . $uid . '-' . $k, $t, false );
				if ( ! $has ) {
					$cnt = (int) get_transient( 'myc_ann_day' );
					if ( $cnt >= 200 ) {
						return array( 'join' => '', 'leave' => '' ); // denný limit generovania mien
					}
					set_transient( 'myc_ann_day', $cnt + 1, DAY_IN_SECONDS );
					$has = myc_ann_file( 'u' . $uid . '-' . $k, $t, true );
				}
				$out[ $k ] = is_wp_error( $has ) ? '' : $has;
			}
			return $out;
		},
	) );
	// 1.0.63: 🚬 počítadlo – každý prihlásený má vlastné, stále rastie (user meta myc_smoke_n)
	register_rest_route( 'my-chat/v1', '/smoke', array(
		'methods'             => 'POST',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function () {
			$uid  = get_current_user_id();
			$last = (int) get_user_meta( $uid, 'myc_smoke_at', true );
			$n    = (int) get_user_meta( $uid, 'myc_smoke_n', true );
			$wait = (int) apply_filters( 'myc_smoke_gap', 60 ); // 1.0.64: ďalšia cigareta najskôr o 60 s
			if ( $last && time() - $last < $wait ) {
				return array( 'often' => true, 'n' => $n, 'wait' => $wait - ( time() - $last ) );
			}
			++$n;
			update_user_meta( $uid, 'myc_smoke_n', $n );
			update_user_meta( $uid, 'myc_smoke_at', time() );
			return array( 'n' => $n );
		},
	) );
	// nahrávka „Cigareta číslo N.“ – každé číslo sa vygeneruje raz a platí pre všetkých
	register_rest_route( 'my-chat/v1', '/ann/count/(?P<n>\d+)', array(
		'methods'             => 'GET',
		'permission_callback' => 'is_user_logged_in',
		'callback'            => function ( WP_REST_Request $r ) {
			$c = myc_ann_cfg();
			$n = (int) $r['n'];
			if ( ! $c['on'] || ! $c['voice'] || $n < 1 || $n > 100000 || empty( $c['text']['smoke_count'] ) ) {
				return array( 'url' => '' );
			}
			$t   = str_replace( '{n}', (string) $n, $c['text']['smoke_count'] );
			$has = myc_ann_file( 'smoke-' . $n, $t, false );
			if ( ! $has ) {
				$cnt = (int) get_transient( 'myc_ann_day' );
				if ( $cnt >= 200 ) {
					return array( 'url' => '' );
				}
				set_transient( 'myc_ann_day', $cnt + 1, DAY_IN_SECONDS );
				$has = myc_ann_file( 'smoke-' . $n, $t, true );
			}
			return array( 'url' => is_wp_error( $has ) ? '' : $has );
		},
	) );
	$adm = function () {
		return current_user_can( 'manage_options' );
	};
	// zoznam hlasov ElevenLabs (ženské prvé)
	register_rest_route( 'my-chat/v1', '/ann/voices', array(
		'methods'             => 'GET',
		'permission_callback' => $adm,
		'callback'            => function () {
			$key = myc_ann_key();
			if ( is_wp_error( $key ) ) {
				return $key;
			}
			$v = get_transient( 'myc_ann_voices' );
			if ( false === $v ) {
				$r = wp_remote_get( 'https://api.elevenlabs.io/v1/voices', array( 'timeout' => 30, 'headers' => array( 'xi-api-key' => $key ) ) );
				$j = is_wp_error( $r ) ? null : json_decode( wp_remote_retrieve_body( $r ), true );
				if ( ! is_array( $j ) || empty( $j['voices'] ) ) {
					return new WP_Error( 'api', 'Zoznam hlasov sa nepodarilo načítať z ElevenLabs.' );
				}
				$v = array();
				foreach ( $j['voices'] as $x ) {
					$l   = (array) ( $x['labels'] ?? array() );
					$v[] = array(
						'id'     => (string) $x['voice_id'],
						'name'   => (string) $x['name'],
						'gender' => (string) ( $l['gender'] ?? '' ),
						'desc'   => trim( implode( ', ', array_filter( array( $l['age'] ?? '', $l['accent'] ?? '', $l['descriptive'] ?? ( $l['description'] ?? '' ), $l['use_case'] ?? ( $l['use case'] ?? '' ) ) ) ) ),
						'cat'    => (string) ( $x['category'] ?? '' ),
					);
				}
				usort( $v, function ( $a, $b ) {
					return ( 'female' === $b['gender'] ) <=> ( 'female' === $a['gender'] ) ?: strcmp( $a['name'], $b['name'] );
				} );
				set_transient( 'myc_ann_voices', $v, HOUR_IN_SECONDS );
			}
			list( $dir, $url ) = myc_ann_dir();
			foreach ( $v as &$x ) {
				$f        = 'sample-' . $x['id'] . '.mp3';
				$x['smp'] = is_file( $dir . '/' . $f ) ? $url . '/' . $f : '';
			}
			unset( $x );
			return array( 'voices' => $v, 'cur' => myc_ann_cfg()['voice'] );
		},
	) );
	// ukážka hlasu po slovensky
	register_rest_route( 'my-chat/v1', '/ann/sample', array(
		'methods'             => 'POST',
		'permission_callback' => $adm,
		'callback'            => function ( WP_REST_Request $r ) {
			$id = preg_replace( '/[^A-Za-z0-9]/', '', (string) $r->get_param( 'voice' ) );
			list( $dir, $url ) = myc_ann_dir();
			$f = 'sample-' . $id . '.mp3';
			if ( ! is_file( $dir . '/' . $f ) ) {
				$mp3 = myc_ann_tts( 'Vitaj v miestnosti. Prichádza Robertson. Hovor bol ukončený. Dovidenia.', $id );
				if ( is_wp_error( $mp3 ) ) {
					return $mp3;
				}
				file_put_contents( $dir . '/' . $f, $mp3 ); // phpcs:ignore
			}
			return array( 'url' => $url . '/' . $f . '?v=' . filemtime( $dir . '/' . $f ) );
		},
	) );
	// uloženie nastavení (hlas, texty, zapnutie)
	register_rest_route( 'my-chat/v1', '/ann/save', array(
		'methods'             => 'POST',
		'permission_callback' => $adm,
		'callback'            => function ( WP_REST_Request $r ) {
			$n = array();
			foreach ( array( 'on', 'names', 'speed' ) as $k ) {
				if ( null !== $r->get_param( $k ) ) {
					$n[ $k ] = (int) $r->get_param( $k );
				}
			}
			if ( null !== $r->get_param( 'voice' ) ) {
				$n['voice'] = preg_replace( '/[^A-Za-z0-9]/', '', (string) $r->get_param( 'voice' ) );
				$n['vname'] = sanitize_text_field( (string) $r->get_param( 'vname' ) );
			}
			if ( is_array( $r->get_param( 'text' ) ) ) {
				$t = array();
				foreach ( myc_ann_lines() as $id => $l ) {
					$v = trim( sanitize_text_field( (string) ( $r->get_param( 'text' )[ $id ] ?? '' ) ) );
					if ( '' !== $v && $v !== $l[1] ) {
						$t[ $id ] = mb_substr( $v, 0, 160 );
					}
				}
				$n['text'] = $t;
			}
			if ( is_array( $r->get_param( 'own' ) ) ) {
				$o = myc_ann_cfg()['own'];
				foreach ( (array) $r->get_param( 'own' ) as $id => $u ) {
					if ( isset( myc_ann_lines()[ $id ] ) ) {
						if ( '' === (string) $u ) {
							unset( $o[ $id ] );
						} else {
							$o[ $id ] = esc_url_raw( (string) $u );
						}
					}
				}
				$n['own'] = $o;
			}
			myc_ann_save( $n );
			return array( 'ok' => true, 'cfg' => myc_ann_cfg(), 'urls' => myc_ann_urls() );
		},
	) );
	// vygenerovať hlásenie (alebo všetky chýbajúce)
	register_rest_route( 'my-chat/v1', '/ann/gen', array(
		'methods'             => 'POST',
		'permission_callback' => $adm,
		'callback'            => function ( WP_REST_Request $r ) {
			$c   = myc_ann_cfg();
			$id  = sanitize_key( (string) $r->get_param( 'id' ) );
			$ids = $id ? array( $id ) : array_keys( $c['text'] );
			$err = array();
			foreach ( $ids as $i ) {
				if ( ! isset( $c['text'][ $i ] ) ) {
					continue;
				}
				$t = $c['text'][ $i ];
				if ( false !== strpos( $t, '{meno}' ) ) {
					$t = str_replace( '{meno}', 'Robertson', $t ); // ukážka s menom
					$i = $i . '-ukazka';
				}
				if ( false !== strpos( $t, '{n}' ) ) {
					$t = str_replace( '{n}', '7', $t ); // ukážka s číslom
					$i = $i . '-ukazka';
				}
				$u = myc_ann_file( $i, $t, true );
				if ( is_wp_error( $u ) ) {
					$err[] = $u->get_error_message();
				}
			}
			return array( 'ok' => ! $err, 'err' => implode( ' ', array_unique( $err ) ), 'urls' => myc_ann_urls() + myc_ann_samples() );
		},
	) );
} );

/** Ukážky hlásení s menom (pre administráciu). */
function myc_ann_samples() {
	$c   = myc_ann_cfg();
	$out = array();
	foreach ( array( 'join_name', 'leave_name' ) as $id ) {
		$u = myc_ann_file( $id . '-ukazka', str_replace( '{meno}', 'Robertson', $c['text'][ $id ] ), false );
		if ( $u ) {
			$out[ $id ] = $u;
		}
	}
	return $out;
}

/* Administrácia: My Chat → Hlásenia. */
add_action( 'admin_menu', function () {
	add_submenu_page( 'my-chat', 'My Chat: Hlásenia v hovoroch', 'Hlásenia v hovoroch', 'manage_options', 'my-chat-ann', 'myc_ann_admin' );
}, 20 );

function myc_ann_admin() {
	wp_enqueue_media();
	$c    = myc_ann_cfg();
	$data = array(
		'rest'  => esc_url_raw( rest_url( 'my-chat/v1/' ) ),
		'nonce' => wp_create_nonce( 'wp_rest' ),
		'cfg'   => $c,
		'lines' => myc_ann_lines(),
		'urls'  => myc_ann_urls() + myc_ann_samples(),
		'key'   => ! is_wp_error( myc_ann_key() ),
	);
	?>
	<div class="wrap myc-ann">
		<h1>Hlásenia v hovoroch</h1>
		<p>Ženský hlas po slovensky ohlási v hovore, čo sa deje (vstup, odchod, mikrofón, zdieľanie, odpojenie, koniec). Platí vo všetkých hovoroch okrem Vysielačky. Nahrávky sa vygenerujú raz cez ElevenLabs (kľúč z My Rooms → Hlas) a uložia sa na server; v hovore sa už len prehrávajú. Používateľ si hlásenia vypne alebo stíši v ⚙ → Mikrofón a zvuk.</p>
		<?php if ( ! $data['key'] ) : ?>
			<div class="notice notice-error"><p>Chýba kľúč ElevenLabs – nastav ho v My Rooms → Hlas.</p></div>
		<?php endif; ?>
		<div class="card" style="max-width:1100px">
			<h2>1. Hlas</h2>
			<p>Pri hlase klikni <b>▶ Ukážka</b> – vygeneruje a prehrá „Vitaj v miestnosti. Prichádza Robertson. Hovor bol ukončený. Dovidenia.“ (jedna ukážka minie pár desiatok znakov kreditu). Potom <b>Vybrať</b>.</p>
			<p><b>Vybraný hlas:</b> <span id="ann-vcur"><?php echo esc_html( $c['vname'] ? $c['vname'] : 'zatiaľ žiadny' ); ?></span>
				&nbsp; <label>Rýchlosť reči <select id="ann-speed"><?php foreach ( array( 85, 90, 95, 100, 105, 110 ) as $sp ) : ?><option value="<?php echo (int) $sp; ?>" <?php selected( $c['speed'], $sp ); ?>><?php echo (int) $sp; ?> %</option><?php endforeach; ?></select></label></p>
			<div id="ann-voices"><em>Načítavam hlasy z ElevenLabs…</em></div>
		</div>
		<div class="card" style="max-width:1100px">
			<h2>2. Hlásenia</h2>
			<p>
				<label><input type="checkbox" id="ann-on" <?php checked( $c['on'] ); ?>> Hlásenia zapnuté</label> &nbsp;
				<label><input type="checkbox" id="ann-names" <?php checked( $c['names'] ); ?>> Hovoriť mená prihlásených („Prichádza Rugent.“)</label>
			</p>
			<p class="description">Mená sa generujú samy pri prvom vstupe človeka do hovoru (najviac 200 za deň) a uložia sa. Mená sa čítajú tak, ako sú napísané, bez emoji a zvláštnych znakov; hostia dostanú „Niekto vošiel“. Výslovnosť mena sa dá zmeniť v profile používateľa (pole <code>myc_ann_say</code> – pripravíme, ak bude treba). Po zmene hlasu alebo textu treba hlásenia vygenerovať znova.</p>
			<table class="widefat striped" id="ann-lines"><thead><tr><th style="width:230px">Kedy</th><th>Text</th><th style="width:330px">Nahrávka</th></tr></thead><tbody></tbody></table>
			<p style="display:flex;gap:8px;align-items:center;margin-top:12px">
				<button class="button button-primary" id="ann-save">Uložiť texty</button>
				<button class="button" id="ann-genall">Vygenerovať všetky chýbajúce</button>
				<span id="ann-msg"></span>
			</p>
		</div>
	</div>
	<style>
		.myc-ann .card { padding: 12px 18px 16px; }
		#ann-voices { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 8px; }
		#ann-voices .v { border: 1px solid #dcdcde; border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 6px; background: #fff; }
		#ann-voices .v.on { border-color: #e3182b; box-shadow: 0 0 0 1px #e3182b; }
		#ann-voices .v small { color: #646970; }
		#ann-voices .v .b { display: flex; gap: 6px; flex-wrap: wrap; }
		#ann-lines input[type=text] { width: 100%; }
		#ann-lines .rec { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
		#ann-lines .ok { color: #008a20; } #ann-lines .no { color: #996800; }
	</style>
	<script>
	(function () {
		var D = <?php echo wp_json_encode( $data ); ?>;
		var $ = function (s) { return document.querySelector(s); };
		var msg = function (t, bad) { var m = $('#ann-msg'); m.textContent = t; m.style.color = bad ? '#b32d2e' : '#008a20'; };
		var api = function (p, body) {
			return fetch(D.rest + p, { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'X-WP-Nonce': D.nonce, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(function (r) {
				return r.json().then(function (d) { if (!r.ok) { throw new Error(d.message || 'Chyba'); } return d; });
			});
		};
		var audio = new Audio();
		var play = function (u) { audio.src = u + (u.indexOf('?') < 0 ? '?t=' + Date.now() : ''); audio.play().catch(function () {}); };
		// hlasy
		var voices = function () {
			api('ann/voices').then(function (d) {
				var w = $('#ann-voices'); w.innerHTML = '';
				d.voices.forEach(function (v) {
					var c = document.createElement('div'); c.className = 'v' + (v.id === D.cfg.voice ? ' on' : '');
					var h = document.createElement('b'); h.textContent = v.name + (v.gender === 'female' ? ' ♀' : v.gender === 'male' ? ' ♂' : ''); c.appendChild(h);
					var s = document.createElement('small'); s.textContent = [v.desc, v.cat === 'cloned' ? 'tvoj klon' : ''].filter(Boolean).join(' · '); c.appendChild(s);
					var b = document.createElement('div'); b.className = 'b';
					var p = document.createElement('button'); p.className = 'button'; p.type = 'button'; p.textContent = v.smp ? '▶ Ukážka' : '▶ Ukážka (vygenerovať)';
					p.addEventListener('click', function () {
						if (v.smp) { play(v.smp); return; }
						p.disabled = true; p.textContent = '⏳ Generujem…';
						api('ann/sample', { voice: v.id }).then(function (x) { v.smp = x.url; p.disabled = false; p.textContent = '▶ Ukážka'; play(x.url); }, function (e) { p.disabled = false; p.textContent = '▶ Ukážka'; alertBox(e.message); });
					});
					var u = document.createElement('button'); u.className = 'button button-primary'; u.type = 'button'; u.textContent = v.id === D.cfg.voice ? '✓ Vybraný' : 'Vybrať';
					u.addEventListener('click', function () {
						api('ann/save', { voice: v.id, vname: v.name }).then(function (x) { D.cfg = x.cfg; $('#ann-vcur').textContent = v.name; voices(); msg('Hlas ' + v.name + ' je vybraný. Vygeneruj hlásenia (tlačidlo dole).'); }, function (e) { msg(e.message, true); });
					});
					b.appendChild(p); b.appendChild(u); c.appendChild(b); w.appendChild(c);
				});
			}, function (e) { $('#ann-voices').textContent = e.message; });
		};
		var alertBox = function (t) { msg(t, true); };
		// hlásenia
		var rows = function () {
			var tb = $('#ann-lines tbody'); tb.innerHTML = '';
			Object.keys(D.lines).forEach(function (id) {
				var tr = document.createElement('tr');
				var a = document.createElement('td'); a.innerHTML = '<b></b>'; a.firstChild.textContent = D.lines[id][0]; tr.appendChild(a);
				var b = document.createElement('td'); var inp = document.createElement('input'); inp.type = 'text'; inp.value = D.cfg.text[id]; inp.dataset.id = id; inp.placeholder = D.lines[id][1]; b.appendChild(inp); tr.appendChild(b);
				var c = document.createElement('td'); var r = document.createElement('div'); r.className = 'rec';
				var own = D.cfg.own && D.cfg.own[id];
				var u = own || D.urls[id];
				var st = document.createElement('span'); st.className = u ? 'ok' : 'no'; st.textContent = own ? '● vlastná' : (u ? '● hotová' + (id.indexOf('_name') > 0 ? ' (ukážka)' : '') : '○ chýba'); r.appendChild(st);
				if (u) { var pl = document.createElement('button'); pl.type = 'button'; pl.className = 'button'; pl.textContent = '▶'; pl.addEventListener('click', function () { play(u); }); r.appendChild(pl); }
				var g = document.createElement('button'); g.type = 'button'; g.className = 'button'; g.textContent = 'Vygenerovať';
				g.addEventListener('click', function () {
					g.disabled = true; g.textContent = '⏳';
					save().then(function () { return api('ann/gen', { id: id }); }).then(function (x) { D.urls = x.urls; rows(); if (x.err) { msg(x.err, true); } else { var nu = D.urls[id]; if (nu) { play(nu); } } }, function (e) { msg(e.message, true); rows(); });
				});
				r.appendChild(g);
				var up = document.createElement('button'); up.type = 'button'; up.className = 'button'; up.textContent = own ? 'Zrušiť vlastnú' : 'Vlastná…'; up.title = 'Nahrať vlastnú nahrávku (MP3)';
				up.addEventListener('click', function () {
					var o = {};
					if (own) { o[id] = ''; api('ann/save', { own: o }).then(function (x) { D.cfg = x.cfg; D.urls = Object.assign(D.urls, x.urls); rows(); }); return; }
					var fr = wp.media({ title: 'Vlastná nahrávka: ' + D.lines[id][0], library: { type: 'audio' }, multiple: false });
					fr.on('select', function () { var at = fr.state().get('selection').first().toJSON(); o[id] = at.url; api('ann/save', { own: o }).then(function (x) { D.cfg = x.cfg; rows(); }); });
					fr.open();
				});
				r.appendChild(up);
				c.appendChild(r); tr.appendChild(c); tb.appendChild(tr);
			});
		};
		var save = function () {
			var t = {};
			document.querySelectorAll('#ann-lines input[type=text]').forEach(function (i) { t[i.dataset.id] = i.value; });
			return api('ann/save', { text: t, on: $('#ann-on').checked ? 1 : 0, names: $('#ann-names').checked ? 1 : 0, speed: +$('#ann-speed').value }).then(function (x) { D.cfg = x.cfg; return x; });
		};
		$('#ann-save').addEventListener('click', function () { save().then(function () { msg('Uložené.'); rows(); }, function (e) { msg(e.message, true); }); });
		$('#ann-on').addEventListener('change', function () { save().then(function () { msg('Uložené.'); }); });
		$('#ann-names').addEventListener('change', function () { save().then(function () { msg('Uložené.'); }); });
		$('#ann-speed').addEventListener('change', function () { save().then(function () { msg('Rýchlosť uložená – vygeneruj hlásenia znova.'); rows(); }); });
		$('#ann-genall').addEventListener('click', function () {
			var b = $('#ann-genall'); b.disabled = true; msg('⏳ Generujem… (môže trvať pol minúty)');
			save().then(function () { return api('ann/gen', {}); }).then(function (x) { D.urls = x.urls; rows(); b.disabled = false; msg(x.err ? x.err : 'Hotovo – všetky hlásenia sú vygenerované.', !!x.err); }, function (e) { b.disabled = false; msg(e.message, true); });
		});
		voices();
		rows();
	})();
	</script>
	<?php
}
