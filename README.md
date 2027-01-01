# Jyalan-Jyalan — Flighty-Inspired Multi-Modal Trip & Location History PWA

**Jyalan-Jyalan** is a dark-cockpit Progressive Web App (PWA) inspired by Flighty that transforms **Google Location History / Google Maps Timeline exports** (and custom GPS routes) into smooth, animated multi-modal journeys across planes, trains, subways, buses, cars, motorcycles, ferries, bicycles, and walking segments.

> **Ringkasan (Bahasa Indonesia):** Jyalan-Jyalan adalah aplikasi web progresif (PWA) bertema kokpit gelap ala Flighty untuk memvisualisasikan dan mengedit riwayat perjalanan dari Google Location History / Google Maps Timeline secara interaktif—lengkap dengan deteksi otomatis jenis kendaraan, animasi rute geodesik pesawat & rute darat, dukungan peta vektor 100% offline, serta editor leg dan waypoint yang tersimpan otomatis di browser.

---

**Coba langsung: https://jyalan-jyalan.netlify.app**

## Hasil

<p align="center">
  <a href="docs/images/video.mp4"><img src="docs/images/video.gif" width="260" alt="Video rekap perjalanan"></a>
  <img src="docs/images/poster-klasik.jpg" width="260" alt="Poster gaya Klasik">
  <img src="docs/images/poster-tiket.jpg" width="260" alt="Poster gaya Tiket">
</p>

Dibuat dari data contoh di aplikasi. [Versi MP4 dengan musik](docs/images/video.mp4).

## Tiga gaya

| Klasik (gratis) | Tiket (Pro) | Satelit (Pro) |
| :---: | :---: | :---: |
| ![Gaya Klasik](docs/images/style-klasik.jpg) | ![Gaya Tiket](docs/images/style-tiket.jpg) | ![Gaya Satelit](docs/images/style-satelit.jpg) |
| Penanda titik, satu warna | Penanda kendaraan, warna per perjalanan | Penanda foto, garis menyala |

## Tampilan

![Halaman depan](docs/images/landing.jpg)

| Pilih perjalanan | Buat video atau poster |
| --- | --- |
| ![Pilih perjalanan](docs/images/picker.jpg) | ![Buat video atau poster](docs/images/dialog.jpg) |

---

## Pengalaman membuat

Jyalan-Jyalan berawal pada 7 Desember 2026 sebagai pemutar riwayat perjalanan bergaya Flighty. Di akhir bulan arahnya berubah. Studio yang penuh pengaturan ternyata lambat untuk perjalanan panjang, dan banyak pengaturannya tidak ikut ke video. Jadi sekarang setelah mengunggah file, pengguna langsung melihat preview videonya.

**File Google yang besar.** Proses membaca JSON terasa lama, padahal aplikasi sejenis bisa cepat dengan file yang sama. Parsing lalu dipindahkan ke Web Worker, dan titik rutenya diindeks per hari.

**Tempo video.** Ini yang paling sering diulang. Awalnya durasi mengikuti jarak, jadi penerbangan menghabiskan hampir seluruh video dan kota tujuan lewat begitu saja. Setelah dibalik, ada bagian kota yang malah terlalu lambat. Sekarang tiap penerbangan dibatasi, kota tujuan mendapat porsi terbesar, dan pengguna cukup memilih Santai, Sedang, atau Cepat.

**Gerakan kamera.** Kamera yang mengikuti penanda di setiap frame bikin gambar bergetar saat rutenya bolak-balik. Solusinya, kamera bergerak sendiri dengan halus dan sedikit menjauh supaya penanda tetap terlihat.

**Kejutan di HP.** Saat dibuka dari browser bawaan Threads, hasil unduhan tidak muncul. Sekarang video tetap tampil setelah selesai, dan ada ajakan membuka situs di Chrome atau Safari. Orang yang membayar dari HP yang sama juga tidak bisa memindai layarnya sendiri, jadi kode QRIS dibuat bisa diunduh.

Project ini dikerjakan bersama AI coding agent. Saya mencoba hasilnya, menunjukkan bagian yang terasa kurang pas, lalu mengulanginya sampai enak ditonton.

---

## Key Features

- **100% Offline-Ready Vector Map + OpenStreetMap:** Built-in offline world coastlines & major cities canvas renderer (`#070B14` cockpit theme) with an online OpenStreetMap basemap (served by OpenFreeMap) that degrades gracefully when offline.
- **Multi-Format Google Location History Parser:**
  - Google Takeout **Semantic Location History** (`timelineObjects[]` with `activitySegment` & `placeVisit`)
  - Google Maps **On-Device Timeline JSON** (`semanticSegments[]` with `activity` & `timelinePath`)
  - Google Takeout **`Records.json`** (`locations[]` raw GPS points segmented automatically by time gaps and speed/activity changes)
  - Re-importable **Jyalan-Jyalan JSON**, plus basic **GeoJSON** & **GPX** support
