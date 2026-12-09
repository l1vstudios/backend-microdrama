# Morai Backend

Bun + Hono + Postgres backend untuk Morai. AI upstream default memakai Google AI Studio / Gemini API.

```bash
cd ../morai-backend
bun install
bun run migrate
bun run bridge
```

Backend membaca `.env` lokal folder ini, fallback `../morai/.env`, lalu `~/.hermes/.env`. Pakai salah satu key berikut:

```txt
GOOGLE_AI_STUDIO_API_KEY=...
GEMINI_API_KEY=...
GOOGLE_API_KEY=...
```

Endpoint default:

```txt
http://localhost:8788
```

## Drado Director Studio

Backend default sekarang **127.0.0.1:8788** agar tidak berbenturan dengan Caveman proxy pada 8787. Binding hanya loopback untuk workspace lokal. `HOST` dapat diatur bila diperlukan dalam deployment dengan akses yang sesuai.

UI **DRADO AI** mewajibkan login sebelum dashboard dibuka. Akun admin sementara default adalah **admin / admin**, diperiksa oleh backend. Override melalui `DRADO_ADMIN_USERNAME` dan `DRADO_ADMIN_PASSWORD`; `DRADO_SESSION_DAYS` mengatur masa sesi (default 7 hari). Satu akun ini mengakses workspace bersama. Autentikasi Drado tidak memerlukan Postgres dan tidak menggunakan endpoint akun legacy `/api/auth/*`.

- `POST /api/drado/auth/login` — JSON `{username, password}`, membuat cookie sesi HttpOnly dengan SameSite=Lax.
- `GET /api/drado/auth/me` — memeriksa sesi aktif, mengembalikan 401 bila belum login.
- `POST /api/drado/auth/logout` — mencabut sesi aktif dan menghapus cookie.

Seluruh endpoint Drado lainnya, termasuk status, skill, proyek, usage, dan file media, memerlukan cookie sesi. Token acak disimpan sebagai hash pada `storage/drado/auth.sqlite`; sesi tetap tersedia setelah restart sampai kedaluwarsa, logout, atau kredensial admin berubah. Restart backend manual untuk menerapkan perubahan.

Gunakan proxy `/api` pada origin frontend yang sama, seperti konfigurasi Vite yang tersedia. Request API frontend mengikutsertakan cookie dan file image/video menggunakan cookie yang sama. Untuk HTTPS melalui reverse proxy, atur `DRADO_COOKIE_SECURE=1`.

Endpoint `/api/drado` menjalankan skill Hermes `drado-agent` dengan provider `nous` dan model `openai/gpt-5.5`. Override dengan `DRADO_PROVIDER`, `DRADO_MODEL`, `HERMES_BIN`, `DRADO_TIMEOUT_MS` (default 600000). `DRADO_SKILL_PATH` menentukan berkas skill yang dibaca engine script dan dipakai untuk pemeriksaan kesiapan; nama skill tetap `drado-agent`.

Pilihan engine tersimpan per proyek sebagai `engines: {script: 'hermes'|'gemini'|'omniroute', image: 'hermes'|'gemini'|'omniroute'|'hanoman', video?: 'gemini'|'hanoman'|'minimax_h3'}`. Default proyek lama adalah script Hermes dan image Gemini. `POST /sessions` menerima `engines`, dan `PATCH /sessions/:id` dapat mengubah `title` dan/atau `engines`; perubahan engine ditolak selama script atau generasi media proyek berjalan. `GET /api/drado/engines` mengembalikan pilihan, model, serta kesiapan konfigurasi lokal tanpa memanggil provider. Kesiapan lokal Hermes image belum memverifikasi login atau kuota ChatGPT; autentikasi diperiksa ketika generate.

