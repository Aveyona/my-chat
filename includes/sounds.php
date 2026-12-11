<?php
/**
 * My Chat: zvuky. Správca webu nastaví pre každú udalosť zabudovaný tón alebo vlastný zvukový súbor
 * a hlasitosť. Vlastné zvuky sú mimo Knižnice médií: nahrávajú sa v My Chat → Zvuky do uploads/my-chat-sounds
 * (MP3, OGG, WAV, M4A, najviac 2 MB), zoznam je v option myc_sound_files. Používateľ si v Nastaveniach môže pre správy vybrať
 * vlastný tón; predvolene má „Podľa webu“ (to, čo nastavil správca).
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Zabudované tóny (tvoria sa v prehliadači): [frekvencia, začiatok s, dĺžka s, tvar, hlasitosť, (cieľová frekvencia)]. */
function myc_synth_defs() {
	return array(
		'ding'  => array( 'Cink', array( array( 880, 0, 0.12, 'sine', 0.12 ), array( 1320, 0.08, 0.25, 'sine', 0.12 ) ) ),
		'pop'   => array( 'Bublina', array( array( 420, 0, 0.09, 'sine', 0.16, 900 ) ) ),
		'chime' => array( 'Zvonkohra', array( array( 1046, 0, 0.5, 'sine', 0.09 ), array( 1318, 0.12, 0.5, 'sine', 0.08 ), array( 1568, 0.24, 0.6, 'sine', 0.07 ) ) ),
		'bell'  => array( 'Zvonček', array( array( 1760, 0, 0.9, 'triangle', 0.08 ), array( 2637, 0, 0.5, 'sine', 0.03 ) ) ),
		'blip'  => array( 'Pípnutie', array( array( 1200, 0, 0.06, 'square', 0.05 ), array( 1600, 0.09, 0.06, 'square', 0.05 ) ) ),
		'drop'  => array( 'Kvapka', array( array( 1400, 0, 0.18, 'sine', 0.14, 500 ) ) ),
		'knock' => array( 'Klopanie', array( array( 180, 0, 0.07, 'triangle', 0.3 ), array( 180, 0.16, 0.07, 'triangle', 0.3 ) ) ),
		'up'    => array( 'Príchod', array( array( 660, 0, 0.12, 'sine', 0.1 ), array( 990, 0.1, 0.18, 'sine', 0.1 ) ) ),
		'down'  => array( 'Odchod', array( array( 990, 0, 0.12, 'sine', 0.1 ), array( 660, 0.1, 0.2, 'sine', 0.1 ) ) ),
		'click' => array( 'Klik vysielačky', array( array( 2400, 0, 0.03, 'square', 0.04 ), array( 900, 0.03, 0.05, 'square', 0.03 ) ) ),
		'roger' => array( 'Prepínam (pípnutie)', array( array( 1000, 0, 0.09, 'sine', 0.12 ), array( 1500, 0.1, 0.12, 'sine', 0.12 ) ) ),
	);
}

/** Udalosti so zvukom: kľúč => [názov, predvolený tón]. */
function myc_sound_events() {
	return array(
		'room'    => array( 'Nová správa v miestnosti alebo kanáli (so zapnutým zvončekom 🔔)', 'pop' ),
		'pm'      => array( 'Súkromná správa', 'ding' ),
		'reply'   => array( 'Odpoveď na moju správu', 'chime' ),
		'join'    => array( 'Hovor: niekto prišiel', 'up' ),
		'leave'   => array( 'Hovor: niekto odišiel', 'down' ),
		'ptt_on'  => array( 'Vysielačka: začiatok vysielania (stlačené PTT)', 'click' ),
		'ptt_off' => array( 'Vysielačka: koniec vysielania (prepínam)', 'roger' ),
		'rx'      => array( 'Vysielačka: niekto začal vysielať (príjem)', 'click' ),
	);
}

/** Vlastné zvuky My Chatu (mimo Knižnice médií): id => [name, file, url, size]. */
function myc_sound_files() {
	return (array) get_option( 'myc_sound_files', array() );
}
function myc_sound_dir() {
	$u = wp_upload_dir();
	return array( 'dir' => trailingslashit( $u['basedir'] ) . 'my-chat-sounds/', 'url' => trailingslashit( $u['baseurl'] ) . 'my-chat-sounds/' );
}
function myc_sound_types() {
	return array( 'mp3' => 'audio/mpeg', 'ogg' => 'audio/ogg', 'oga' => 'audio/ogg', 'wav' => 'audio/wav', 'm4a' => 'audio/mp4' );
}