- **Automatic Vehicle Classification & Manual Override:** Classifies `plane`, `train`, `subway`, `bus`, `car`, `motorcycle`, `ferry`, `bicycle`, and `walk` from Google activity tags and kinematic speed/distance heuristics—while letting you override any leg in one click.
- **Flighty-Style Playback & Telemetry HUD:** Smooth `requestAnimationFrame` animation with curved flight arcs, rotated vector vehicle icons, progressive trails, playback speeds (`0.5x` to `60x`), trip-wide color-coded scrubber, and live speed/distance/ETA telemetry.
- **Interactive Route & Leg Editor:** Edit titles, origin/destination names, timestamps, notes, vehicle type; drag waypoints directly on the map or click to add/delete waypoints; split or merge legs; undo edits; and persist all changes locally (`localStorage`).
- **Passport Stats & JSON Export:** View distance and duration breakdowns per vehicle mode, longest leg, fastest segment, and export edited trips as portable JSON.

---

## Payments

Pro is bought per imported file. The browser sends only a SHA-256 fingerprint of the file, and Netlify Functions keep who has paid in Netlify Blobs. Payments go through the Midtrans Core API (QRIS): set `MIDTRANS_SERVER_KEY`, and `MIDTRANS_IS_PRODUCTION=true` only together with the production key. Point the Payment Notification URL in the Midtrans dashboard to `/api/midtrans/notification`. To take payments through iPaymu instead, set `IPAYMU_VA` and `IPAYMU_API_KEY` (and `IPAYMU_IS_PRODUCTION=true` only with the production pair); people then pay on a page hosted by iPaymu, which takes every new order, and earlier unlocks stay valid. iPaymu is told to notify `/api/ipaymu/notification` on the production site, so these payments cannot be completed on localhost. Remove the variables to return to Midtrans, at least two days after the last iPaymu order, because open iPaymu orders can no longer be checked. iPaymu documents an IP address check in production, and Netlify Functions have no fixed address. Without any key payments run in demo mode. Run `npm install` once before deploying (the functions need `@netlify/blobs`), `npm test` for the tests, and `npx netlify dev` to try the payment endpoints locally.

## Running Locally

Because ES modules and Service Workers require HTTP(S) (or `localhost`), serve the project directory with any static file server—zero build step or npm install required:

```bash
# Python 3
python -m http.server 8080
```

Then open:

```text
http://localhost:8080/
```

*(Alternative: `npx serve .` or VS Code Live Server.)*

---

## Installing as a PWA

1. Open `http://localhost:8080/` (or an HTTPS deployment) in **Chrome**, **Edge**, or **Brave** (or Safari on iOS/macOS).
2. Click the **"Install PWA"** button in the Jyalan-Jyalan header bar (when prompted by `beforeinstallprompt`), or use the browser's **"Install app" / "Add to Home Screen"** menu option.
3. Once installed, Jyalan-Jyalan launches in standalone cockpit mode and works fully offline using its Service Worker (`./sw.js`) and built-in vector coastlines.

---

## Exporting Google Location History / Google Maps Timeline JSON

1. **Google Maps on-device Timeline (recommended):**
   - **Android:** phone **Settings** → **Location** → **Location services** → **Timeline** → **Export Timeline data**. Saves `Timeline.json` (`semanticSegments[]`).
   - **iPhone / iPad:** Google Maps app → profile picture → **Settings** → **Personal content** (or **Location & Privacy**) → **Export Timeline data** → **Save to Files**. Saves `location-history.json`.
   - Steps follow [Google Maps Help](https://support.google.com/maps/answer/6258979). Timeline is not available on Google Maps for desktop.
2. **Older Google Takeout archives:**
   - Import the monthly files under `Semantic Location History/YYYY/YYYY_MONTH.json`, or `Records.json`.
3. In Jyalan-Jyalan, click **Import Google Export** (or drag and drop the `.json` file into the modal) to parse and animate your trips—or click **Load Sample Takeout JSON** to try an instant built-in demo.

---

## Editing Vehicles & Waypoints

- **Change Vehicle Type:** Select any leg in the Timeline drawer and click one of the 9 quick-edit vehicle pills (`Plane`, `Train`, `Subway`, `Bus`, `Car`, `Motorcycle`, `Ferry`, `Bicycle`, `Walk`). The route styling (curved arc vs ground path) and animated marker update immediately.
- **Edit Waypoints on Map:** Open a leg in the **Leg Editor** and toggle **Edit Route on Map**.
  - **Drag** any waypoint handle directly on the map canvas to reshape the route.
  - Enable **Add Point Mode** and click anywhere on the map to append a waypoint.
  - Remove individual waypoints from the waypoint list, or use **Split Leg**, **Merge Next**, **Add Leg**, **Delete Leg**, and **Undo**.
- All edits are automatically saved to browser storage (`localStorage`) and can be backed up via **Export JSON**.