Script Gemini memakai [generateContent](https://ai.google.dev/api/generate-content) dengan API key Google yang tersedia. Model mengikuti `DRADO_GEMINI_SCRIPT_MODEL`, fallback model teks Google yang sudah dikonfigurasi. Isi skill `drado-agent`, referensi storyboard/T2V, serta skill Caveman aktif dimasukkan sebagai instruksi; tool/subprocess Hermes tidak dijalankan pada jalur script Gemini. Jawaban baru mencatat `message.engine` dan skill/instruksi yang dipakai.

Script Omniroute mengirim isi `drado-agent/SKILL.md` beserta referensi wajib `references/universal-cinematic-directing.md` sebagai instruksi sistem. Referensi storyboard/T2V, skill Caveman, dan skill lighting aktif juga disertakan sesuai mode proyek. Jalur ini memakai aturan teks Drado yang sama tanpa menjalankan CLI atau tool Hermes; hasil model tetap perlu diperiksa dengan QA Drado.

`POST /sessions` dan `PATCH /sessions/:id` menerima `superDirectorSkills: string[]`. Array kosong memakai pemilihan otomatis; satu sampai lima nama skill yang valid memuat lensa Super Director tersebut pada request script berikutnya. Pilihan tersimpan per proyek, dikirim ke runner OmniRoute/Hermes, dan tidak dapat diubah saat generasi berlangsung. `GET /skills` mengembalikan nama, judul, deskripsi, dan ketersediaan skill untuk pilihan frontend.

Kontrak output bersama pada `drado-output-rules.ts` mengarahkan catatan produksi, revisi, dan checklist continuity/QA menjadi tabel Markdown GFM dengan kolom `Shot / Aset | Aspek | Catatan produksi | Status`. Semua runner script menerima aturan ini dari `buildDradoPrompt`. Request khusus catatan tidak meminta ulang casting atau seluruh prompt, dan status yang belum diperiksa tidak boleh dianggap disetujui. Prompt image/video tetap dalam fenced code block terpisah. Aturan ini berlaku untuk request berikutnya setelah restart backend; riwayat tersimpan tidak ditulis ulang.

Image Hermes memakai plugin native `plugins/image_gen/openai-codex` melalui Python Hermes, dengan akun ChatGPT Hermes (`hermes auth add openai-codex`). Tidak mengubah konfigurasi global Hermes dan tidak memerlukan Gemini API key. Model default `gpt-image-2-medium`; override `DRADO_HERMES_IMAGE_MODEL` mendukung `gpt-image-2-low`, `gpt-image-2-medium`, atau `gpt-image-2-high`. Bridge membaca interpreter dari launcher Hermes; lokasi dapat diatur melalui `DRADO_HERMES_ROOT` dan `DRADO_HERMES_PYTHON` bila instalasi berbeda. Interpreter tersebut memerlukan dependensi plugin Hermes serta Pillow.

Bridge mengimpor `hermes_bootstrap` sebelum Pillow/plugin agar dependency generation Hermes yang aktif ikut dimuat; interpreter dasar launcher sendiri tidak memuat paket Hermes. Error dependensi diteruskan dengan nama modul, dan kegagalan provider dengan status HTTP bila tersedia. Log `[drado:hermes-image]` hanya berisi kode error, status, dan nama modul, tanpa token atau isi respons upstream. Tidak ada pengulangan generate otomatis saat gagal.

Image Hermes mengirim maksimal 16 referensi master lokal melalui plugin, menyimpan hasil PNG dalam library Drado, dan mencatat `job.engine`. Bridge meminta ukuran sesuai rasio; bila provider native mengembalikan rasio berbeda, hasil dipotong dari tengah ke rasio yang dipilih sebelum disimpan. Video Gemini Omni memakai keyframe atau storyboard dari engine image yang dipilih; MiniMax H3 memakai clean first frame dan crop wajah master karakter yang tampak pada shot. Master lokasi dan properti dipakai saat membuat frame awal. Biaya ChatGPT OAuth yang tidak dilaporkan plugin diberi status unavailable, bukan nol, dan dikecualikan dari panel `/media/usage` khusus Gemini. Tidak ada fallback otomatis antar-provider atau pengulangan request berbayar.

Caveman aktif secara default untuk percakapan Drado (`DRADO_CAVEMAN=1`; gunakan `0` untuk menonaktifkan). Hermes memuat skill `caveman` jika tersedia, dengan instruksi tambahan untuk mengurangi basa-basi dan pengulangan. Prompt produksi, dialog, continuity, dan format heading UI tetap harus lengkap. Provider/model tetap mengikuti `DRADO_PROVIDER` dan `DRADO_MODEL`; koneksi tidak dialihkan ke proxy Caveman.

Riwayat yang cukup besar dikemas secara lokal dengan `caveman-engine toon encode`, lalu didekode kembali untuk memastikan setiap role dan isi pesan identik sebelum digunakan. TOON hanya dipakai jika ukuran byte lebih kecil setelah memperhitungkan overhead format. Jika engine tidak tersedia, format tidak valid, atau hasil tidak lebih kecil, backend memakai JSON asli. Riwayat SQLite dan prompt image/video tidak diubah. Log `[drado:caveman] history bytes ...` melaporkan byte input, bukan token provider atau penghematan tagihan. Tidak ada janji persentase penghematan.

Lokasi default engine: `~/.caveman/bin/caveman-engine` (override `CAVEMAN_ENGINE_BIN`). Lokasi skill: `~/.hermes/skills/productivity/caveman/SKILL.md` (override `DRADO_CAVEMAN_SKILL_PATH`, untuk pengecekan instalasi; skill tetap dimuat dengan nama `caveman`). `GET /api/drado/status` menyediakan status konfigurasi dan ketersediaan engine/skill tanpa memanggil model. Restart backend manual setelah perubahan konfigurasi.

Percakapan disimpan di SQLite pada `storage/drado/sessions.sqlite` (override direktori: `DRADO_STORAGE_DIR`). Drado tidak memerlukan migrasi Postgres; endpoint lama tetap menggunakan Postgres. Proyek yang terputus saat backend restart ditandai gagal sehingga dapat dicoba ulang tanpa menggandakan pesan.

- `GET /api/drado/engines` — opsi script/image, model, dan kesiapan konfigurasi.
- `GET /api/drado/status` — kesiapan Hermes dan skill.
- `GET /api/drado/skills` — skill yang dimuat otomatis oleh bridge, beserta deskripsi, versi jika tersedia, dan status aktif/nonaktif/belum tersedia. Menggunakan sumber konfigurasi yang sama dengan argumen `--skills` Hermes. Respons juga berisi `capabilities` yang dicocokkan dengan bagian skill Drado terpasang, `references` untuk storyboard/T2V, dan `supportingSkills` untuk ketersediaan cinematic lighting, window light, serta rack focus. Ketersediaan skill pendukung tidak berarti skill itu dimuat pada setiap request. Jawaban baru menyimpan nama skill yang dimuat di field `message.skills`; riwayat lama tidak diisi dengan asumsi.
- `GET /api/drado/media/usage` — jumlah generasi image/video beserta 50 job terbaru dan estimasi biaya USD, tanpa isi prompt atau API key. Jumlah mencakup status berjalan, selesai, dan gagal. Ledger biaya tetap tersedia setelah proyek dihapus; hasil proyek yang dihapus tidak ditautkan.
- `GET|POST /api/drado/sessions` — daftar / buat proyek.
- `GET|PATCH|DELETE /api/drado/sessions/:id` — baca / ubah nama / hapus.
- `PATCH /api/drado/sessions/:id/messages/:messageId` — simpan edit prompt assistant `{expectedContent, content}`. Sumber harus sama dengan versi tersimpan; konflik versi atau proses chat/media aktif mengembalikan 409. Perubahan disimpan di SQLite dengan `editedAt` dan tidak memanggil model.
- `DELETE /api/drado/sessions/:id/messages/:messageId` — JSON `{expectedContent}`, hapus satu pesan user/assistant beserta record media terkait. Menolak pesan yang berubah atau proyek dengan script/media aktif. Pesan hilang dari konteks chat dan ekspor; ledger biaya tetap tersimpan dengan tautan hasil dinonaktifkan. Cache file fisik mengikuti kebijakan penyimpanan yang sama dengan hapus proyek.
- `POST /api/drado/sessions/:id/messages` — `{content}` atau `{retry:true}`, mengembalikan 202; polling GET session untuk hasil.
- `POST /api/drado/sessions/:id/cancel` — hentikan subprocess.

`bun test drado.test.ts` menguji history, persistensi, validasi, pembatalan, retry dan isolasi konteks. Test menggunakan runner palsu tanpa memanggil provider berbayar.

Untuk origin frontend tambahan, daftarkan melalui `DRADO_ALLOWED_ORIGINS=https://studio.example.com` (beberapa origin dipisahkan koma), serta `CORS_ORIGIN` bila nilainya tidak `*`. Localhost/127.0.0.1 sudah diizinkan. Cookie SameSite=Lax memerlukan frontend dan API pada site yang sama; gunakan proxy `/api` untuk deployment lintas domain.

Biaya generasi dicatat pada tabel `media_costs` di `generated.sqlite`, dengan satu baris per job agar polling Interactions API tidak menggandakan biaya. Tarif disalin ke job saat generasi dimulai dan tidak dihitung ulang menggunakan tarif terbaru. Usage API disimpan sebelum penulisan file, sehingga kegagalan menyimpan hasil tidak menghilangkan biaya yang sudah dapat dihitung. Nilai disimpan dalam satuan sepersejuta USD, lalu dijumlahkan untuk image, video, dan total. Hapus proyek tetap mempertahankan ledger biaya tanpa prompt atau file gambar/video.

Tarif default mengikuti [harga Standard Google](https://ai.google.dev/gemini-api/docs/pricing), diperiksa 16 Oktober 2026: `gemini-3-pro-image` input $2, text/thinking output $12, image output $120 per sejuta token; `gemini-omni-1.1-flash` dan `gemini-omni-flash-preview` input $1.50, text/thinking output $9, video output $17.50 per sejuta token. Input mencakup token referensi gambar; output memakai rincian modalitas respons. Estimasi belum termasuk pajak, kredit, dan diskon akun. Data lama tanpa usage, usage belum final/lengkap, cache/tool yang belum memiliki tarif, atau model dengan tarif belum dikonfigurasi diberi biaya `null`, bukan nol. Total menyertakan jumlah generasi yang belum terhitung.

Untuk memperbarui tarif atau memakai model/provider lain, isi ketiga tarif untuk setiap jenis di `.env` (USD per sejuta token). Override parsial tidak dipakai agar tidak mencampur tarif model berbeda:

```dotenv
DRADO_IMAGE_INPUT_USD_PER_MILLION=2
DRADO_IMAGE_TEXT_OUTPUT_USD_PER_MILLION=12
DRADO_IMAGE_MEDIA_OUTPUT_USD_PER_MILLION=120
DRADO_VIDEO_INPUT_USD_PER_MILLION=1.5
DRADO_VIDEO_TEXT_OUTPUT_USD_PER_MILLION=9
DRADO_VIDEO_MEDIA_OUTPUT_USD_PER_MILLION=17.5
```

Tarif default hanya digunakan untuk model yang dikenali melalui host Google resmi. Tidak ada request billing Google atau generasi tambahan untuk menghitung biaya. Riwayat sebelum fitur ini tidak diisi dengan perkiraan jumlah token atau harga per gambar yang dibuat-buat.


## Generate image & video dari UI

`/api/drado/sessions/:id/media` menyimpan job generasi asinkron per pesan dan target. `POST` mengembalikan 202; UI polling `GET` untuk hasil. File hasil tersedia di `/:mediaId/content`, dengan `?download=1` untuk unduh.

Generate image baru selalu memakai HD (`imageSize: "1K"`), termasuk request lama yang omit ukuran atau mengirim Auto/2K. Gemini meneruskannya ke `generationConfig.imageConfig.imageSize` sesuai [dokumentasi image generation](https://ai.google.dev/gemini-api/docs/image-generation). Hermes meminta sisi terpanjang 1024 piksel sesuai rasio: 1:1 = 1024×1024, 16:9 = 1024×576, 9:16 = 576×1024, 4:3 = 1024×768, dan 3:4 = 768×1024. Job mencatat ukuran aktual Hermes dan status upscale. Resolusi video `720p`/`1080p` terpisah dari ukuran image.

Prompt shot Nano Banana Pro dan Omni Flash baru menetapkan output 9:16 vertikal. Lembar storyboard lima panel juga memakai kanvas native 9:16 dengan grid 2–2–1; hanya lembar master karakter lima view tetap 16:9 sebagai dokumen identifikasi. Video dari storyboard tetap 9:16. Untuk gambar shot, ID `CHAR_*`, `LOC_*`, dan `PROP_*` di prompt otomatis mengikat gambar master yang sudah dihasilkan; bila master yang disebut belum ada, request ditolak. Prompt video membawa spesifikasi master dari gambar master yang sudah dihasilkan dan memakai gambar shot/storyboard sebagai referensi visual. Rasio video non-storyboard harus sama dengan keyframe. Kunci prompt mengurangi drift, tetapi master dan keyframe tetap perlu diperiksa secara visual sebelum dipakai untuk video.

Jawaban script baru menambahkan `MASTER_BINDING_MANIFEST_V2` ke setiap blok shot Nano Banana Pro dan Omni Flash yang menyebut ID master. Manifest memuat deskripsi kanonik per ID dari master terbaru yang tertulis, serta koreksi eksplisit pengguna setelah master tersebut; ID tanpa definisi master ditandai `MASTER_SOURCE_MISSING`. Omni mengambil ID dari keseluruhan shot bila blok videonya tidak menyebut ID. Face/outfit anchor baru juga mengikat master induknya, sementara prompt master lokasi/properti mendapat aturan desain tetap. Instruksi dan manifest tidak menyatakan gambar telah terpasang atau lolos QA visual; Flow manual tetap memerlukan lampiran master nyata yang sesuai.

Endpoint Omniroute `/v1/images/generations` hanya mengirim teks pada implementasi ini. Request gambar yang membutuhkan file master atau reference ditolak dengan pesan untuk memakai Gemini/Hermes, supaya Drado tidak mengklaim visual master terkunci ketika file tidak diteruskan. Generasi master awal tanpa gambar referensi masih dapat memakai Omniroute.

- Image: `gemini-3-pro-image` (Nano Banana Pro) melalui `generateContent`, override `DRADO_IMAGE_MODEL`.
- Video: `gemini-omni-1.1-flash` melalui `/interactions`, override `DRADO_VIDEO_MODEL`. Input berupa keyframe shot dan prompt video. Jalur Drado ini tidak memakai Veo.

Prompt video Omni Flash memakai `DRADO_VIDEO_PROMPT_MODE=ORGANIC` secara default. Mode ini menampilkan jawaban Omni Flash dari Omniroute dalam bentuk ORGANIC di UI, menyimpan teks direktur aslinya untuk konteks proyek, dan memakai instruksi ringkas yang sama pada pratinjau serta request video. Jawaban Omniroute lama yang masih berupa blok lock diringkas saat backend dimulai ulang. Teks yang disalin dari tab itu adalah prompt ringkas; tombol Generate memvalidasinya kembali dan mengirim teks yang sama ke Omni Flash bila referensi lengkap. Compiler mempertahankan ID master, wardrobe dari master karakter, storyboard, durasi, dialog dan pemilik suara, urutan aksi, posisi awal/akhir, kamera, dan transformasi yang tertulis; penanda waktu aksi ringan dapat digabung menjadi gerak berkesinambungan. Jika pemeriksaan konten gagal, pratinjau dan job memakai prompt LEGACY serta menampilkan alasannya. Set `DRADO_VIDEO_PROMPT_MODE=LEGACY` lalu mulai ulang backend untuk rollback atau A/B test. Pengaturan ini berlaku untuk blok prompt Omni Flash yang ditulis Omniroute, termasuk saat target video proyek Hanoman, serta request video Gemini Omni. Jalur render Hanoman dan MiniMax H3 tetap menggunakan engine masing-masing. Lihat `docs/organic-video-outgoing-prompts.txt` untuk teks request final kedua mode yang ditangkap oleh tes integrasi memakai provider tiruan.
- Autentikasi menggunakan Gemini/Google API key yang sudah dibaca backend. API key tidak dikirim ke browser.
- Media tersimpan di `storage/drado/generated/`, metadata di `storage/drado/generated.sqlite`. Proses terputus karena restart ditandai gagal dan tidak dicoba ulang otomatis untuk menghindari request berbayar ganda.
- Generate master yang disebut oleh `@CHAR_*`, `@LOC_*`, `@PROP_*` sebelum generate shot. Gambar master terkait disertakan sebagai referensi; Omni memakai image shot sebagai start frame.

Pilihan `lighting` proyek: `auto` (default API/proyek lama), `drama`, `outdoor`, `horror`, `fantasy`, `anime`. Diterima pada POST `/api/drado/sessions` dan PATCH `/api/drado/sessions/:id`; perubahan ditolak selama script/media berjalan. Aturan preset ditambahkan pada setiap request script, termasuk followup/retry, dengan blok image `NATURAL FACIAL LIGHTING` dan video `FACIAL LIGHT CONTINUITY`. Hermes memuat skill lighting yang tersedia melalui `--skills`; Gemini memasukkan isi skill pendukung yang sama sebagai instruksi. `GET /api/drado/skills?lighting=drama` melaporkan preloads untuk pilihan proyek. Tes integrasi fitur: `bun run test:lighting` (runner Hermes dan endpoint Gemini berupa fixture lokal, tanpa panggilan generasi berbayar).

Preset `fantasy` dan `anime` mengatur gaya karakter/master serta image/video, bukan pencahayaan saja. `visualStyleInstructions` memasukkan override gaya ke instruksi sistem Gemini dan `HERMES_EPHEMERAL_SYSTEM_PROMPT` per subprocess Hermes tanpa mengubah konfigurasi global. Kedua preset tidak memuat skill lighting fotorealistik; netral pada character sheet berarti pencahayaan presentasi, bukan desain live-action. Prompt membawa `VISUAL STYLE LOCK` dan `STYLE CONTINUITY LOCK`; master lama tetap utuh dan varian ilustrasi baru memerlukan referensi yang sesuai sebelum I2V.

Pilihan **Storyboard** pada casting UI menyimpan `workflow: storyboard` per sesi. Jumlah episode dipilih di UI (1–100), lalu Drado menyusun durasi dan jumlah shot otomatis menuju sekitar 75 detik per episode; Hermes menyusun arc, cliffhanger, opening bridge dan continuity antar-episode; backend memuat `drado-agent/references/storyboard-t2v-workflow.md` ke Hermes dan menyertakan aturan storyboard pada setiap pesan/retry. Gemini script menggunakan referensi yang sama. Master tetap DESIGNED sampai ada bukti approval. Jalankan `bun run test:storyboard` untuk verifikasi mode, persistence, retry, serta pemuatan referensi.

Image baru memakai **HD · 1K**: Gemini menerima `imageSize: 1K`; bridge Hermes meminta output sisi terpanjang 1024 piksel sesuai rasio. Request lama Auto/2K dinormalisasi ke 1K. Sesi Storyboard menyimpan `storyboardEpisodes` (1–100, default 1 untuk kompatibilitas); setiap prompt menyertakan jumlah episode dan aturan bridging/cliffhanger/continuity antar-episode.

Mode Storyboard memakai **4, 6, 8, atau 10 detik per clip**, dipilih Drado dari kepadatan aksi dan panjang dialog, dengan lima panel berurutan yang menutup durasi shot tanpa celah. Dialog diberi jendela sampai fonem terakhir, dan setiap beat memuat aksi atau reaksi yang bermakna. Dua panel aksi boleh hening, lalu tiga dialog bergantian dengan satu speaker per speech window. Shot pertama setiap episode membuka dengan **ESTABLISHING** agar geografi ruang terbaca, lalu boleh berpindah ke close-up/reverse yang direncanakan. Peta panel, speaker lock, prompt storyboard, frame awal, dan Omni harus selaras. Pemeriksaan prompt teks bukan validasi hasil visual.

Prompt storyboard kini menuliskan sumber continuity Panel 5 shot sebelumnya → Panel 1 shot berikutnya, keadaan fisik yang diwarisi, perubahan per panel, dan pemeriksaan gambar antarpasangan shot. Ketika prompt memiliki `CONTINUITY SOURCE` dan image storyboard sebelumnya tersedia pada sesi yang sama, generator Gemini/Hermes melampirkan image sebelumnya sebagai referensi visual tambahan; `CONTINUITY BREAK` mencegah pewarisan saat pindah adegan/waktu. Periksa image hasil sebelum menggunakannya sebagai acuan berikutnya: referensi visual dan prompt tetap tidak menjamin hasil model bebas drift.

Untuk storyboard yang disalin ke Flow, pilih gambar **9:16 vertikal**: lima kartu bernomor dalam grid 2–2–1 dengan waktu, still, speaker/dialog atau aksi hening, dan catatan kamera. Bagian atas memuat judul dan audio lock; bagian bawah memuat speaker timeline, gerakan utuh, serta audio/kontinuitas. Video dan frame awal Flow tetap **9:16 bersih** tanpa kartu atau tulisan. Generator gambar dapat salah menulis label; cocokkan semua teks dengan peta panel dan koreksi lembar sebelum dipakai sebagai referensi. Identitas, pakaian, geometri set, properti, dan sambungan state antarklip tetap harus diperiksa pada gambar nyata.

Prompt Omni memprioritaskan gambar tunggal di slot start frame sebagai keadaan 0,0 detik, termasuk urutan kiri/kanan karakter yang benar-benar terlihat. Kamera tracking mengikuti aksi dan push-in ke ekspresi tokoh asal sebelum cut/reverse ke tokoh lain; perpindahan tetap pada sisi axis 180° yang sama dan tidak mengubah mark fisik pemain. Durasi 4/6/8/10 detik tertulis di dalam blok prompt video agar tetap berlaku saat disalin manual. Prompt menuliskan SCREEN_LEFT_OWNER, SCREEN_RIGHT_OWNER, dan FORBIDDEN_SWAP dengan nama karakter nyata, serta mengabaikan instruksi kamera teks yang bertentangan dengan gambar awal. Generator video Gemini menerima gambar start frame sebagai input dan aturan ini sebagai preamble. Bridge Hanoman memasang gambar shot atau lembar storyboard yang dibuat dengan Hanoman sebagai referensi bernama di Google Flow. Master dan storyboard dari engine lain tidak tersedia di pustaka Flow secara otomatis, sehingga harus dibuat dengan Hanoman sebelum dipakai sebagai referensi Hanoman. Hasil render yang tetap membalik sisi harus ditolak dan dibuat ulang.

Pada shot dengan engine Hanoman, centang **Sudah membuat master karakter** bila master karakter `CHAR_*` yang disebut prompt sudah dibuat langsung di proyek Google Flow dengan nama ID yang sama. Backend melewati syarat job master lokal dan meminta Hanoman memasang master karakter itu sebagai referensi. Lokasi dan properti yang belum mempunyai gambar master mengikuti deskripsi prompt. Bridge Flow melaporkan error bila nama master karakter tidak ditemukan. Gambar storyboard shot tetap harus dibuat sebelum video shot tersebut.

Omni juga mengunci furnitur dan benda diam ke mark start frame: sudut dan kaki meja, kursi, pintu, lampu, serta prop di meja tidak boleh meluncur atau berubah ukuran saat aktor berjalan. Setiap gesture wajib mempertahankan rantai bahu–siku–pergelangan–tangan dan pemilik prop; tas tetap menggantung dari gagangnya. Bila target tunjuk tertutup atau gesture terlalu rumit untuk durasi shot, gunakan tatapan atau gerak dagu yang jelas. Video hasil yang melanggar kontinuitas fisik perlu ditolak dan dibuat ulang.

Setiap jawaban script yang memuat fenced **OMNI FLASH — VIDEO PROMPT** sekarang mendapat `OMNI_PHYSICAL_CONTINUITY_GATE_V1` secara otomatis sebelum disimpan, termasuk saat model script lupa menulis aturan fisik itu. Blok ini ikut tersalin ke Flow dan berlaku untuk proyek Storyboard maupun workflow lain. Prompt gambar storyboard juga diwajibkan mengunci mark furnitur serta kontak tangan di kelima still. Ini mengurangi risiko drift pada generasi berikutnya; hasil render tetap perlu diperiksa karena model video dapat melanggar prompt.

### MiniMax H3 (server pribadi)

Model video yang dipilih Drado adalah `FastVideo/FastH3-Omni-FP8`; ID ini dicatat pada job, ditampilkan di katalog engine, dan dikirim sebagai field `model` pada request `/v1/videos`.

Set `MINIMAX_H3_URL`, `MINIMAX_H3_USERNAME`, dan `MINIMAX_H3_PASSWORD` di environment backend. Sertifikat server publik tersedia di `public/h3-server.crt`; `MINIMAX_H3_CA_CERT` dapat diisi dengan path relatif terhadap folder backend atau path absolut. Jika server atau IP MiniMax berubah, ganti sertifikat sesuai server baru. Backend mengirim clean first frame sebagai Picture 1 dan crop wajah master setiap karakter dalam `CAST` sebagai Picture 2 dan seterusnya melalui `POST /v1/videos` dengan `input_references` berurutan. Jika `CAST` tidak tersedia, karakter di prompt menjadi fallback. Master lokasi, properti, dan storyboard tidak dikirim ke H3. Backend memantau `GET /v1/videos/{id}` sampai MP4 fisik siap di GPU. Job Drado langsung berstatus selesai; backend tidak mengunduh MP4 dan UI tidak menampilkan tombol unduh video MiniMax. Server GPU menyiapkan satu folder staging per ID video, mengekstrak frame akhir JPEG untuk kontinuitas shot berikutnya, lalu Vast Cloud Copy mengunggah MP4 ke subfolder ID video di Google Drive. Status unggah dan tautan folder Drive tampil di Drado. Kegagalan unggah dapat dicoba ulang tanpa mengulang generasi H3.

Untuk memindahkan backend ke komputer lain, salin juga folder tersembunyi `.secrets/` (Vast API key, SSH private key, dan host key) serta buat `.env` dengan password MiniMax. Path `MINIMAX_H3_VAST_API_KEY_FILE`, `MINIMAX_H3_SSH_KEY`, dan `MINIMAX_H3_SSH_KNOWN_HOSTS` dapat relatif terhadap folder backend. `.secrets/` dan `.env` diabaikan Git; keduanya tidak ikut ketika proyek dipindah dengan `git clone`. Jaga izin `.secrets/` pada `700` dan file di dalamnya pada `600`.

Durasi H3 ditentukan otomatis dari `DURATION` dan heading shot (2/4/6/8/10 detik); prompt lama tanpa durasi dihitung dari aksi dan panjang dialog. UI hanya menampilkan hasilnya. Prompt Drado memetakan beat awal, aksi/dialog, dan reaksi sampai akhir durasi. Prompt video dan frame awal mengunci medium shot atau medium close-up, artikulasi Indonesia yang alami, pencahayaan sinematik fotorealistik, serta jumlah karakter dan properti dari frame awal. Aturan prompt mengurangi glitch, tetapi hasil render tetap perlu diperiksa.

Vast memakai koneksi Google Drive bernama `ttt` pada instance `64008794`. Konfigurasi dapat diganti lewat `MINIMAX_H3_VAST_*`, `MINIMAX_H3_DRIVE_FOLDER_*`, dan `MINIMAX_H3_SSH_*` di `.env`. API key Vast dibaca dari `~/.config/vastai/vast_api_key` atau `VAST_API_KEY`; jangan letakkan kunci di URL. Cloud Copy menyinkronkan isi folder tujuan, sehingga setiap MP4 masuk ke subfolder tersendiri agar video lama tidak terhapus. Proses backend hanya mengambil satu JPEG frame akhir yang jauh lebih kecil dari MP4.

Gambar master dapat diunggah dari tabel atau dialog master tanpa menjalankan generator. `POST /api/drado/sessions/:id/media/masters/upload` menerima multipart `messageId`, `assetId`, dan `file` (PNG/JPEG/WebP, maksimal 20 MB). Upload disimpan sebagai media master proyek dan dipakai untuk membuat clean first frame; crop wajah master karakter yang tampak pada shot juga dikirim bersama frame itu ke MiniMax H3. Upload tidak dihitung sebagai biaya generasi.

Lembar storyboard per shot juga dapat diunggah melalui panel Storyboard. `POST /api/drado/sessions/:id/media/storyboards/upload` menerima multipart `messageId`, `targetId` (`shot:N`), `prompt` yang memuat `STORYBOARD_ID`, dan `file` (PNG/JPEG/WebP, maksimal 20 MB). Upload storyboard tersimpan sebagai gambar rencana lima panel untuk Gemini. MiniMax H3 menerima clean first frame sebagai `<Picture 1>` dan crop wajah master karakter sebagai `<Picture 2>` dan seterusnya; lembar storyboard tidak dikirim ke video. Video Hanoman tetap memerlukan gambar yang tersedia di Google Flow.

### MiniMax H3: frame awal, kontinuitas, dan unduhan

Pada tab **Frame awal H3**, generate atau upload satu gambar bersih 9:16. Backend mengikat master karakter/lokasi/properti saat membuat gambar, lalu mengirim frame awal dan crop wajah master karakter yang tertulis dalam `CAST` ke H3 sebagai `input_references` berurutan. FastH3 di server ini menolak `timeline_guides`, sehingga frame pertama keluaran tidak dijamin identik dengan gambar masukan. Storyboard dan master lokasi/properti tidak dikirim ke video. Setelah MP4 selesai, server GPU mengekstrak frame terakhir dan backend menyimpan hanya JPEG itu sebagai referensi shot berikutnya.

Durasi H3 tersedia 2, 4, 6, 8, dan 10 detik. H3 membutuhkan sedikitnya 4 detik, sehingga pilihan 2 detik dibuat sebagai video 4 detik lalu dipotong menjadi 2 detik di server GPU sebelum diunggah. Prompt H3 mengarahkan OTS, pre-acting, ekspresi, speaker lock, dan melarang subtitle serta backsound; konsistensi visual tetap perlu diperiksa pada hasil generasi.

Pada instance H3 ini, daftar hasil MP4 publik ada di `https://175.155.64.160:19461/videos/`. Nginx menyajikan salinan MP4 secara statis tanpa login, sedangkan API `/v1/videos` tetap memerlukan autentikasi. `scripts/publish_h3_videos.py` menyalin hanya file `video_gen_*` yang benar-benar berformat MP4 ke direktori publik; cron server menjalankannya tiap menit. Konfigurasi Nginx dan pemasangannya ada di `scripts/h3-public-videos.nginx.conf` dan `scripts/install-h3-public-videos.py`. URL ini membuka semua hasil H3 kepada siapa pun yang memilikinya. Sertifikat HTTPS instance bersifat privat sehingga browser baru mungkin meminta pengecualian kepercayaan. Penyajian statis tidak mengatasi lambatnya rute jaringan server–Mac; dalam pengukuran 7 Desember 2026, potongan 512 KB tetap memerlukan sekitar 68 detik.
