<?php
/**
 * My Chat: administrácia. Prehľad a miestnosti, Správy (nahlásené, posledné, stlmenie a blokovanie),
 * Nastavenia, Plán vývoja. Všetky akcie cez admin-post s kontrolou oprávnenia a nonce.
 */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

add_action( 'admin_menu', function () {
	add_menu_page( 'My Chat', 'My Chat', 'manage_options', 'my-chat', 'myc_admin_page', 'dashicons-format-chat', '34.1' );
	add_submenu_page( 'my-chat', 'My Chat: Prehľad', 'Prehľad a miestnosti', 'manage_options', 'my-chat', 'myc_admin_page' );
	add_submenu_page( 'my-chat', 'My Chat: Správy', 'Správy', 'manage_options', 'my-chat-messages', 'myc_admin_messages' );
	add_submenu_page( 'my-chat', 'My Chat: Nastavenia', 'Nastavenia', 'manage_options', 'my-chat-settings', 'myc_admin_settings' );
	add_submenu_page( 'my-chat', 'My Chat: Plán vývoja', 'Plán vývoja', 'manage_options', 'my-chat-plan', 'myc_admin_plan' );
} );

function myc_admin_head( $title, $lead = '' ) {
	echo '<h1>' . esc_html( $title ) . ' <small style="font-size:13px;color:#646970">v' . esc_html( MYC_VERSION ) . '</small></h1>';
	if ( $lead ) {
		echo '<p>' . esc_html( $lead ) . '</p>';
	}
	if ( isset( $_GET['myc_msg'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
		echo '<div class="notice notice-success is-dismissible"><p>' . esc_html( sanitize_text_field( wp_unslash( $_GET['myc_msg'] ) ) ) . '</p></div>'; // phpcs:ignore WordPress.Security.NonceVerification
	}
}

/** Autor správy v administrácii: meno, alebo prezývka hosťa s označením. */
function myc_admin_author( $uid, $guest, $nick ) {
	return (int) $uid ? myc_name( (int) $uid ) : ( $nick ? $nick : 'Hosť' ) . ' (hosť)';
}

function myc_admin_back( $page, $msg ) {
	wp_safe_redirect( add_query_arg( array( 'page' => $page, 'myc_msg' => rawurlencode( $msg ) ), admin_url( 'admin.php' ) ) );
	exit;
}

function myc_admin_check( $action ) {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( 'Nemáš oprávnenie.' );
	}
	check_admin_referer( $action );
}

/* Prehľad a miestnosti */
function myc_admin_page() {
	global $wpdb;
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$cut    = time() - MYC_KEEP;
	$msgs   = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'messages' ) . ' WHERE created >= %d', $cut ) );
	$online = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM ' . myc_t( 'presence' ) . ' WHERE seen >= %d', time() - MYC_ONLINE ) );
	$rep    = (int) $wpdb->get_var( 'SELECT COUNT(*) FROM ' . myc_t( 'reports' ) . ' WHERE done = 0' );
	$people = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(DISTINCT user_id) FROM ' . myc_t( 'messages' ) . ' WHERE created >= %d', $cut ) );
	?>
	<div class="wrap">
		<?php myc_admin_head( 'My Chat', 'Chat pre celý web: bublina vpravo dole na každej stránke, verejné miestnosti. Hostia čítajú, prihlásení píšu. Správy sú uložené zašifrované; samy sa mažú len v Tajnej miestnosti (po hodine), inde len podľa časovača ⏳, ktorý si zapne autor.' ); ?>
		<div style="display:flex;gap:12px;flex-wrap:wrap;margin:12px 0">
			<?php foreach ( array( array( $msgs, 'správ za 24 h' ), array( $people, 'pisateľov za 24 h' ), array( $online, 'online teraz' ), array( $rep, 'nahlásených' ) ) as $k ) : ?>
				<div class="card" style="margin:0;min-width:150px;padding:10px 16px"><div style="font-size:26px;font-weight:700"><?php echo (int) $k[0]; ?></div><div style="color:#646970"><?php echo esc_html( $k[1] ); ?></div></div>
			<?php endforeach; ?>
		</div>
		<?php if ( $rep ) : ?>
			<p><a class="button button-primary" href="<?php echo esc_url( admin_url( 'admin.php?page=my-chat-messages' ) ); ?>">Nahlásené správy (<?php echo (int) $rep; ?>)</a></p>
		<?php endif; ?>
		<h2>Miestnosti</h2>
		<p>Skupina určuje, pod ktorým nadpisom sa miestnosť zobrazí (Všeobecné, Správy alebo Snooker). Vypnutá miestnosť sa v chate nezobrazuje. Zmazaním miestnosti sa zmažú aj jej správy.</p>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="myc_rooms">
			<?php wp_nonce_field( 'myc_rooms' ); ?>
			<table class="widefat striped" style="max-width:1000px">
				<thead><tr><th style="width:60px">Poradie</th><th>Názov</th><th>Popis</th><th style="width:130px">Skupina</th><th style="width:70px">Zapnutá</th><th style="width:70px">Zmazať</th></tr></thead>
				<tbody>
				<?php foreach ( myc_rooms( true ) as $r ) : $i = (int) $r['id']; ?>
					<tr>
						<td><input type="number" name="r[<?php echo $i; ?>][sort]" value="<?php echo (int) $r['sort']; ?>" style="width:60px"></td>
						<td><input type="text" name="r[<?php echo $i; ?>][name]" value="<?php echo esc_attr( $r['name'] ); ?>" class="regular-text" style="width:100%"></td>
						<td><input type="text" name="r[<?php echo $i; ?>][descr]" value="<?php echo esc_attr( $r['descr'] ); ?>" style="width:100%"></td>
						<td><select name="r[<?php echo $i; ?>][grp]"><?php foreach ( myc_room_groups() as $gk => $gn ) : ?><option value="<?php echo esc_attr( $gk ); ?>" <?php selected( $r['grp'], $gk ); ?>><?php echo esc_html( $gn ); ?></option><?php endforeach; ?></select></td>
						<td><input type="checkbox" name="r[<?php echo $i; ?>][active]" value="1" <?php checked( (int) $r['active'], 1 ); ?>></td>
						<td><input type="checkbox" name="r[<?php echo $i; ?>][del]" value="1"></td>
					</tr>
				<?php endforeach; ?>
					<tr>
						<td><input type="number" name="new[sort]" value="200" style="width:60px"></td>
						<td><input type="text" name="new[name]" placeholder="Nová miestnosť" style="width:100%"></td>
						<td><input type="text" name="new[descr]" placeholder="Krátky popis" style="width:100%"></td>
						<td><select name="new[grp]"><option value="general">Všeobecné</option><option value="news">Správy</option><option value="snooker">Snooker</option><option value="trains">Vlaky</option><option value="planes">Lietadlá</option></select></td>
						<td colspan="2"></td>
					</tr>
				</tbody>
			</table>
			<p><button class="button button-primary">Uložiť miestnosti</button></p>
		</form>
		<?php
		$chs = $wpdb->get_results( 'SELECT r.*, (SELECT COUNT(*) FROM ' . myc_t( 'members' ) . ' m WHERE m.room_id = r.id) members, (SELECT COUNT(*) FROM ' . myc_t( 'messages' ) . " x WHERE x.room_id = r.id) msgs FROM " . myc_t( 'rooms' ) . " r WHERE r.kind = 'channel' ORDER BY r.id DESC LIMIT 300", ARRAY_A );
		$dms = (int) $wpdb->get_var( 'SELECT COUNT(*) FROM ' . myc_t( 'rooms' ) . " WHERE kind = 'dm'" );
		?>
		<h2>Kanály používateľov (<?php echo count( (array) $chs ); ?>)</h2>
		<p>Kanály zakladajú používatelia od úrovne <?php echo (int) MYC_CH_LEVEL; ?> (najviac <?php echo (int) MYC_CH_MAX; ?> na človeka). Súkromných rozhovorov: <?php echo (int) $dms; ?> (ich obsah sa v administrácii neukazuje, správca vidí len nahlásené správy).</p>
		<table class="widefat striped" style="max-width:1000px">
			<thead><tr><th>Kanál</th><th style="width:150px">Zakladateľ</th><th style="width:230px">Vlastnosti</th><th style="width:70px">Členov</th><th style="width:70px">Správ</th><th style="width:90px">Založený</th><th style="width:90px"></th></tr></thead>
			<tbody>
			<?php if ( ! $chs ) : ?>
				<tr><td colspan="7">Zatiaľ nikto nezaložil kanál.</td></tr>
			<?php endif; ?>
			<?php foreach ( (array) $chs as $c ) : ?>
				<tr>
					<td><strong><?php echo esc_html( $c['icon'] . ' ' . $c['name'] ); ?></strong><br><small><?php echo esc_html( $c['descr'] ); ?></small></td>
					<td><?php echo esc_html( myc_name( (int) $c['owner'] ) ); ?></td>
					<td><?php echo esc_html( implode( ', ', array_filter( array( 'private' === $c['vis'] ? 'súkromný' : 'verejný', (int) $c['ro'] ? 'len na čítanie' : '', (int) $c['secret'] ? 'tajná komunikácia (' . myc_keep_label( (int) $c['keep'] ) . ')' : '' ) ) ) ); ?></td>
					<td><?php echo (int) $c['members']; ?></td>
					<td><?php echo (int) $c['msgs']; ?></td>
					<td><?php echo esc_html( wp_date( 'j. n. Y', (int) $c['created'] ) ); ?></td>
					<td><a class="button button-small button-link-delete" href="<?php echo esc_url( wp_nonce_url( add_query_arg( array( 'action' => 'myc_mod', 'do' => 'delch', 'id' => (int) $c['id'] ), admin_url( 'admin-post.php' ) ), 'myc_mod' ) ); ?>">Zrušiť</a></td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
		<p><a href="<?php echo esc_url( admin_url( 'admin.php?page=my-chat-plan' ) ); ?>">Plán vývoja a denník zmien</a></p>
	</div>
	<?php
}

