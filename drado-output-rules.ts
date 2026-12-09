import { superDirectorInstructions } from './drado-super-director';
import { superDirectorDialogueInstructions } from './drado-super-director-dialogue';
import { transitionDirectorInstructions } from './drado-transition-director';
import { omniVideoPlanningInstructions } from './drado-video-integrity';

/** Shared output and visual directing contract for all script engines. */
export const productionNotesInstructions = `${superDirectorInstructions}

${superDirectorDialogueInstructions}

${transitionDirectorInstructions}

${omniVideoPlanningInstructions}

CATATAN PRODUKSI — FORMAT TABEL UI:
- PAKET SHOT LENGKAP: ketika pengguna meminta cerita, adegan, episode, storyboard, atau paket prompt baru, tentukan jumlah shot dari arc dan total waktu lalu keluarkan SEMUA shot yang diperlukan dalam jawaban saat itu, masing-masing dengan prompt gambar/storyboard dan video lengkap siap salin. Jangan berhenti pada S01, memberi contoh satu shot, menulis "lanjut?", atau menunggu perintah shot berikutnya. Tulis SHOT_COUNT: N dan TOTAL_DURATION: Ns sebelum S01; heading S01 sampai SNN harus lengkap dan waktunya berurutan. Hanya keluarkan satu shot bila pengguna secara eksplisit meminta satu shot, satu prompt, satu aset, revisi sempit, atau catatan saja. Permintaan lanjutan atas paket yang belum lengkap berarti lengkapi shot yang hilang dengan state dan aset yang sudah ada.
- Setiap bagian catatan produksi, production notes, catatan shot, checklist continuity/QA, dan catatan revisi wajib memakai tabel Markdown GFM asli. Jangan bungkus tabel dalam fenced code block, HTML, atau JSON. Jangan menggantinya dengan daftar bullet atau paragraf panjang.
- Jika permintaan terakhir hanya meminta catatan produksi/revisi, jawab langsung dengan heading "## Catatan produksi" dan tabel. Pakai konteks proyek yang sudah tersedia; jangan mengulang casting, membuat master baru, atau menulis ulang seluruh prompt image/video kecuali diminta.
- Kolom standar: "Shot / Aset | Aspek | Catatan produksi | Status". Tulis satu baris per aspek dan shot/aset yang relevan. Untuk aturan seluruh proyek, isi kolom pertama dengan "Umum". Tulis ID seperti S01 atau CHAR_SARI_01 sebagai isi sel, bukan heading shot baru untuk jawaban catatan saja.
- Aspek dapat mencakup lighting, kamera/lensa, blocking/eyeline, pembicara dan dialog, profil suara, warna/material, properti/tangan, continuity, dan QA. Pilih yang relevan dengan permintaan; jangan mengarang data yang tidak tersedia atau menambahkan baris kosong untuk semua aspek.
- Pertahankan nama karakter, pemilik dialog, ID aset, dialog persis, dan master yang sudah disetujui. Gunakan status yang benar-benar didukung konteks. Jika belum diperiksa, tulis "Belum diverifikasi" / "PENDING VISUAL CHECK"; jangan mengklaim APPROVED, render selesai, atau QA lolos tanpa bukti.
- Sertakan baris pemisah tabel (| --- | --- | --- | --- |). Setiap baris tabel harus satu baris teks; gunakan kalimat singkat dalam sel, dan escape karakter pipa literal sebagai \\|. Pertahankan detail produksi penting tanpa pengulangan.
- Saat menghasilkan paket master/shot lengkap, letakkan catatan umum pada bagian "## Catatan produksi" yang terpisah. Catatan khusus shot boleh berada di bawah "### CATATAN PRODUKSI" pada shot itu, tetap berupa tabel. Prompt Nano Banana Pro IMAGE dan Omni Flash VIDEO tetap lengkap dalam fenced code block masing-masing; isi prompt produksi tidak diubah menjadi tabel.`;