/** Nastavenia zvukov pre prehliadač: udalosť => [s => tón, file alebo none, url, vol 0–100]. */
function myc_sounds() {
	$out   = myc_sounds_raw();
	$files = myc_sound_files();
	$ev    = myc_sound_events();
	foreach ( $out as $k => $x ) {
		if ( 0 === strpos( $x['s'], 'f:' ) ) {
			$id               = substr( $x['s'], 2 );
			$out[ $k ]['s']   = isset( $files[ $id ] ) ? 'file' : $ev[ $k ][1];
			$out[ $k ]['url'] = isset( $files[ $id ] ) ? $files[ $id ]['url'] : '';
		} elseif ( 'file' === $x['s'] && '' === $x['url'] ) {
			$out[ $k ]['s'] = $ev[ $k ][1];
		}
	}
	return $out;
}

/** Uložené nastavenia (s = tón, f:ID vlastného zvuku, none). */
function myc_sounds_raw() {
	$saved = (array) get_option( 'myc_sounds', array() );
	$out   = array();
	foreach ( myc_sound_events() as $k => $e ) {
		$x         = isset( $saved[ $k ] ) && is_array( $saved[ $k ] ) ? $saved[ $k ] : array();
		$out[ $k ] = array(
			's'   => isset( $x['s'] ) ? (string) $x['s'] : $e[1],
			'url' => isset( $x['url'] ) ? (string) $x['url'] : '',
			'vol' => isset( $x['vol'] ) ? max( 0, min( 100, (int) $x['vol'] ) ) : 80,
		);
	}
	return $out;
}

add_action( 'admin_menu', function () {
	add_submenu_page( 'my-chat', 'My Chat: Zvuky', 'Zvuky', 'manage_options', 'my-chat-sounds', 'myc_admin_sounds' );
}, 20 );


