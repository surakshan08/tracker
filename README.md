# 🚛 Tracker (v1.1.7)
**Developer**: Sukku

A complete standalone overlay telemetry tracker and live TruckersMP companion app for **Euro Truck Simulator 2 (ETS2)** and **American Truck Simulator (ATS)** — compatible with the latest **1.62+** game builds.

---

## 🚀 How to Run on Any Windows PC

No developer tools, Node.js, or Administrator permissions are required to run this application on other computers.

### Option 1: Standalone Portable (Recommended)
1. Copy `Tracker-Portable.exe` from the `dist/` folder to any computer (send via Discord, Google Drive, or USB drive).
2. Double-click **`Tracker-Portable.exe`**.
3. Tracker starts silently in the **Windows System Tray** and opens automatically once **ETS2** or **ATS** launches (click the tray icon anytime to show/hide manually).

### Option 2: Setup Installer
1. Send `Tracker-Setup-1.1.7.exe` to the other computer.
2. Run the installer (it does **not** ask for Admin rights and installs directly into user AppData).
3. It automatically creates a **Desktop Shortcut** and a **Start Menu** entry named `Tracker`.

### Option 3: Extracted Folder (.zip)
1. Send `Tracker-1.1.7-win.zip`.
2. Extract the `.zip` anywhere.
3. Double-click `Tracker.exe`.

---

## 🌟 Features Included

- **Developer Credit**: Developed by **Sukku** (`Made by Sukku` footer & Developer tab).
- **Game-Only Overlay Mode & Smart Auto-Launch (ETS2 & ATS 1.62+)**:
  - Real-time Windows process detection for **Euro Truck Simulator 2** (`eurotrucks2.exe`) and **American Truck Simulator** (`amtrucks.exe`).
  - **Starts Silently in System Tray**: Always stays hidden in the tray until a game launches (click the tray icon to open manually anytime).
  - **Opens Once Per Game Session**: Automatically displays the overlay once when ETS2 or ATS starts (without stealing fullscreen focus) and respects hiding/minimizing for the rest of that game session.
  - **Auto-Hide on Exit**: Automatically hides back to the system tray and stops the telemetry bridge when the game closes.
  - Dynamic game & version indicators in the titlebar, cockpit telemetry cluster, compact overlay HUD, and Discord Rich Presence.
  - Automatic truck brand/model recognition (Scania, Volvo, Peterbilt, Kenworth, Freightliner, Mack, International, electric trucks, etc.) and game-aware job dispatch presets with updated 1.62+ DLC cities.
- **Live Multi-Network Servers**: Real-time server statuses across **TruckersMP**, **TrucklineMP**, and **HaulMP** with player counts, capacity bars, network/game filters, and feature tags.
- **Driver Profile Live Sync**: Enter any TruckersMP Player ID or SteamID64 to instantly fetch avatar, roles/groups, join date, and ban history.
- **Dynamic VTC Info Tab**: Automatically loads the driver's registered VTC on TruckersMP, showing live member count, recruitment status, website, and upcoming VTC events.
- **In-Game Telemetry HUD (KM/H & MPH)**:
  - Live Speed, Speed Limit, Cruise Control, Gear, Engine State, and RPM.
  - Fuel level (liters + % + live range in km/mi), real-time Truck & Cargo damage meters, and live odometer progress for dispatched jobs.
  - Cargo, Destination, Navigation ETA, and automatic Job Delivery logging with Discord receipts and CSV export.
- **Click-through Lock, Compact HUD & Always-on-Top toggles**.
- **Seamless Auto-Updates for All Users**:
  - Automatically queries GitHub Releases (`surakshan08/tracker`) on launch and every 2 hours in the background.
  - Interactive notification modal displaying release notes, new version tag, live download progress bar, and 1-click "Restart & Install Now".
  - Manual check triggers from the titlebar icon, Settings tab, footer version tag, and system tray menu.

---

## 🔄 How to Publish Updates to Every User

Whenever you want to release an update to all your users:

1. **Bump the Version**:
   In `package.json`, update `"version": "1.1.8"` (or your next version number) and update `overlay.html` footer version.
2. **Recompile the Telemetry Bridge (if `bridge/Program.cs` changed)**:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\compile_bridge.ps1
   ```
3. **Build the Installer & Update Metadata**:
   ```powershell
   npm run build:installer
   ```
   This generates:
   - `dist/Tracker-Setup-<version>.exe`
   - `dist/latest.yml` (the auto-update definition manifest)
   - `dist/Tracker-Setup-<version>.exe.blockmap`
4. **Publish on GitHub**:
   - Run `npm run release` (uses GitHub CLI `gh` to build and publish automatically to `surakshan08/tracker`), **or**
   - Go to `https://github.com/surakshan08/tracker/releases/new`, create tag `v<version>`, and attach `Tracker-Setup-<version>.exe`, `Tracker-Portable.exe`, `Tracker-<version>-win.zip`, `latest.yml`, and `.blockmap`.
5. **Automatic Delivery**:
   Every user running Tracker will automatically receive the update prompt with release notes, progress bar, and 1-click installation.

---

## 🎮 Connecting Live In-Game ETS2 / ATS Telemetry (1.62+)

The tracker works standalone immediately in Demo/Dashboard mode. To feed **live in-game telemetry** from ETS2 or ATS into the tracker:

1. Ensure an SCS shared-memory telemetry plugin (`scs-telemetry.dll` or compatible plugin writing to `Local\SCSTelemetry` for ETS2/ATS 1.62+) is placed in your game's plugins folder:
   - **ETS2**: `<Steam Library>\steamapps\common\Euro Truck Simulator 2\bin\win_x64\plugins\`
   - **ATS**: `<Steam Library>\steamapps\common\American Truck Simulator\bin\win_x64\plugins\`
   *(If the `plugins` folder does not exist, create a new folder named `plugins`.)*
2. Start ETS2 or ATS. When prompted with the SDK warning *"SDK plugin detected"*, click **OK**.
3. **Tracker** automatically detects the running game, starts its native telemetry bridge (`127.0.0.1:3737`, with fallback to `127.0.0.1:25555`), and displays your live truck stats in real time.

---

## 🛠️ System Compatibility

- **OS**: Windows 10 / Windows 11 (64-bit).
- **Games**: Euro Truck Simulator 2 & American Truck Simulator (including **1.62+**).
- **Permissions**: Runs cleanly under standard user privileges (`asInvoker`).
- **Dependencies**: None. The built-in SCS bridge is pre-compiled for .NET Framework 4.0, which is pre-installed on Windows.
- **Single Instance**: Protected against multiple launches interfering with telemetry port 3737, with automatic parent-process cleanup for `scs_bridge.exe`.
