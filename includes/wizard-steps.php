<?php
/** My Chat: kroky do sprievodcu nového používateľa (My Users, hedlajner.sk/sprievodca/). */
if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Ponuka možností ako dlaždice (radio). */
function myc_wiz_opts( $name, array $opts, $cur ) {
	$h = '<div class="opts" role="radiogroup">';
	foreach ( $opts as $v => $o ) {
		$h .= '<label class="opt"><input type="radio" name="' . esc_attr( $name ) . '" value="' . esc_attr( $v ) . '"' . checked( (string) $cur, (string) $v, false ) . '><b>' . esc_html( $o[0] ) . '</b>' . ( ! empty( $o[1] ) ? '<small>' . esc_html( $o[1] ) . '</small>' : '' ) . '</label>';
	}
	return $h . '</div>';
}

/*
 * 0.83.0 (Robo 18. 11. 2026): chat má vlastného sprievodcu priamo v chate (pri prvom otvorení nového účtu,
 * inak Nastavenia → Sprievodca). Kroky chatu sa do webového sprievodcu (hedlajner.sk/sprievodca/) už nepridávajú.
 */
if ( ! defined( 'MYC_WEB_WIZARD_STEPS' ) ) {
	define( 'MYC_WEB_WIZARD_STEPS', false );
}
MYC_WEB_WIZARD_STEPS && add_filter( 'my_users_wizard_steps', function ( $steps, $uid ) {
	$p    = myc_prefs( $uid );
	$u    = get_userdata( $uid );
	$save = rest_url( 'my-chat/v1/prefs' );
	$acc  = (string) get_avatar_url( $uid, array( 'size' => 96 ) );
	$cur  = myc_avatar( $uid );

	// 1. Meno, fotka a farba v chate
	$sw = '';
	foreach ( myc_pref_colors() as $c ) {
		$sw .= '<label class="sw" style="background:' . esc_attr( $c ? $c : 'conic-gradient(#ececef 0 50%,#6b6b75 0)' ) . '" title="' . esc_attr( $c ? $c : 'Predvolená' ) . '"><input type="radio" name="color" value="' . esc_attr( $c ) . '"' . checked( $p['color'], $c, false ) . ' aria-label="' . esc_attr( $c ? 'Farba ' . $c : 'Predvolená farba' ) . '"></label>';
	}
	$ini = mb_strtoupper( mb_substr( $p['nick'] ? $p['nick'] : $u->display_name, 0, 1 ) );
	$steps['chat'] = array(
		'order' => 20,
		'kick'  => 'CHAT',
		'title' => 'Ako ťa uvidia v chate',
		'lead'  => 'Meno, fotka a farba mena sa ukazujú pri tvojich správach.',
		'html'  => '<div class="myc-wz-prev" aria-hidden="true"><span class="av" data-av style="' . ( $cur ? 'background-image:url(' . esc_url( $cur ) . ')' : '' ) . '">' . ( $cur ? '' : esc_html( $ini ) ) . '</span><span><b data-nm style="color:' . esc_attr( $p['color'] ? $p['color'] : '#ececef' ) . '">' . esc_html( $p['nick'] ? $p['nick'] : $u->display_name ) . '</b><small>Ahoj, som tu nový 👋</small></span></div>'
			. '<label class="f"><span>Meno v chate</span><input type="text" name="nick" maxlength="24" value="' . esc_attr( $p['nick'] ) . '" placeholder="' . esc_attr( $u->display_name ) . '"><small>2 až 24 znakov. Prázdne = zobrazované meno z účtu.</small></label>'
			. '<div class="f"><span>Fotka</span>' . myc_wiz_opts( 'av', array_filter( array(
				'initials' => array( 'Iniciály', 'Písmeno vo farbe' ),
				'account'  => $acc ? array( 'Z účtu', 'Fotka z Google alebo Gravataru' ) : null,
				'upload'   => array( 'Vlastná fotka', 'Nahraj obrázok (do 5 MB)' ),
			) ), $p['av'] ) . '<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-avfile hidden></div>'
			. '<div class="f"><span>Farba mena</span><div class="swatches">' . $sw . '</div></div>',
		'save'  => $save,
	);

	// 2. O mne
	$chips = '';
	foreach ( myc_pref_tags() as $k => $l ) {
		$chips .= '<label class="chip"><input type="checkbox" name="tags[]" value="' . esc_attr( $k ) . '"' . checked( in_array( $k, (array) $p['tags'], true ), true, false ) . '>' . esc_html( $l ) . '</label>';
	}
	$steps['omne'] = array(
		'order' => 30,
		'kick'  => 'PROFIL',
		'title' => 'Povedz niečo o sebe',
		'lead'  => 'Ľudia s rovnakými záujmami ťa ľahšie nájdu. Všetko je nepovinné.',
		'html'  => '<div class="f"><span>Záujmy (najviac 6)</span><div class="chips" data-max="6">' . $chips . '</div></div>'
			. '<label class="f"><span>Mesto alebo kraj</span><input type="text" name="city" maxlength="40" value="' . esc_attr( $p['city'] ) . '" placeholder="napr. Liptov"></label>'
			. '<label class="f"><span>O mne</span><textarea name="bio" maxlength="190" placeholder="Pár slov o tebe…">' . esc_textarea( $p['bio'] ) . '</textarea><small>Najviac 190 znakov.</small></label>',
		'save'  => $save,
	);

	// 3. Vzhľad
	$fonts = array();
	foreach ( myc_pref_fonts() as $k => $f ) {
		$fonts[ $k ] = array( $f[0], '' );
	}
	$steps['vzhlad'] = array(
		'order' => 40,
		'kick'  => 'VZHĽAD',
		'title' => 'Vyber si štýl',
		'lead'  => 'Platí len pre teba – ostatní vidia chat po svojom.',
		'html'  => '<div class="myc-wz-look" data-look aria-hidden="true"><div class="ln"><span class="av">H</span><span><b>Hedlajner</b><small>Ako sa ti páči tento vzhľad?</small></span></div><div class="ln me"><span><b>Ty</b><small>Paráda 👍</small></span></div></div>'
			. '<div class="f"><span>Téma</span>' . myc_wiz_opts( 'theme', array(
				'dark'  => array( 'Tmavá', 'Predvolená' ),
				'black' => array( 'Čierna', 'Pre OLED displeje' ),
				'light' => array( 'Svetlá', 'Na denné svetlo' ),
				'auto'  => array( 'Podľa systému', 'Mení sa sama' ),
			), $p['theme'] ) . '</div>'
			. '<div class="f"><span>Veľkosť písma</span>' . myc_wiz_opts( 'size', array( 's' => array( 'Malé', '' ), 'm' => array( 'Stredné', '' ), 'l' => array( 'Veľké', '' ) ), $p['size'] ) . '</div>'
			. '<div class="f"><span>Písmo</span>' . myc_wiz_opts( 'font', $fonts, $p['font'] ) . '</div>',
		'save'  => $save,
	);

	// 4. Súkromie a upozornenia
	$steps['sukromie'] = array(
		'order' => 50,
		'kick'  => 'SÚKROMIE',
		'title' => 'Kto ťa môže kontaktovať',
		'lead'  => 'Rozhoduješ ty. Neskôr to zmeníš v nastaveniach chatu.',
		'html'  => '<div class="f"><span>Súkromné správy mi môžu písať</span>' . myc_wiz_opts( 'pm', array( 'all' => array( 'Všetci', 'Aj hostia bez účtu' ), 'users' => array( 'Prihlásení', 'Len ľudia s účtom' ), 'none' => array( 'Nikto', 'Neprijímam súkromné správy' ) ), $p['pm'] ) . '</div>'
			. '<div class="f"><span>Môj profil vidia</span>' . myc_wiz_opts( 'prof_vis', array( 'all' => array( 'Všetci', '' ), 'users' => array( 'Prihlásení', '' ), 'friends' => array( 'Priatelia', '' ) ), $p['prof_vis'] ) . '</div>'
			. '<div class="f"><span>Medzi priateľov si ma môžu pridať</span>' . myc_wiz_opts( 'friend_req', array( 'all' => array( 'Všetci', '' ), 'fof' => array( 'Priatelia priateľov', '' ), 'none' => array( 'Nikto', '' ) ), $p['friend_req'] ) . '</div>'
			. '<div class="f"><span>E-mailom ma upozorni</span>'
			. '<label class="chk"><input type="checkbox" name="mail_pm" value="1"' . checked( (int) $p['mail_pm'], 1, false ) . '><span>na novú súkromnú správu, keď nie som online (najviac raz za deň)</span></label>'
			. '<label class="chk"><input type="checkbox" name="mail_mention" value="1"' . checked( (int) $p['mail_mention'], 1, false ) . '><span>keď ma niekto spomenie @menom</span></label>'
			. '<label class="chk"><input type="checkbox" name="mail_friend" value="1"' . checked( (int) $p['mail_friend'], 1, false ) . '><span>keď si ma niekto pridá medzi priateľov</span></label></div>',
		'save'  => $save,
	);
	return $steps;
}, 10, 2 );

