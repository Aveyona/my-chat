# My Chat

Komunitný chat pre WordPress – doplnok, ktorý poháňa [chat.hedlajner.sk](https://chat.hedlajner.sk). Bublina chatu na každej stránke webu aj samostatná aplikácia (PWA) na počítači a v telefóne.

## Čo vie

- **Miestnosti a skupiny** – verejné miestnosti (aj pre neprihlásených na čítanie), miestnosti len pre prihlásených, vlastné kanály používateľov so zakladateľom, moderátormi a pozvánkami, súkromné rozhovory.
- **Správy** – odpovede, vlákna, reakcie, smajlíky (aj vlastné `:kod:`), GIF-y a nálepky (KLIPY), ankety, udalosti s pozvánkou do kalendára, pripnuté správy, zmienky @meno, hľadanie, náhľady odkazov, hlasové správy, prílohy, úprava a mazanie, oddeľovače dní.
- **Šifrovanie** – správy sú na serveri uložené zašifrované; šifrované miestnosti a kanály s end-to-end šifrovaním v prehliadači (server ich neprečíta), zdieľanie kľúčov neskorším členom, záloha kľúča.
- **Hovory** – hlasové podmiestnosti, video a zdieľanie obrazovky cez LiveKit (vlastný server), vysielačka (PTT), potlačenie šumu (RNNoise), rozmazanie pozadia, kvalita pre každú podmiestnosť, hlasové hlásenia (ElevenLabs).
- **Moderovanie** – pomalý režim, automatická moderácia a spam filter, nahlasovanie, zákaz používateľa (ban), ochrana nováčikov, úrovne používateľov.
- **Aplikácia** – inštalovateľná PWA, upozornenia (Web Push / VAPID), režim Telefón / Desktop, oznam o novej verzii.

## Požiadavky

- WordPress 6.4+ a PHP 7.4+ (odporúčané 8.2+).
- Pre hovory: vlastný server [LiveKit](https://livekit.io) (a TURN, napr. coturn).
- Voliteľné doplnky (chat ich použije, ak sú zapnuté, inak funguje bez nich):
  - **My Users** – prihlásenie, registrácia, úrovne používateľov, Google/Facebook, prístupové kľúče,
  - **My Rooms** – kľúč ElevenLabs pre hlasové hlásenia,
  - **My Hermes** – AI asistent v chate,
  - **My Downloader** – videá zdieľané z NAS,
  - **My Snooker** – prepojenie s hrou (výzvy, hráči).

Doplnky My … sú v repozitári [Aveyona/hedlajner-my](https://github.com/Aveyona/hedlajner-my) a [Aveyona/my-snooker](https://github.com/Aveyona/my-snooker).

## Inštalácia

1. Skopíruj priečinok do `wp-content/plugins/my-chat` (alebo nahraj ZIP cez Doplnky → Pridať nový).
2. Aktivuj doplnok **My Chat**. Tabuľky v databáze a základné miestnosti sa vytvoria samy.
3. V administrácii **My Chat** nastav miestnosti, hostí, limity, LiveKit (adresa, kľúč, tajomstvo) a ďalšie služby. Kľúče a heslá sa ukladajú v nastaveniach WordPressu, nie v súboroch.
4. Voliteľne: samostatná doména pre chat (napr. `chat.example.sk`) smerujúca na ten istý WordPress.

Chat je zatiaľ písaný pre Hedlajner (slovenské texty, logo, niektoré adresy).

## Jadro a nadstavby

My Chat sa používa ako **jadro** (prenos textu, kamery a zvuku, hovory cez LiveKit, prepojenie so serverom na Hetzneri, REST API). Iné weby nad ním stavajú **vlastné UI** ako samostatný doplnok – napr. **My Meet** (stretnutia z rezervácií pre cestakvedomiu.sk). Rozhranie Hedlajner Chat je jedna z nadstavieb. Podrobnosti a zoznam plánovaných zmien jadra: [docs/ARCHITEKTURA.md](docs/ARCHITEKTURA.md).

## Vývoj

- Kód je bez build kroku: `my-chat.php`, `includes/*.php`, `assets/chat.js`, `assets/chat.css`, `assets/app.css`.
- Pri každej zmene zvýš verziu v hlavičke `Version` aj v `MYC_VERSION` (`my-chat.php`) a pridaj riadok do plánu vývoja v `includes/roadmap.php`.
- Štýl kódu: WordPress Coding Standards (taby, `array()`), texty po slovensky.

## Licencia

[MIT](LICENSE) © Aveyona, s. r. o. Knižnice tretích strán a ich licencie sú v [THIRD-PARTY.md](THIRD-PARTY.md).