function myc_admin_sounds() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$snd   = myc_sounds_raw();
	$synth = myc_synth_defs();
	$files = myc_sound_files();
	?>
	<div class="wrap">
		<?php myc_admin_head( 'My Chat: Zvuky', 'Zvuk pre každú udalosť: zabudovaný tón alebo vlastný zvuk nahraný sem do My Chatu (MP3, OGG, WAV, M4A; mimo Knižnice médií). Používatelia ho počujú, ak majú v Nastaveniach chatu pri zvuku „Podľa webu“ (predvolené) a zapnuté zvuky.' ); ?>
		<h2>Moje zvuky</h2>
		<form method="post" enctype="multipart/form-data" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="margin-bottom:12px">
			<input type="hidden" name="action" value="myc_sound_up">
			<?php wp_nonce_field( 'myc_sound_up' ); ?>
			<input type="file" name="snd_file" accept=".mp3,.ogg,.oga,.wav,.m4a,audio/*" required>
			<input type="text" name="snd_name" class="regular-text" placeholder="Názov (napr. Pípnutie vysielačky)" maxlength="40">
			<?php submit_button( 'Nahrať zvuk', 'secondary', 'submit', false ); ?>
			<p class="description">MP3, OGG, WAV alebo M4A, najviac 2 MB. Ukladá sa do priečinka My Chatu (uploads/my-chat-sounds), nie do Knižnice médií. Najlepšie sú krátke zvuky (do 2 sekúnd).</p>
		</form>
		<?php if ( $files ) : ?>
			<table class="widefat striped" style="max-width:860px;margin-bottom:24px">
				<thead><tr><th>Názov</th><th>Súbor</th><th>Veľkosť</th><th></th></tr></thead>
				<tbody>
				<?php foreach ( $files as $id => $f ) : ?>
					<tr><td><strong><?php echo esc_html( $f['name'] ); ?></strong></td><td><code><?php echo esc_html( $f['file'] ); ?></code></td><td><?php echo esc_html( size_format( (int) $f['size'] ) ); ?></td>
					<td><button type="button" class="button myc-fplay" data-url="<?php echo esc_url( $f['url'] ); ?>">▶ Prehrať</button>
					<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="display:inline">
						<input type="hidden" name="action" value="myc_sound_del"><input type="hidden" name="id" value="<?php echo esc_attr( $id ); ?>"><?php wp_nonce_field( 'myc_sound_del' ); ?>
						<label style="margin-left:8px"><input type="checkbox" name="ok" value="1" required> naozaj</label> <button class="button button-link-delete">Zmazať</button>
					</form></td></tr>
				<?php endforeach; ?>
				</tbody>
			</table>
		<?php else : ?>
			<p><em>Zatiaľ žiadne vlastné zvuky.</em></p>
		<?php endif; ?>
		<h2>Zvuky udalostí</h2>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="myc_sounds">
			<?php wp_nonce_field( 'myc_sounds' ); ?>
			<table class="widefat striped myc-snd">
				<thead><tr><th>Udalosť</th><th>Zvuk</th><th>Hlasitosť</th><th></th></tr></thead>
				<tbody>
				<?php foreach ( myc_sound_events() as $k => $e ) : $x = $snd[ $k ]; ?>
					<tr data-k="<?php echo esc_attr( $k ); ?>">
						<td><strong><?php echo esc_html( $e[0] ); ?></strong></td>
						<td><select name="snd[<?php echo esc_attr( $k ); ?>][s]">
							<optgroup label="Zabudované tóny">
							<?php foreach ( $synth as $sk => $sd ) : ?>
								<option value="<?php echo esc_attr( $sk ); ?>" <?php selected( $x['s'], $sk ); ?>><?php echo esc_html( $sd[0] ); ?></option>
							<?php endforeach; ?>
							</optgroup>
							<?php if ( $files ) : ?>
							<optgroup label="Moje zvuky (My Chat)">
							<?php foreach ( $files as $id => $f ) : ?>
								<option value="f:<?php echo esc_attr( $id ); ?>" data-url="<?php echo esc_url( $f['url'] ); ?>" <?php selected( $x['s'], 'f:' . $id ); ?>><?php echo esc_html( $f['name'] ); ?></option>
							<?php endforeach; ?>
							</optgroup>
							<?php endif; ?>
							<option value="none" <?php selected( $x['s'], 'none' ); ?>>Bez zvuku</option>
						</select></td>
						<td><input type="range" min="0" max="100" step="5" name="snd[<?php echo esc_attr( $k ); ?>][vol]" value="<?php echo (int) $x['vol']; ?>"> <span class="myc-v"><?php echo (int) $x['vol']; ?> %</span></td>
						<td><button type="button" class="button myc-play">▶ Prehrať</button></td>
					</tr>
				<?php endforeach; ?>
				</tbody>
			</table>
			<p class="description">Zvuky vysielačky hrajú len u toho, kto vysielačku používa.</p>
			<?php submit_button( 'Uložiť zvuky' ); ?>
		</form>
	</div>
	<script>
	(function () {
		var SY = <?php echo wp_json_encode( array_map( function ( $d ) { return $d[1]; }, $synth ) ); ?>;
		var ctx = null;
		var synth = function (name, vol) {
			var def = SY[name];
			if (!def) { return; }
			ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
			var t0 = ctx.currentTime + 0.01;
			def.forEach(function (n) {
				var o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + n[1];
				o.type = n[3];
				o.frequency.setValueAtTime(n[0], t);
				if (n[5]) { o.frequency.exponentialRampToValueAtTime(n[5], t + n[2]); }
				g.gain.setValueAtTime(0.0001, t);
				g.gain.exponentialRampToValueAtTime(Math.max(0.0002, n[4] * vol), t + 0.01);
				g.gain.exponentialRampToValueAtTime(0.0001, t + n[2]);
				o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + n[2] + 0.02);
			});
		};
		var file = function (url, vol) { var a = new Audio(url); a.volume = Math.min(1, vol); a.play(); };
		document.querySelectorAll('.myc-fplay').forEach(function (b) {
			b.addEventListener('click', function () { file(b.dataset.url, 0.8); });
		});
		document.querySelectorAll('.myc-snd tr[data-k]').forEach(function (tr) {
			var sel = tr.querySelector('select'), rg = tr.querySelector('input[type=range]'), v = tr.querySelector('.myc-v');
			rg.addEventListener('input', function () { v.textContent = rg.value + ' %'; });
			tr.querySelector('.myc-play').addEventListener('click', function () {
				var vol = rg.value / 100, o = sel.options[sel.selectedIndex];
				if (o.dataset.url) { file(o.dataset.url, vol); } else if (sel.value !== 'none') { synth(sel.value, vol); }
			});
		});
	}());
	</script>
	<?php
}

