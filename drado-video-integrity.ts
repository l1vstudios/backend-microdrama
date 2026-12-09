/** Shared script-engine direction and render-time guardrails for every Omni video. */
export const omniVideoPlanningInstructions = `KEBERSIHAN VIDEO DAN KONTINUITAS OMNI FLASH (berlaku untuk Hermes, Gemini, Omniroute, dan semua workflow):
- Dalam setiap prompt Omni, minta satu frame adegan penuh sesuai rasio output. Storyboard lima panel hanyalah referensi urutan dan blocking; jangan tampilkan lembar, panel, grid, nomor kartu, label, border, split screen, teks, subtitle, caption, logo, watermark, credit, atau UI di video. Frame pertama harus adegan cerita, bukan gambar storyboard.
- Audio hanya dialog sesuai LINE_ID dan ambience lokasi yang alami. Jangan menambah backsound, score, musik, jingle, musical sting, efek transisi, bunyi benda yang didesain, atau trek SFX apa pun. Jangan membacakan teks storyboard.
- Untuk setiap shot tulis START_STATE / INHERITED_PHYSICAL_STATE dan END_STATE yang konkret: ID tiap karakter, posisi terhadap denah dan furnitur, berdiri/duduk, kaki dan kontak dudukan, arah hadap/eyeline, tangan dan pemilik prop. Awal shot berikutnya mewarisi END_STATE ini, termasuk shot pertama episode berikutnya. Perubahan posisi harus terjadi lewat langkah atau aksi yang terlihat; perubahan kamera hanya mengubah proyeksi layar. Bila cerita memang melompat waktu atau lokasi, nyatakan transisi itu dan tetapkan mark awal baru secara eksplisit.
- Pada mode storyboard, tulis CONTINUITY SOURCE: previous storyboard Sxx Panel 5 dan INHERITED_PHYSICAL_STATE pada Panel 1 untuk shot yang menyambung, termasuk batas episode. Cocokkan Panel 5 dan Panel 1 secara visual jika referensinya tersedia; status tetap PENDING VISUAL CHECK sebelum render diperiksa.`;

export const omniVideoIntegrityGate = `OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1:
CLEAN_VIDEO_FRAME: Render one full-frame scene at the requested aspect ratio. The first frame is the story world, never the storyboard sheet. Treat storyboard panels only as successive visual references; never display the board, cards, panel grid, panel numbers, labels, borders, split screen, duplicated characters, or production UI. No subtitles, captions, text overlays, speech bubbles, titles, credits, logos, or watermarks. Physical writing inside the story may appear only when explicitly required by the shot.
AUDIO_ONLY_SCENE: Use only the specified LINE_ID character dialogue and quiet natural location ambience. No background music, score, soundtrack, musical stings, jingles, jump-scare stingers, impact hits, whooshes, transition sounds, designed SFX, object sound effects, offscreen surprise sounds, added sound track, or narration of storyboard labels. Do not add a sound to emphasize a reveal, cut, contact, gesture, emotion or camera move.
SINGLE_CAST_INSTANCE: Render exactly one body and one face for each named cast member in the shot. A storyboard card, OTS shoulder, reflection or reverse angle never creates another instance; no cloned people, extra mouths or unexplained background characters. Preserve each identity and physical world mark continuously.
WORLD_POSITION_HANDOFF: Inherit each named character's actual world mark from the previous shot END_STATE, including the final shot of the previous episode. Preserve the floorplan, actor-to-furniture distances, standing or seated contact, foot placement, facing and eyeline, anatomical hands, prop ownership, doors, lighting, and action phase at the cut. Camera angle changes screen projection only, never world positions. No teleporting, sudden side swaps, or unexplained prop transfers. Any move must follow a visible path and take plausible time. A deliberate time or location jump requires an explicit transition and new start marks.
STORYBOARD_PANEL_HANDOFF: For a continuous storyboard shot, match the prior shot's Panel 5 physical end state to this shot's Panel 1 start state, including across episode boundaries. Render only the current scene, never either storyboard sheet.`;

export const omniOnePassDeliveryLock = `OMNI_ONE_PASS_DELIVERY_LOCK_V1:
CAST: Exactly one body, face and speaking mouth per named character; no clone from the storyboard, OTS shoulder, reflection or angle change, and no unplanned extras.
AUDIO: Only assigned LINE_ID dialogue and quiet natural room ambience. Absolutely no music, backsound, score, sting, jump-scare hit, whoosh, transition sound, designed SFX, object sound effect or surprise offscreen sound.
PERFORMANCE: For each line, show the specific cause, speaker intention and motivated pre-acting before speech; vary breath, gaze, jaw, hand or weight shift to fit the emotion. Speak conversational Indonesian at natural pace, finish the final phoneme, then show the listener's reaction. Keep exact words and one lip-sync owner.
PHYSICAL_FINISH: Complete each gesture/contact before the end frame; preserve identities, hands, object ownership and set marks across camera changes. Follow the chosen duration, camera path and end-state without dead air.`;

export function ensureOmniOnePassDeliveryLock(prompt: string): string {
  return /(?:^|\n)\s*OMNI_ONE_PASS_DELIVERY_LOCK_V1\s*:/i.test(prompt)
    ? prompt
    : `${omniOnePassDeliveryLock}\n\n${prompt}`;
}

/** Remove positive soundtrack/SFX cues while preserving dialogue and negative locks. */
export function sanitizeOmniAudioPrompt(prompt: string): string {
  return prompt
    .replace(/^\s*(?:MUSIC|BACKSOUND|SCORE|SOUNDTRACK|SFX|STINGER|JUMP_SCARE_SFX)\s*:[^\n]*(?:\n|$)/gim, '')
    .replace(/^\s*AUDIO\s*:(?=[^\n]*\b(?:music|musik|backsound|score|sfx|stinger|whoosh)\b)(?![^\n]*\b(?:no|tanpa|without)\s+(?:music|musik|backsound|score|sfx|stinger|whoosh)\b)[^\n]*(?:\n|$)/gim, '')
    .replace(/\bno music unless scripted\b/gi, 'no music or score under any circumstance');
}

export function ensureOmniVideoIntegrityGate(prompt: string): string {
  return /(?:^|\n)\s*OMNI_VIDEO_FRAME_AUDIO_CONTINUITY_LOCK_V1\s*:/i.test(prompt)
    ? prompt
    : `${omniVideoIntegrityGate}\n\n${prompt}`;
}