/** Posledný krok: chat ako hlavná ďalšia cesta. */
add_filter( 'my_users_wizard_links', function ( $links ) {
	foreach ( $links as &$l ) {
		$l[2] = false;
	}
	array_unshift( $links, array( 'Otvoriť chat', myc_app_url(), true ) );
	return $links;
} );

/** Náhľady a nahratie fotky v krokoch chatu. */
add_action( 'my_users_wizard_footer', function () {
	?>
<style>
.myc-wz-prev,.myc-wz-look .ln{display:flex;align-items:center;gap:12px}
.myc-wz-prev{margin:0 0 20px;padding:14px 16px;border:1px solid var(--line);border-radius:16px;background:#101013}
.myc-wz-prev .av,.myc-wz-look .av{flex:none;width:46px;height:46px;border-radius:50%;background:#e5243b center/cover;display:flex;align-items:center;justify-content:center;font-weight:800;color:#fff;font-size:18px}
.myc-wz-prev b,.myc-wz-look b{display:block}.myc-wz-prev small,.myc-wz-look small{color:var(--dim);font-size:.95em}
.myc-wz-look{margin:0 0 20px;padding:16px;border-radius:16px;border:1px solid var(--line);display:flex;flex-direction:column;gap:10px;transition:background .2s,color .2s}
.myc-wz-look .ln.me{justify-content:flex-end;text-align:right}
.myc-wz-look .ln span:last-child{padding:8px 12px;border-radius:14px;background:rgba(127,127,127,.14)}
.myc-wz-look[data-t=dark]{background:#17171b;color:#ececef}.myc-wz-look[data-t=black]{background:#000;color:#ececef}.myc-wz-look[data-t=light]{background:#f6f6f8;color:#16181d}.myc-wz-look[data-t=light] small{color:#5b5f69}
.myc-wz-look[data-s=s]{font-size:13px}.myc-wz-look[data-s=m]{font-size:15px}.myc-wz-look[data-s=l]{font-size:18px}
</style>
<script>
(function () {
	var W = window.MU_WIZ;
	var chat = document.querySelector('.step[data-key="chat"]');
	if (chat) {
		var av = chat.querySelector('[data-av]'), nm = chat.querySelector('[data-nm]'), file = chat.querySelector('[data-avfile]');
		var nick = chat.querySelector('[name=nick]'), err = chat.querySelector('.err');
		var acc = <?php echo wp_json_encode( (string) get_avatar_url( get_current_user_id(), array( 'size' => 96 ) ) ); ?>, up = <?php echo wp_json_encode( (string) myc_prefs( get_current_user_id() )['avurl'] ); ?>;
		var setAv = function (url) { av.style.backgroundImage = url ? 'url("' + url + '")' : ''; av.textContent = url ? '' : ((nick.value || nick.placeholder || '?').charAt(0).toUpperCase()); };
		nick.addEventListener('input', function () { nm.textContent = nick.value || nick.placeholder; if (!av.style.backgroundImage) setAv(''); });
		chat.querySelectorAll('[name=color]').forEach(function (r) { r.addEventListener('change', function () { nm.style.color = r.value || '#ececef'; }); });
		chat.querySelectorAll('[name=av]').forEach(function (r) {
			r.addEventListener('change', function () {
				if (r.value === 'upload') { if (up) setAv(up); file.click(); }
				else setAv(r.value === 'account' ? acc : '');
			});
		});
		file.addEventListener('change', function () {
			if (!file.files[0]) return;
			var fd = new FormData();
			fd.append('file', file.files[0]);
			err.textContent = 'Nahrávam fotku…';
			fetch(<?php echo wp_json_encode( rest_url( 'my-chat/v1/avatar' ) ); ?>, { method: 'POST', credentials: 'same-origin', headers: { 'X-WP-Nonce': W.nonce }, body: fd })
				.then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.message || 'Fotku sa nepodarilo nahrať.'); return d; }); })
				.then(function (d) { up = d.avurl || (d.prefs && d.prefs.avurl) || up; setAv(up || ''); err.textContent = ''; })
				.catch(function (x) { err.textContent = x.message; });
		});
	}
	var om = document.querySelector('.step[data-key="omne"] .chips');
	if (om) om.addEventListener('change', function (e) {
		var on = om.querySelectorAll('input:checked');
		if (on.length > +om.dataset.max) { e.target.checked = false; }
	});
	var look = document.querySelector('[data-look]');
	if (look) {
		var st = look.closest('.step');
		var fonts = <?php echo wp_json_encode( array_map( function ( $f ) { return $f[1]; }, myc_pref_fonts() ) ); ?>;
		var upd = function () {
			var v = function (n) { var r = st.querySelector('[name=' + n + ']:checked'); return r ? r.value : ''; };
			var t = v('theme');
			if (t === 'auto') t = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
			look.dataset.t = t || 'dark';
			look.dataset.s = v('size') || 'm';
			look.style.fontFamily = fonts[v('font')] || '';
		};
		st.addEventListener('change', upd);
		upd();
	}
})();
</script>
	<?php
} );