add_action( 'admin_post_myc_sounds', function () {
	myc_admin_check( 'myc_sounds' );
	$in  = isset( $_POST['snd'] ) && is_array( $_POST['snd'] ) ? wp_unslash( $_POST['snd'] ) : array(); // phpcs:ignore
	$out = array();
	$ok  = array_merge( array_keys( myc_synth_defs() ), array( 'none' ), array_map( function ( $id ) {
		return 'f:' . $id;
	}, array_keys( myc_sound_files() ) ) );
	foreach ( myc_sound_events() as $k => $e ) {
		$x   = isset( $in[ $k ] ) && is_array( $in[ $k ] ) ? $in[ $k ] : array();
		$s   = isset( $x['s'] ) && in_array( $x['s'], $ok, true ) ? $x['s'] : $e[1];
		$out[ $k ] = array( 's' => $s, 'url' => '', 'vol' => max( 0, min( 100, (int) ( $x['vol'] ?? 80 ) ) ) );
	}
	update_option( 'myc_sounds', $out, false );
	myc_admin_back( 'my-chat-sounds', 'Zvuky sú uložené.' );
} );

/** Nahranie vlastného zvuku (mimo Knižnice médií). */
add_action( 'admin_post_myc_sound_up', function () {
	myc_admin_check( 'myc_sound_up' );
	$f = isset( $_FILES['snd_file'] ) ? $_FILES['snd_file'] : null; // phpcs:ignore
	if ( ! $f || UPLOAD_ERR_OK !== (int) $f['error'] || ! is_uploaded_file( $f['tmp_name'] ) ) {
		myc_admin_back( 'my-chat-sounds', 'Súbor sa nenahral.' );
	}
	if ( (int) $f['size'] > 2 * MB_IN_BYTES ) {
		myc_admin_back( 'my-chat-sounds', 'Zvuk je väčší ako 2 MB.' );
	}
	$types = myc_sound_types();
	$chk   = wp_check_filetype_and_ext( $f['tmp_name'], $f['name'], $types );
	$ext   = strtolower( (string) ( $chk['ext'] ? $chk['ext'] : pathinfo( $f['name'], PATHINFO_EXTENSION ) ) );
	if ( ! isset( $types[ $ext ] ) || ! $chk['type'] ) {
		myc_admin_back( 'my-chat-sounds', 'Povolené sú len zvuky MP3, OGG, WAV a M4A.' );
	}
	$d = myc_sound_dir();
	wp_mkdir_p( $d['dir'] );
	if ( ! file_exists( $d['dir'] . 'index.html' ) ) {
		file_put_contents( $d['dir'] . 'index.html', '' ); // phpcs:ignore
	}
	$base = sanitize_file_name( pathinfo( $f['name'], PATHINFO_FILENAME ) );
	$base = $base ? substr( $base, 0, 40 ) : 'zvuk';
	$file = wp_unique_filename( $d['dir'], $base . '.' . $ext );
	if ( ! move_uploaded_file( $f['tmp_name'], $d['dir'] . $file ) ) {
		myc_admin_back( 'my-chat-sounds', 'Súbor sa nepodarilo uložiť.' );
	}
	$name = trim( sanitize_text_field( wp_unslash( $_POST['snd_name'] ?? '' ) ) ); // phpcs:ignore
	$list = myc_sound_files();
	$id   = strtolower( wp_generate_password( 8, false ) );
	$list[ $id ] = array( 'name' => $name ? mb_substr( $name, 0, 40 ) : $base, 'file' => $file, 'url' => $d['url'] . $file, 'size' => (int) $f['size'] );
	update_option( 'myc_sound_files', $list, false );
	myc_admin_back( 'my-chat-sounds', 'Zvuk je nahraný. Vyber ho pri udalosti nižšie a ulož.' );
} );

/** Zmazanie vlastného zvuku (udalosti s ním sa vrátia na predvolený tón). */
add_action( 'admin_post_myc_sound_del', function () {
	myc_admin_check( 'myc_sound_del' );
	$id   = sanitize_key( wp_unslash( $_POST['id'] ?? '' ) ); // phpcs:ignore
	$list = myc_sound_files();
	if ( isset( $list[ $id ] ) && ! empty( $_POST['ok'] ) ) {
		$p = myc_sound_dir()['dir'] . basename( $list[ $id ]['file'] );
		if ( file_exists( $p ) ) {
			wp_delete_file( $p );
		}
		unset( $list[ $id ] );
		update_option( 'myc_sound_files', $list, false );
		$snd = (array) get_option( 'myc_sounds', array() );
		foreach ( $snd as $k => $x ) {
			if ( isset( $x['s'] ) && 'f:' . $id === $x['s'] ) {
				unset( $snd[ $k ] );
			}
		}
		update_option( 'myc_sounds', $snd, false );
	}
	myc_admin_back( 'my-chat-sounds', 'Zvuk je zmazaný.' );
} );
