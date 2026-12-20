# YouTube Music

YouTube Music para escritorio (macOS y Linux): fork personal de [pear-desktop](https://github.com/pear-devs/pear-desktop) con tema Glassy, caché de páginas, fondo animado fluido y mejoras de rendimiento y seguridad. Está basado en [glassy-music-nankill](https://github.com/NanKillBro/glassy-music-nankill) y en el tema Glassy de NanKillBro, que se apoya en [shaders-glassy](https://github.com/NanKillBro/shaders-glassy) y [better-lyrics-glassy](https://github.com/NanKillBro/better-lyrics-glassy).

## Instalación

### macOS

Descarga el instalador desde [Releases](https://github.com/iPapiDiego/youtubemusicapp/releases):

- Apple Silicon: [`YouTube-Music-arm64.dmg`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-arm64.dmg)
- Intel: [`YouTube-Music-x64.dmg`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-x64.dmg)

La app no está firmada: la primera vez ábrela con clic derecho → **Abrir**; si macOS la bloquea, ve a **Ajustes → Privacidad y seguridad → Abrir igualmente**.

#### Actualizar en macOS

Un solo comando detecta tu Mac (Apple Silicon o Intel), compara la versión instalada en `/Applications/YouTube Music.app` con la última release y solo descarga si hay una más nueva (cierra la app si está abierta, copia la nueva, quita la cuarentena y no pide `sudo` salvo que `/Applications` no sea escribible). También sirve para instalarla la primera vez:

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/update-mac.sh | bash
```

El script deja el comando `youtube-music-update` en `~/.local/bin` (si esa carpeta no está en tu `PATH`, te avisa de cómo añadirla). Desde entonces basta con:

```bash
youtube-music-update
```

Si ya tienes la última versión, lo dice y no hace nada; añade `--force` para reinstalarla igualmente (`youtube-music-update --force`).

### Linux (x86_64)

Instalación automática con un solo comando (detecta `apt`, `dnf` o `zypper` y elige `.deb`, `.rpm` o AppImage):

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/install-linux.sh | bash
```

Para forzar la AppImage en `~/Applications`:

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/install-linux.sh | bash -s -- --appimage
```

#### Actualizar en Linux

La instalación deja el comando `youtube-music-update` en `~/.local/bin` (si esa carpeta no está en tu `PATH`, el instalador te avisa de cómo añadirla):

```bash
youtube-music-update
```

Detecta cómo instalaste la app (`.deb`, `.rpm` o AppImage), compara con la última release y solo descarga si hay una versión más nueva; si ya tienes la última, lo dice y no hace nada. Añade `--force` para reinstalar igualmente:

```bash
youtube-music-update --force
```

Sin el comando (por ejemplo, si instalaste antes de que existiera), el one-liner con `--update` hace lo mismo y además lo crea:

```bash
curl -fsSL https://raw.githubusercontent.com/iPapiDiego/youtubemusicapp/main/scripts/install-linux.sh | bash -s -- --update
```

Con `.deb` y `.rpm` se pide `sudo` solo para el gestor de paquetes; la AppImage se reemplaza sin privilegios.

Alternativa manual (archivos en [Releases](https://github.com/iPapiDiego/youtubemusicapp/releases/latest)):

- Debian/Ubuntu/Mint/Pop: descarga [`YouTube-Music-amd64.deb`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-amd64.deb) y ejecuta `sudo apt install ./YouTube-Music-amd64.deb`.
- Fedora/openSUSE: descarga [`YouTube-Music-x86_64.rpm`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-x86_64.rpm) y ejecuta `sudo dnf install ./YouTube-Music-x86_64.rpm` (o `sudo zypper install ./YouTube-Music-x86_64.rpm`).
- AppImage: descarga [`YouTube-Music-x86_64.AppImage`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-x86_64.AppImage), dale permiso de ejecución (`chmod +x`) y ábrela.
- Otros formatos: [`YouTube-Music-linux-x64.tar.gz`](https://github.com/iPapiDiego/youtubemusicapp/releases/latest/download/YouTube-Music-linux-x64.tar.gz).

**Windows:** aplazado por ahora.

### Resumen de cambios

- **Rendimiento:** fondo animado generado a partir de la carátula a 60 fps con música (30 fps en reposo), pausa de la animación al ocultar la ventana (sin cortar el audio), crossfade de pistas en el reloj de audio y carga bajo demanda de recursos.
- **Caché de páginas:** Inicio, Explorar y playlists se abren al instante; tamaño de caché configurable de 512 MB a 10 GB. El audio nunca se cachea.
- **Fondo animado:** presente en todas las vistas, sin pantallazos negros al cambiar de vista.
- **Seguridad:** navegación, IPC y permisos centralizados en `src/security/`; los servidores locales escuchan solo en `127.0.0.1`.
- **Modo sin videoclip:** la app reproduce solo el audio y muestra la carátula como fondo en lugar del videoclip.
- **CI y releases:** compilación y publicación automática para macOS (arm64 y x64) y Linux (deb, rpm, AppImage y tar.gz).

### Clonar y compilar

```bash
git clone --recurse-submodules https://github.com/iPapiDiego/youtubemusicapp.git
cd youtubemusicapp
npx pnpm@12.29.0 install
npx pnpm@12.29.0 build
```

> **Nota:** la extensión NonStop (`extensions/nt`) no se incluye en este repositorio porque no tiene una licencia que permita su redistribución. El plugin NonStop sigue funcionando sin ella: si la extensión no está presente, simplemente no se carga y el resto de la app no se ve afectado.

> **Aviso:** este proyecto no está afiliado, patrocinado ni respaldado por Google LLC ni YouTube. "YouTube Music" y las marcas relacionadas pertenecen a sus respectivos propietarios.

---

> **Parte heredada:** las secciones siguientes provienen del proyecto original de NanKill (`glassy-music-nankill`). Los enlaces de Releases y Actions de "How to use?" apuntan a este fork y los créditos originales se mantienen.

<div align="center">

# 🕶️ Glassy Music

[![GPLv3 License](https://img.shields.io/badge/License-GPLv3-blue.svg?style=for-the-badge)](https://github.com/NanKillBro/glassy-music-nankill/src/branch/master/LICENSE)
[![Github Release](https://img.shields.io/github/v/release/NanKillBro/glassy-music-nankill?include_prereleases&label=version&color=orange&style=for-the-badge)](https://github.com/NanKillBro/glassy-music-nankill/releases)

</div>

<div align="center">

**A personalized fork maintained by NanKill**

![Screenshot](web/new.webp "Screenshot")

<p align="center">
    More screenshots: <a href="web/demo/screenshot.md">here</a>
</p>

<hr>

### ✨ What makes this version different?

</div>

Here are the key improvements and features added in this build:

- 🎵 **Better Lyrics Integration:** Added custom themes, bug fixes.
- 🎨 **Better Lyrics Shader:** Enhanced visual effects with fixes.
- 🛡️ **Built-in Adblock:** Enjoy music without interruptions.
- ⏯️ **Non-Stop:** Bypassed the "Video paused. Continue watching?" prompt.
- 🌶️ **Personal Tweaks:** Added some "extra flavor" and customizations to suit my preferences.

---
### ⚠️ Hardware Recommendation

This version includes heavy visual customization. **It is not recommended for very old or low-end hardware.**
- **Windows/Linux:** For the best experience at 1080p60, use a device with at least a **4-core CPU** and decent graphics (Intel UHD/Iris Xe or dedicated GPU). Dual-core CPUs may max out system resources.
- **Mac:** Runs perfectly on Apple Silicon (>M1).
---

### How to use?

- **🚀 Stable Release (Recommended):** You can download the pre-compiled version directly from the **[Releases](https://github.com/iPapiDiego/youtubemusicapp/releases)** page. 
- **🛠️ Latest Experimental:** You can download the latest automated build artifacts from **[GitHub Actions](https://github.com/iPapiDiego/youtubemusicapp/actions)**, or build it from source yourself by following the [Build](#build) section.
- **🐧 Arch Linux (AUR):** You can install the experimental package from AUR using `yay` or `paru`: `yay -S glassy-music-nankill-git` (or `paru -S glassy-music-nankill-git`). Note: A stable package is currently unavailable.

---

> [!IMPORTANT]
> ⚠️ Disclaimer
>
> **No Affiliation**
>
> This project, and its contributors, are not affiliated with, authorized by, endorsed by, or in any way officially connected with Google LLC, YouTube, or any of their subsidiaries or affiliates. **This is an independent, non-profit, and unofficial extension developed by a team of volunteers with the goal of providing a desktop experience.**
>
> **Trademarks**
>
> The names "Google" and "YouTube Music", as well as related names, marks, emblems, and images, are registered trademarks of their respective owners. Any use of these trademarks is for identification and reference purposes only and does not imply any association with the trademark holder. We have no intention of infringing upon these trademarks or causing harm to the trademark holders.
>
> **Limitation of Liability**
>
> This application (extension) is provided "AS IS", and you use it at your own risk. In no event shall the developers or contributors be liable for any claim, damages, or other liability, including any legal consequences, arising from, out of, or in connection with the software or the use or other dealings in the software. The responsibility for any and all outcomes of using this software rests entirely with the user.

> [!NOTE]
> ### 🛑 Before you use or contribute:
> 
> **Built for me, not for everyone (but customizable!):** 
> This fork's default experience is heavily "opinionated" and built strictly to satisfy my personal
> visual preferences. My goal is for you to experience the exact visual aesthetic I intended out-of-the-box
> without needing to configure a single thing. 
> 
> However, I know everyone has different tastes, so **support for custom themes is now available!** You can
> customize the appearance in the settings if you prefer a different look. And as always, if you don't like
> the hardcoded layout or want to make deeper changes, you are highly encouraged to fork the repo and DIY,
> as this project is open-source!
> 
> If you want to tweak the UI, feel free to open a PR! Just make sure to
> include some screenshots or a quick video demo so I can see how it looks.
> I'll review it, and if it matches the vibe I'm going for, I'd love to merge
> it. If it doesn't quite fit, I'll share my thoughts so we can polish it
> together, but please don't be discouraged if it doesn't end up making it in.
> 
> **Heavy "Vibe Coding" & AI Assistance:** 
> This project relies heavily on "vibe coding". As a result, the underlying
> codebase might be unoptimized, and some features may have bugs or break
> randomly. I spent a lot of time tweaking the AI output to make it work, but
> the code architecture might not be perfect. Pull Requests to fix bugs,
> optimize the code, or enhance features are incredibly welcome! Please be
> kind and constructive with your feedback or criticism.

## Content

> [!TIP]
> **Are you a developer?** 
> If you are looking for information on how to set up the development environment, test, or create plugins for this project, please check out the **[Developer Guide (dev.md)](dev.md)**!

- [Build](#build)
- [License](#license)
- [Credits](#credits--acknowledgements)
- [FAQ](#faq)

## Build

### Automated Build (Windows Only)
I provide an automated build script ([`build.bat`](https://github.com/NanKillBro/glassy-music-nankill/blob/master/build.bat)) for Windows that handles everything from A to Z, including checking/installing prerequisites, cloning the repository, installing packages, and compiling the app.

1. Download the [`build.bat`](https://github.com/NanKillBro/glassy-music-nankill/blob/master/build.bat) file to any folder on your computer.
2. Double-click `build.bat` to run it. If it prompts for Administrator privileges (required to install missing NodeJS/Git/pnpm), please allow it.
3. Follow the on-screen prompts to select your build architecture.
4. Once completed, your compiled app will be located in the `glassy-music-nankill/pack` folder.

### Manual Build (Linux, macOS, or Windows)

#### 🛠️ Prerequisites
Before you begin, ensure you have the following installed on your system:
* **[Git](https://git-scm.com/downloads)**: Required to clone the repository.
* **[Node.js](https://nodejs.org/en/download/)**: Please install the **latest version**. Older versions will likely cause build errors.
* **[pnpm](https://pnpm.io/installation/)**: Follow this official guide to install `pnpm` globally on your machine.

#### 🚀 Build Steps

1. **Clone the repository and navigate into the project folder:**
```bash
git clone https://github.com/NanKillBro/glassy-music-nankill
cd glassy-music-nankill
```

2. **Install dependencies:**
Run the following command to cleanly install all required packages:
```bash
pnpm install --frozen-lockfile
```

3. **Build the app for your Operating System:**
   Run the command that matches your target OS:
   * `pnpm dist:win` - Windows
   * `pnpm dist:linux` - Linux (amd64)
   * `pnpm dist:linux:deb-arm64` - Linux (arm64 for Debian)
   * `pnpm dist:linux:rpm-arm64` - Linux (arm64 for Fedora)
   * `pnpm dist:mac` - macOS (amd64)
   * `pnpm dist:mac:arm64` - macOS (arm64)

Builds the app for macOS, Linux, and Windows, using [electron-builder](https://github.com/electron-userland/electron-builder).

### Building in devcontainer

1. Clone the repo;
2. Open the folder in VS Code;
3. Reopen in container when prompted;
4. Run `pnpm build` as above (choosing the desired target);
5. Collect the built files from the `dist` folder.

Since devcontainer uses a mount for the workspace, the built files will be available on the host system as well.

## License

- **GPL-3.0** © [nankill](https://github.com/NanKillBro/glassy-music-nankill)
- Based on [pear-desktop](https://github.com/pear-devs/pear-desktop) ([MIT © pear-devs](NOTICE))

## Credits / Acknowledgements

This project is made possible thanks to the amazing work of the open-source community. A huge thank you to the original creators and contributors of the following projects:

### Core Projects & Features
* **[Pear Desktop](https://github.com/pear-devs/pear-desktop)**: The incredible base application that this fork is built upon.
* **[Better Lyrics](https://github.com/better-lyrics/better-lyrics)**: For the fantastic enhanced lyrics integration.
* **[Better Lyrics Shader](https://github.com/better-lyrics/shaders)**: For the beautiful visual effects and background shaders.
* **[NonStop+](https://chromewebstore.google.com/detail/youtube-nonstop-ch%E1%BA%B7n-t%E1%BB%B1-%C4%91/fboblaiflnpfojmmnenhacobmckefmlh)**: The underlying logic used to bypass the "Video paused" prompts.

### Theme Inspirations
Special thanks to the following creators whose work deeply inspired the **"Merge Theme"**:
* **[chengggit](https://github.com/chengggit)**: Inspiration from the *Dynamic Background* ([YouTube-Music-Dynamic-Theme](https://github.com/chengggit/YouTube-Music-Dynamic-Theme)).
* **zobiron**: Inspiration from the *Big Blurry Slow Lyrics for TV* concept.
* **SKMJi**: Inspiration from the *Luxurious Glass* design.
* **[tposejank](https://github.com/tposejank)**: Inspiration for the lyrics style from the *[Apple Music theme for Better Lyrics](https://github.com/tposejank/blyrics-am-theme)*.
* **[WolfTheE](https://github.com/WolfTheE)**: Inspiration from the *[Better-YTM](https://github.com/WolfTheE/better-ytm)* theme.

## Star History

<a href="https://www.star-history.com/?repos=NanKillBro%2Fglassy-music-nankill&type=date&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=NanKillBro/glassy-music-nankill&type=date&theme=dark&legend=top-left&sealed_token=5HGmyr2uA5eOfZ9zdc0QjlV5smfWvNfr6P6Dh5P09W-mpO0-deewORk-1PZfFP-0FSHNAp69Irs_COw3XdqpgAezkkRcBSRJ519qaAERmtkw6wrhK-DHyneQggLKF5ANe89AI2LoSiBKfIfJCqlHIoAKGR1e0zXgxsxE26btXiqAVPBShrqK2UU7njkn" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=NanKillBro/glassy-music-nankill&type=date&legend=top-left&sealed_token=5HGmyr2uA5eOfZ9zdc0QjlV5smfWvNfr6P6Dh5P09W-mpO0-deewORk-1PZfFP-0FSHNAp69Irs_COw3XdqpgAezkkRcBSRJ519qaAERmtkw6wrhK-DHyneQggLKF5ANe89AI2LoSiBKfIfJCqlHIoAKGR1e0zXgxsxE26btXiqAVPBShrqK2UU7njkn" />
   <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=NanKillBro/glassy-music-nankill&type=date&legend=top-left&sealed_token=5HGmyr2uA5eOfZ9zdc0QjlV5smfWvNfr6P6Dh5P09W-mpO0-deewORk-1PZfFP-0FSHNAp69Irs_COw3XdqpgAezkkRcBSRJ519qaAERmtkw6wrhK-DHyneQggLKF5ANe89AI2LoSiBKfIfJCqlHIoAKGR1e0zXgxsxE26btXiqAVPBShrqK2UU7njkn" />
 </picture>
</a>

## FAQ

### Why isn't the app menu showing up?

If the `Hide Menu` option is on, you can show the menu by pressing the <kbd>Alt</kbd> key (or <kbd>\`</kbd> [backtick] if you're using the in-app-menu plugin).

### Why is the minimum window size locked at 1280x720?
This app isn't designed for small screen or mobile window sizes, so it's locked at 1280x720 by default. If you'd like to turn this off, go to **Options** → **Advanced options** → **Disable Minimum Window Size**.

### Why is performance poor?
Ngl, I feel it too! But there isn't an easy way to optimize it further right now. It shouldn't be a problem if you have a decent PC, but if your system is on the lower end, you might experience some lag.

### What is the update schedule?
I update the app in my free time or whenever necessary. Generally, expect about one update per month (sometimes two!).

### Can I customize it?
Yes, absolutely! You can already change fonts or add custom CSS directly in the Better Lyrics settings.

### Why is the artwork low quality, or why does no media appear to be playing in MPRIS?
You just need to enable the "Shortcuts (& MPRIS)" plugin. That should do the trick!