add_action( 'admin_post_myc_rooms', function () {
	global $wpdb;
	myc_admin_check( 'myc_rooms' );
	$t = myc_t( 'rooms' );
	foreach ( (array) ( $_POST['r'] ?? array() ) as $id => $r ) { // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
		$id = (int) $id;
		$r  = wp_unslash( $r );
		if ( ! empty( $r['del'] ) ) {
			$wpdb->delete( $t, array( 'id' => $id ) );
			$wpdb->delete( myc_t( 'messages' ), array( 'room_id' => $id ) );
			continue;
		}
		$name = sanitize_text_field( $r['name'] ?? '' );
		if ( '' === $name ) {
			continue;
		}
		$wpdb->update( $t, array(
			'name'   => mb_substr( $name, 0, 80 ),
			'descr'  => mb_substr( sanitize_text_field( $r['descr'] ?? '' ), 0, 190 ),
			'grp'    => isset( myc_room_groups()[ $r['grp'] ?? '' ] ) ? $r['grp'] : 'general',
			'sort'   => (int) ( $r['sort'] ?? 0 ),
			'active' => empty( $r['active'] ) ? 0 : 1,
		), array( 'id' => $id ) );
	}
	$n = wp_unslash( $_POST['new'] ?? array() ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	$name = sanitize_text_field( $n['name'] ?? '' );
	if ( '' !== $name ) {
		$slug = sanitize_title( $name );
		if ( $wpdb->get_var( $wpdb->prepare( "SELECT id FROM $t WHERE slug = %s", $slug ) ) ) {
			$slug .= '-' . wp_rand( 100, 999 );
		}
		$wpdb->insert( $t, array( 'slug' => $slug, 'name' => mb_substr( $name, 0, 80 ), 'descr' => mb_substr( sanitize_text_field( $n['descr'] ?? '' ), 0, 190 ), 'grp' => isset( myc_room_groups()[ $n['grp'] ?? '' ] ) ? $n['grp'] : 'general', 'sort' => (int) ( $n['sort'] ?? 200 ), 'active' => 1, 'kind' => 'room', 'keep' => 0, 'created' => 1 ) );
	}
	myc_bump();
	myc_admin_back( 'my-chat', 'Miestnosti sú uložené.' );
} );

/* Správy: nahlásené a posledné */
function myc_admin_messages() {
	global $wpdb;
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$room  = isset( $_GET['room'] ) ? (int) $_GET['room'] : 0; // phpcs:ignore WordPress.Security.NonceVerification
	$rooms = array();
	foreach ( myc_rooms( true ) as $r ) {
		$rooms[ (int) $r['id'] ] = $r['name'];
	}
	$reports = $wpdb->get_results( 'SELECT * FROM ' . myc_t( 'reports' ) . ' WHERE done = 0 ORDER BY id DESC LIMIT 100', ARRAY_A );
	// súkromné rozhovory a súkromné kanály sa tu neukazujú (len ak ich niekto nahlási)
	$where   = $wpdb->prepare( 'WHERE created >= %d', time() - MYC_KEEP ) . ( $room ? $wpdb->prepare( ' AND room_id = %d', $room ) : '' ) . ' AND room_id IN (SELECT id FROM ' . myc_t( 'rooms' ) . " WHERE kind = 'room' OR (kind = 'channel' AND vis = 'public'))";
	$msgs    = $wpdb->get_results( 'SELECT * FROM ' . myc_t( 'messages' ) . " $where ORDER BY id DESC LIMIT 200", ARRAY_A );
	$act     = function ( $label, $do, $args, $cls = 'button button-small' ) {
		$url = wp_nonce_url( add_query_arg( array_merge( array( 'action' => 'myc_mod', 'do' => $do ), $args ), admin_url( 'admin-post.php' ) ), 'myc_mod' );
		return '<a class="' . esc_attr( $cls ) . '" href="' . esc_url( $url ) . '">' . esc_html( $label ) . '</a>';
	};
	?>
	<div class="wrap">
		<?php myc_admin_head( 'My Chat: Správy', 'Nahlásené správy a správy za posledných 24 hodín. Stlmenie zakáže písať na 24 hodín, blokovanie natrvalo (odblokovanie v Nastaveniach).' ); ?>
		<h2>Nahlásené (<?php echo count( (array) $reports ); ?>)</h2>
		<?php if ( ! $reports ) : ?>
			<p>Nič nahlásené.</p>
		<?php else : ?>
			<table class="widefat striped" style="max-width:1100px">
				<thead><tr><th style="width:120px">Kedy</th><th style="width:140px">Miestnosť</th><th style="width:140px">Autor</th><th>Správa</th><th style="width:130px">Nahlásil</th><th style="width:330px">Akcia</th></tr></thead>
				<tbody>
				<?php foreach ( $reports as $r ) : ?>
					<tr>
						<td><?php echo esc_html( wp_date( 'j. n. H:i', (int) $r['created'] ) ); ?></td>
						<td><?php echo esc_html( $rooms[ (int) $r['room_id'] ] ?? '?' ); ?></td>
						<td><?php echo esc_html( myc_admin_author( $r['author_id'], $r['guest'], $r['nick'] ) ); ?></td>
						<td><?php echo esc_html( myc_decrypt( $r['body'] ) ); ?></td>
						<td><?php echo esc_html( myc_name( (int) $r['user_id'] ) ); ?></td>
						<td>
							<?php
							echo $act( 'Zmazať správu', 'delrep', array( 'id' => (int) $r['msg_id'], 'rep' => (int) $r['id'] ) ) . ' ';
							$who = (int) $r['author_id'] ? array( 'uid' => (int) $r['author_id'] ) : array( 'gid' => $r['guest'] );
							echo $act( 'Stlmiť 24 h', 'mute', $who + array( 'rep' => (int) $r['id'] ) ) . ' ';
							echo $act( 'Zablokovať', 'ban', $who + array( 'rep' => (int) $r['id'] ) ) . ' ';
							echo $act( 'Vybavené', 'done', array( 'rep' => (int) $r['id'] ) );
							?>
						</td>
					</tr>
				<?php endforeach; ?>
				</tbody>
			</table>
		<?php endif; ?>
		<h2>Posledné správy</h2>
		<form method="get" style="margin-bottom:8px">
			<input type="hidden" name="page" value="my-chat-messages">
			<select name="room"><option value="0">Všetky miestnosti</option>
				<?php foreach ( $rooms as $id => $n ) : ?>
					<option value="<?php echo (int) $id; ?>" <?php selected( $room, $id ); ?>><?php echo esc_html( $n ); ?></option>
				<?php endforeach; ?>
			</select>
			<button class="button">Zobraziť</button>
		</form>
		<table class="widefat striped" style="max-width:1100px">
			<thead><tr><th style="width:120px">Kedy</th><th style="width:140px">Miestnosť</th><th style="width:140px">Autor</th><th>Správa</th><th style="width:260px">Akcia</th></tr></thead>
			<tbody>
			<?php if ( ! $msgs ) : ?>
				<tr><td colspan="5">Za posledných 24 hodín žiadne správy.</td></tr>
			<?php endif; ?>
			<?php foreach ( (array) $msgs as $m ) : ?>
				<tr>
					<td><?php echo esc_html( wp_date( 'j. n. H:i', (int) $m['created'] ) ); ?></td>
					<td><?php echo esc_html( $rooms[ (int) $m['room_id'] ] ?? '?' ); ?></td>
					<td><?php echo esc_html( myc_admin_author( $m['user_id'], $m['guest'], $m['nick'] ) ); ?></td>
					<td><?php echo (int) ( $m['e2e'] ?? 0 ) ? '<em>🔐 šifrovaná správa (prečíta ju len člen rozhovoru)</em>' : esc_html( myc_decrypt( $m['body'] ) ); ?></td>
					<td>
						<?php
						echo $act( 'Zmazať', 'del', array( 'id' => (int) $m['id'] ) ) . ' ';
						if ( ! (int) $m['user_id'] && $m['guest'] ) {
							echo $act( 'Stlmiť 24 h', 'mute', array( 'gid' => $m['guest'] ) ) . ' ';
							echo $act( 'Zablokovať', 'ban', array( 'gid' => $m['guest'] ) );
						} elseif ( (int) $m['user_id'] !== get_current_user_id() ) {
							echo $act( 'Stlmiť 24 h', 'mute', array( 'uid' => (int) $m['user_id'] ) ) . ' ';
							echo $act( 'Zablokovať', 'ban', array( 'uid' => (int) $m['user_id'] ) );
						}
						?>
					</td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
	</div>
	<?php
}

add_action( 'admin_post_myc_mod', function () {
	global $wpdb;
	myc_admin_check( 'myc_mod' );
	$do  = sanitize_key( $_GET['do'] ?? '' ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	$id  = (int) ( $_GET['id'] ?? 0 );
	$uid = (int) ( $_GET['uid'] ?? 0 );
	$rep = (int) ( $_GET['rep'] ?? 0 );
	$gid = preg_replace( '/[^a-f0-9]/', '', (string) ( $_GET['gid'] ?? '' ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	$msg = 'Hotovo.';
	if ( $gid ) {
		$gt = myc_t( 'guests' );
		$g  = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM $gt WHERE gid = %s", $gid ), ARRAY_A );
		if ( $g && 'mute' === $do ) {
			$wpdb->update( $gt, array( 'mute' => time() + DAY_IN_SECONDS ), array( 'gid' => $gid ) );
			$msg = $g['nick'] . ' (hosť) má písanie stlmené na 24 hodín.';
		} elseif ( $g && 'ban' === $do ) {
			$wpdb->update( $gt, array( 'banned' => 1 ), array( 'gid' => $gid ) );
			$msg = $g['nick'] . ' (hosť) má zákaz v chate (nové prezývky z tej istej IP adresy tiež nie).';
		} elseif ( $g && 'unban' === $do ) {
			function_exists( 'myc_ban_clear_guest' ) ? myc_ban_clear_guest( $gid ) : $wpdb->update( $gt, array( 'banned' => 0, 'mute' => 0 ), array( 'gid' => $gid ) );
			$msg = $g['nick'] . ' (hosť) môže znova písať.';
		}
		if ( $rep ) {
			$wpdb->update( myc_t( 'reports' ), array( 'done' => 1 ), array( 'id' => $rep ) );
		}
		myc_admin_back( 'unban' === $do ? 'my-chat-settings' : 'my-chat-messages', $msg );
	}
	if ( 'delch' === $do && $id ) {
		$ch = myc_room( $id );
		if ( $ch && 'channel' === $ch['kind'] ) {
			if ( empty( $_GET['sure'] ) ) {
				$sure = wp_nonce_url( add_query_arg( array( 'action' => 'myc_mod', 'do' => 'delch', 'id' => $id, 'sure' => 1 ), admin_url( 'admin-post.php' ) ), 'myc_mod' );
				wp_die( '<h1>Zrušiť kanál?</h1><p>Kanál <strong>' . esc_html( $ch['name'] ) . '</strong> sa zruší aj so všetkými správami a členmi. Nedá sa to vrátiť.</p><p><a class="button button-primary" href="' . esc_url( $sure ) . '">Áno, zrušiť kanál</a> <a class="button" href="' . esc_url( admin_url( 'admin.php?page=my-chat' ) ) . '">Nie, späť</a></p>', 'Zrušiť kanál?' );
			}
			myc_channel_remove( $id );
			myc_admin_back( 'my-chat', 'Kanál ' . $ch['name'] . ' je zrušený.' );
		}
	}
	if ( in_array( $do, array( 'del', 'delrep' ), true ) && $id ) {
		$wpdb->delete( myc_t( 'messages' ), array( 'id' => $id ) );
		myc_bump( array( $id ) );
		$msg = 'Správa je zmazaná.';
	}
	if ( 'mute' === $do && $uid && ! user_can( $uid, 'manage_options' ) ) {
		update_user_meta( $uid, 'myc_mute', time() + DAY_IN_SECONDS );
		$msg = myc_name( $uid ) . ' má písanie stlmené na 24 hodín.';
	}
	if ( 'ban' === $do && $uid && ! user_can( $uid, 'manage_options' ) ) {
		update_user_meta( $uid, 'myc_ban', time() );
		update_user_meta( $uid, 'myc_ban_by', get_current_user_id() );
		if ( function_exists( 'myc_ban_voice_out' ) ) {
			myc_ban_voice_out( $uid );
		}
		$msg = myc_name( $uid ) . ' má zákaz v chate (natrvalo).';
	}
	if ( 'unban' === $do && $uid ) {
		function_exists( 'myc_ban_clear_user' ) ? myc_ban_clear_user( $uid ) : delete_user_meta( $uid, 'myc_ban' );
		delete_user_meta( $uid, 'myc_mute' );
		$msg = myc_name( $uid ) . ' môže znova písať.';
	}
	if ( $rep ) {
		$wpdb->update( myc_t( 'reports' ), array( 'done' => 1 ), array( 'id' => $rep ) );
	}
	myc_admin_back( 'unban' === $do ? 'my-chat-settings' : 'my-chat-messages', $msg );
} );

/* Nastavenia */
function myc_admin_settings() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$s       = myc_settings();
	$blocked = get_users( array( 'meta_query' => array( 'relation' => 'OR', array( 'key' => 'myc_ban', 'compare' => 'EXISTS' ), array( 'key' => 'myc_mute', 'value' => time(), 'compare' => '>', 'type' => 'NUMERIC' ) ), 'number' => 200 ) );
	?>
	<div class="wrap">
		<?php myc_admin_head( 'My Chat: Nastavenia' ); ?>
		<?php
		if ( function_exists( 'myc_inv_form' ) ) {
			echo '<div style="background:#fff;border:1px solid #c3c4c7;border-radius:8px;padding:4px 20px 16px;margin:12px 0 24px;max-width:1000px">';
			myc_inv_form( 'my-chat-settings' );
			echo '</div>';
		}
		?>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="myc_settings">
			<?php wp_nonce_field( 'myc_settings' ); ?>
			<table class="form-table">
				<tr><th>Bublina na webe</th><td><label><input type="checkbox" name="bubble" value="1" <?php checked( (int) $s['bubble'], 1 ); ?>> Zobraziť bublinu chatu vpravo dole na každej stránke webu</label><p class="description">Hry My Snooker a My Rooms majú vlastné stránky, chat v nich bude s vlastným rozhraním.</p></td></tr>
				<tr><th>Správ za minútu</th><td><input type="number" name="per_min" min="1" max="60" value="<?php echo (int) $s['per_min']; ?>" style="width:70px"> najviac (každý, ochrana proti zahlteniu)</td></tr>
				<tr><th>Hlasové kanály</th><td><input type="number" name="voice_max" min="2" max="50" value="<?php echo (int) $s['voice_max']; ?>" style="width:80px"> ľudí najviac v jednom hovore (hlas, video, zdieľanie obrazovky; server LiveKit na live.hedlajner.sk)</td></tr>
				<tr><th>Najdlhšia správa</th><td><input type="number" name="max_words" min="10" max="2000" value="<?php echo (int) $s['max_words']; ?>" style="width:80px"> slov</td></tr>
				<tr><th>Hostia</th><td><label><input type="checkbox" name="guests" value="1" <?php checked( (int) $s['guests'], 1 ); ?>> Neprihlásení môžu písať s vlastnou prezývkou (len text)</label><br><input type="number" name="guest_day" min="0" max="10000" value="<?php echo (int) $s['guest_day']; ?>" style="width:80px"> správ za deň najviac, potom treba prihlásenie (počíta sa podľa prehliadača aj IP adresy; 0 = bez obmedzenia)</td></tr>
				<?php $kk = function_exists( 'myc_klipy_key' ) ? myc_klipy_key() : ''; ?>
				<tr><th>GIF-y a nálepky (KLIPY)</th><td><input type="password" name="klipy_key" value="" autocomplete="off" class="regular-text" placeholder="<?php echo $kk ? esc_attr( 'uložený (…' . substr( $kk, -4 ) . ')' ) : 'API kľúč z klipy.com/developers'; ?>"><?php if ( $kk ) : ?> <label><input type="checkbox" name="klipy_del" value="1"> zmazať kľúč</label><?php endif; ?><p class="description">Kľúč si vytvoríš v KLIPY Partner Panel (klipy.com/developers). Prázdne pole = kľúč sa nemení. Bez kľúča sa záložky GIF a Nálepky v chate neukážu.</p></td></tr>
				<?php $jk = (string) get_option( 'myc_jokes', '' ); $jn = function_exists( 'myc_jokes' ) ? count( myc_jokes() ) : 0; ?>
				<tr><th>Vtip dňa</th><td><textarea name="jokes" rows="8" class="large-text" placeholder="Prázdne = vstavaných <?php echo (int) count( function_exists( 'myc_jokes_builtin' ) ? myc_jokes_builtin() : array() ); ?> vtipov. Vlastné vtipy oddeľ prázdnym riadkom."><?php echo esc_textarea( $jk ); ?></textarea><p class="description">Každé ráno o 8:00 pošle asistent Hedlajner do miestnosti 😂 Vtip dňa ďalší vtip zo zoznamu (bez opakovania, kým sa neminú). Teraz <?php echo (int) $jn; ?> vtipov. Viac riadkov = jeden vtip; vtipy oddeľ prázdnym riadkom.</p></td></tr>
				<tr><th>Zakázané slová</th><td><textarea name="words" rows="6" class="large-text code" placeholder="jedno slovo na riadok"><?php echo esc_textarea( $s['words'] ); ?></textarea><p class="description">Nahradia sa hviezdičkami. Jedno slovo alebo slovné spojenie na riadok.</p></td></tr>
			</table>
			<p><button class="button button-primary">Uložiť nastavenia</button></p>
		</form>
		<h2>Stlmení a zablokovaní</h2>
		<?php
		global $wpdb;
		$gb = $wpdb->get_results( $wpdb->prepare( 'SELECT * FROM ' . myc_t( 'guests' ) . ' WHERE banned = 1 OR mute > %d ORDER BY created DESC LIMIT 200', time() ), ARRAY_A );
		foreach ( (array) $gb as $g ) :
			$url = wp_nonce_url( add_query_arg( array( 'action' => 'myc_mod', 'do' => 'unban', 'gid' => $g['gid'] ), admin_url( 'admin-post.php' ) ), 'myc_mod' );
			?>
			<p><?php echo esc_html( $g['nick'] . ' (hosť): ' . ( $g['banned'] ? 'zablokovaný' : 'stlmený do ' . wp_date( 'j. n. H:i', (int) $g['mute'] ) ) ); ?> <a class="button button-small" href="<?php echo esc_url( $url ); ?>">Povoliť písanie</a></p>
		<?php endforeach; ?>
		<?php if ( ! $blocked && ! $gb ) : ?>
			<p>Nikto.</p>
		<?php else : ?>
			<ul>
				<?php foreach ( $blocked as $u ) : $url = wp_nonce_url( add_query_arg( array( 'action' => 'myc_mod', 'do' => 'unban', 'uid' => $u->ID ), admin_url( 'admin-post.php' ) ), 'myc_mod' ); ?>
					<li><?php echo esc_html( myc_name( $u->ID ) . ': ' . myc_blocked( $u->ID ) ); ?> <a class="button button-small" href="<?php echo esc_url( $url ); ?>">Povoliť písanie</a></li>
				<?php endforeach; ?>
			</ul>
		<?php endif; ?>
	</div>
	<?php
}

add_action( 'admin_post_myc_settings', function () {
	myc_admin_check( 'myc_settings' );
	update_option( 'myc_settings', array(
		'bubble' => empty( $_POST['bubble'] ) ? 0 : 1,
		'per_min'   => max( 1, min( 60, (int) ( $_POST['per_min'] ?? 10 ) ) ),
		'max_words' => max( 10, min( 2000, (int) ( $_POST['max_words'] ?? 500 ) ) ),
		'guests'    => empty( $_POST['guests'] ) ? 0 : 1,
		'guest_day' => max( 0, min( 10000, (int) ( $_POST['guest_day'] ?? 0 ) ) ),
		'voice_max' => max( 2, min( 50, (int) ( $_POST['voice_max'] ?? 10 ) ) ),
		'words'  => sanitize_textarea_field( wp_unslash( $_POST['words'] ?? '' ) ), // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	) );
	if ( isset( $_POST['jokes'] ) ) {
		update_option( 'myc_jokes', sanitize_textarea_field( wp_unslash( $_POST['jokes'] ) ), false ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	}
	if ( ! empty( $_POST['klipy_del'] ) ) {
		delete_option( 'myc_klipy_key' );
	} elseif ( '' !== trim( (string) ( $_POST['klipy_key'] ?? '' ) ) ) {
		update_option( 'myc_klipy_key', preg_replace( '/[^A-Za-z0-9_\-]/', '', wp_unslash( $_POST['klipy_key'] ) ), false ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	}
		myc_admin_back( 'my-chat-settings', 'Nastavenia sú uložené.' );
} );

/* Plán vývoja */
function myc_admin_plan() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$labels = array(
		'done' => array( 'Hotové', '#008a20', '#edfaef' ),
		'now'  => array( 'Práve sa robí', '#996800', '#fcf9e8' ),
		'next' => array( 'Čaká', '#646970', '#f6f7f7' ),
		'later' => array( 'Neskôr', '#646970', '#f6f7f7' ),
	);
	?>
	<div class="wrap">
		<?php myc_admin_head( 'My Chat: plán vývoja', 'Vlastný plán doplnku My Chat. Robí sa postupne, po každej etape je chat hneď na webe.' ); ?>
		<?php
		foreach ( myc_roadmap() as $st ) :
			$l     = $labels[ $st['status'] ] ?? $labels['next'];
			$total = count( $st['items'] );
			$done  = count( array_filter( $st['items'], function ( $i ) { return ! empty( $i[1] ); } ) );
			$pct   = $total ? round( 100 * $done / $total ) : 0;
			?>
			<div class="card" style="max-width:860px;margin:0 0 14px;border-left:4px solid <?php echo esc_attr( $l[1] ); ?>">
				<h2 style="margin:8px 0 4px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
					<?php echo esc_html( $st['n'] . '. etapa: ' . $st['title'] ); ?>
					<span style="font-size:12px;font-weight:600;color:<?php echo esc_attr( $l[1] ); ?>;background:<?php echo esc_attr( $l[2] ); ?>;padding:2px 8px;border-radius:10px"><?php echo esc_html( $l[0] ); ?></span>
					<span style="font-size:12px;color:#646970;font-weight:400"><?php echo esc_html( $done . ' z ' . $total ); ?></span>
				</h2>
				<p style="margin:0 0 8px;color:#50575e"><?php echo esc_html( $st['goal'] ); ?></p>
				<div style="height:6px;background:#f0f0f1;border-radius:3px;overflow:hidden;margin-bottom:8px"><div style="height:100%;width:<?php echo (int) $pct; ?>%;background:<?php echo esc_attr( $l[1] ); ?>"></div></div>
				<ul style="margin:0 0 6px">
					<?php foreach ( $st['items'] as $it ) : ?>
						<li style="display:flex;gap:8px;align-items:flex-start;margin:3px 0">
							<span class="dashicons <?php echo $it[1] ? 'dashicons-yes-alt' : 'dashicons-marker'; ?>" style="color:<?php echo $it[1] ? '#008a20' : '#a7aaad'; ?>;font-size:18px;width:18px;height:18px"></span>
							<span<?php echo $it[1] ? '' : ' style="color:#50575e"'; ?>><?php echo esc_html( $it[0] ); ?></span>
						</li>
					<?php endforeach; ?>
				</ul>
			</div>
		<?php endforeach; ?>
		<h2>Denník zmien</h2>
		<table class="widefat striped" style="max-width:860px">
			<thead><tr><th style="width:80px">Verzia</th><th style="width:110px">Dátum</th><th>Zmena</th></tr></thead>
			<tbody>
			<?php foreach ( myc_changelog() as $c ) : ?>
				<tr><td><?php echo esc_html( $c[0] ); ?></td><td><?php echo esc_html( $c[1] ); ?></td><td><?php echo esc_html( $c[2] ); ?></td></tr>
			<?php endforeach; ?>
			</tbody>
		</table>
	</div>
	<?php
}
