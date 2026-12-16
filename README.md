# Stage Stacker

**Stage Stacker** est un système de contrôle de show multimédia (Cues audio et vidéo) conçu pour le spectacle vivant et la régie technique. Il permet d'organiser des médias dans une timeline dynamique, de gérer les enchaînements automatiques et de diffuser en plein écran via le moteur **MPV**.

---

## Fonctionnalités Clés

### Gestion de Stack & Médias
- **Format .stack** : Archive complète (ZIP) contenant le fichier `show.json` et les médias associés.
- **Auto-Pruning** : Lors de l'enregistrement, le système n'inclut que les médias réellement utilisés dans les Cues pour optimiser la taille des fichiers.
- **Sélecteur de fichiers** : Upload direct de fichiers via l'interface vers le dossier média de la stack.
- **Flux réseau et vidéos en ligne** : `StreamPlugin` lit les URL prises en charge par MPV, y compris les vidéos YouTube via yt-dlp.

### Moteur de Playback (Engine)
- **Chaînage intelligent** :
  - `Manually` : Attend une action de l'utilisateur.
  - `With Previous` : Se déclenche en même temps que la cue précédente (avec délai).
  - `After Previous` : Attend la fin réelle du média précédent pour se lancer.
- **Metadata Auto-Sync** : Extraction automatique de la durée, du codec et des résolutions via FFmpeg (ffprobe).

### Diffusion & Blackout
- **Mode Plein Écran** : Activation globale du mode "ON AIR" avec gestion du numéro d'écran (1 à 4).
- **Blackout Persistant** : Un fond noir MPV couvre l'écran de sortie pour éviter de voir le bureau de l'ordinateur entre deux vidéos.
- **Propagateur de signal** : L'Engine transmet l'état plein écran dynamiquement à chaque plugin.

### Interface Utilisateur (UI)
- **Timeline Waterfall** : Visualisation en cascade de la séquence temporelle basée sur les durées réelles.
- **Édition Dynamique** : Panneaux de configuration en onglets générés dynamiquement par les plugins.
- **Grid-Layout** : Interface fluide et moderne utilisant CSS Grid.

---

## Prérequis

Stage Stacker nécessite les outils système suivants, accessibles depuis le `PATH` :

- **Node.js 16 ou plus récent** et npm, pour exécuter le serveur et installer ses dépendances.
- **MPV**, utilisé pour lire les médias.
- **FFmpeg et FFprobe**, utilisés pour lire les métadonnées des médias.
- **yt-dlp**, utilisé par MPV pour lire les vidéos en ligne, notamment YouTube.
- **Git**, uniquement nécessaire pour cloner le dépôt avec les commandes ci-dessous.

### Windows

Dans PowerShell, installez les outils avec WinGet :

```powershell
winget install --id Git.Git --exact --accept-source-agreements --accept-package-agreements
winget install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
winget install --id shinchiro.mpv --exact --accept-source-agreements --accept-package-agreements
winget install --id Gyan.FFmpeg --exact --accept-source-agreements --accept-package-agreements
winget install --id yt-dlp.yt-dlp --exact --accept-source-agreements --accept-package-agreements
```

Fermez puis rouvrez le terminal afin de recharger le `PATH`.

### Linux (Debian / Ubuntu)

Dans un terminal, installez les outils avec APT :

```bash
sudo apt update
sudo apt install -y git nodejs npm mpv ffmpeg yt-dlp
```

Vérifiez que `node --version` indique Node.js 16 ou plus récent. Si la version fournie par votre distribution est plus ancienne, installez une version Node.js plus récente depuis une source APT adaptée à votre distribution avant de continuer.

---

## Installation & Lancement

```bash
# Cloner le projet
git clone https://github.com/MinerBigWhale/StageStacker.git
cd StageStacker

# Installer les dépendances JavaScript à partir du lockfile
npm ci

# Démarrer le serveur
npm start
```

Avant le démarrage, vérifiez que les exécutables sont accessibles : `node --version`, `npm --version`, `mpv --version`, `ffmpeg -version`, `ffprobe -version` et `yt-dlp --version`.

Accédez à l'interface sur : `http://localhost:3000`
Vous pouvez y acceder (Verifiez votre firewall) a distance via l'ip de votre server.

Les medias se jouent sur le server, pas sur le client.

## Tests

Lancer les tests avec `npm test`. Les processus MPV et les appels ffprobe sont simulés; les routes API et le rendu UI sont testés localement. Aucun média ni service externe n'est nécessaire.

---

# Structure du Projet

```text
├── plugins/           # Logique des Plugins (Audio, Video, Base)
├── public/            # Interface Web (HTML, CSS, JS)
├── stacks/            # Stockage des fichiers .stack
├── .temp/             # Dossier d'extraction temporaire
├── BasePlugin.js      # Classe parente des cues
├── PlaybackEngine.js  # Chef d'orchestre du show
├── StackManager.js    # Gestionnaire de fichiers et d'archives
└── index.js           # API Express et serveur WebSocket
```



