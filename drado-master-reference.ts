/** Shared instructions for copyable prompts and actual media requests. */
import { masterSections } from './drado-history';
import { characterMasterFiveViewGate } from './drado-character-master-rules';

export const masterBindingInstructions = `MASTER BINDING PER SHOT (wajib untuk semua prompt Nano Banana dan Omni Flash baru): sebelum menulis shot, ambil versi master terakhir yang disetujui atau dikoreksi pengguna. Dalam KEDUA blok salin untuk shot yang sama, tulis semua ID CHAR_*, LOC_*, PROP_* yang benar-benar muncul atau memengaruhi shot. Untuk karakter, tulis tag @ yang diikuti ID master karakter aktual dari cerita dan WARDROBE_SOURCE yang menyebut ID aktual itu; jangan menulis tag contoh generik; jangan salin atau karang deskripsi jenis, motif, warna, bahan pakaian dan aksesori dari master ke prompt shot, termasuk contoh pakaian dari cerita. Wajah, rambut, proporsi dan wardrobe seluruhnya mengikuti master visual yang benar-benar dilampirkan. Perubahan pakaian hanya boleh berupa aksi cerita yang eksplisit dan merujuk item dari master tanpa menggambarkan ulang desainnya. Untuk lokasi/properti, ulang denah, bentuk, warna, bahan, jumlah dan pemilik dari master. Gunakan @ID identik pada Nano dan Omni. Kalau master karakter hanya berupa teks DESIGNED, tandai PENDING VISUAL CHECK; jangan mengklaim gambar sudah terpasang atau wardrobe sudah terkunci secara visual. Jika master gambar atau keyframe nyata menyimpang, hentikan rantai kontinuitas dan minta koreksi gambar sebelum video. Periksa silang daftar ID dan kesesuaian visual Nano, Omni, serta master sebelum menjawab.`;

export type MasterHistoryMessage = { role: 'user' | 'assistant'; content: string };

/** Last written source per asset; visual approval is deliberately not inferred. */
export function collectMasterText(messages: MasterHistoryMessage[], answer: string): Map<string, string> {
  const masters = new Map<string, { baseline: string; directives: string[] }>();
  for (const message of [...messages, { role: 'assistant' as const, content: answer }]) {
    if (message.role === 'user') {
      if (!/setuj|approv|\block\b|kunci|revisi|ubah|ganti|jangan|wajib|tetap|change|replace|keep|must/i.test(message.content)) continue;
      for (const [id, master] of masters) {
        const name = id.replace(/^(?:CHAR|LOC|PROP)_/, '').replace(/_\d+$/, '').replace(/_/g, ' ');
        if (message.content.includes(id) || new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(message.content)) {
          master.directives.push(message.content.replace(/\s+/g, ' ').slice(0, 700));
          master.directives = master.directives.slice(-3);
        }
      }
      continue;
    }
    for (const section of masterSections(message.content)) {
      const details = section.content
        .replace(characterMasterFiveViewGate, '')
        .replace(nanoWorldMasterGate, '')
        .replace(nanoAssetDerivativeGate, '')
        .replace(/MASTER_BINDING_MANIFEST_V2:[\s\S]*?CONFLICT_POLICY:[^\n]*/g, '')
        .replace(/^.*(?:COPY START|COPY END).*$/gim, '')
        .replace(/^\s*(?:(?:`{3,}|~{3,})[^\n]*|#{1,6}\s+.*|ASSET NAME FOR FLOW:.*|NANO BANANA PRO\s*[—–:-].*)$/gim, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (details) masters.set(section.id, { baseline: details.slice(0, 2200), directives: [] });
    }
  }
  return new Map([...masters].map(([id, master]) => [id, `${master.baseline}${master.directives.length ? ` | LATER_USER_DIRECTIVES (higher priority): ${master.directives.join(' | ')}` : ''}`]));
}

export function masterBindingManifest(ids: string[], masters: Map<string, string>, shotPrompt = false): string {
  const unique = [...new Set(ids)];
  if (!unique.length) return '';
  return `MASTER_BINDING_MANIFEST_V2:\nSOURCE_POLICY: Non-character text below is the latest written master baseline where available, not proof that an image was generated, attached, visually checked or approved. Later explicit user directives override conflicting earlier baseline details. For image generation, attach each actual master image to its matching @ID. For video, verify the attached keyframe/storyboard against those masters before animation. Master-sheet layout and pose instructions are not the composition of this shot.\n${unique.map(id => id.startsWith('CHAR_') && shotPrompt ? `@${id} | CHARACTER_MASTER_VISUAL_ONLY: Identity, hair, body, wardrobe and accessories must match the actual approved attached @${id} master image exactly. WARDROBE_SOURCE: @${id} master only; no garment description or invented substitute in this shot. ${masters.has(id) ? 'Written master exists; visual attachment and approval still require verification.' : 'MASTER_SOURCE_MISSING: Define and visually check this master before rendering.'}` : masters.has(id) ? `@${id} | CANONICAL_MASTER_TEXT: ${masters.get(id)}` : `@${id} | MASTER_SOURCE_MISSING: No written master definition found. Define and visually check this master before rendering; do not invent its identity or design.`).join('\n')}\nCONFLICT_POLICY: Preserve these IDs and details across this shot and later shots, applying later explicit user corrections first. Never blend identities or borrow features from another ID. If an attached visual conflicts, reject that visual as a continuity anchor and correct it before generation.`;
}

export const shotWardrobeMasterOnlyGate = `SHOT_WARDROBE_MASTER_ONLY_LOCK_V1:
WARDROBE_SOURCE: For each visible character with a real named master tag, use only that character's actually attached and approved master image for outfit, footwear, accessories, colors, patterns and materials. Do not describe garments or their colors/patterns in this shot prompt; do not invent any item or variant from story context. A typed @ID alone is not an image attachment.
CONTINUITY: Keep the master wardrobe unchanged across panels, cuts, camera angles and lighting. A scripted removal or transfer may change the wearing state of a specific master garment, never its design. Refer to it as the garment from that character's named master without restating its appearance.
MISSING_MASTER: If the actual master image is unavailable or unverified, mark PENDING VISUAL CHECK before rendering; do not claim wardrobe is visually locked.`;

export const nanoMasterReferenceGate = `NANO_MASTER_REFERENCE_LOCK_V1:
OUTPUT_ASPECT_RATIO: 9:16 vertical portrait, native edge-to-edge frame. Compose the shot for a phone screen; no horizontal canvas, letterbox, collage or embedded frame.
REFERENCE_AUTHORITY: Treat each actually attached @CHAR_*, @LOC_* and @PROP_* master image as the canonical visual source for that ID. Match the named ID only; never blend two references, replace a master with a face anchor, or treat a typed @ID as an attached image.
IDENTITY_LOCK: Preserve the same facial geometry, complexion/undertone, hair or hijab silhouette, body proportions, anatomical left/right details, age and distinctive marks across every shot. Keep the exact outfit layers, colors, patterns, materials, footwear and accessories. New pose, expression, framing and lighting may change; identity and wardrobe may change only if the user explicitly approves a new master.
WORLD_LOCK: Match the attached location floorplan, fixed furniture, door/window positions, light direction and each prop's shape, material, color, count and physical owner. Continue the previous approved end-state when supplied. Do not invent extra people, props or wardrobe variants.
REFERENCE_PRIORITY: Approved master images > approved continuity frame > current shot action and camera > aesthetic styling. If a master is missing or conflicts with another reference, do not invent or silently redefine it; mark PENDING VISUAL CHECK and request the correct master before rendering.`;

export const nanoAssetDerivativeGate = `NANO_ASSET_DERIVATIVE_LOCK_V1:
SOURCE_MASTER: This face, outfit or detail anchor is a crop or alternate view of the same named master asset. Attach the real master image for its @ID; an ID written in text is not an attachment.
IMMUTABLE_DETAILS: Preserve the master face geometry, complexion, hair or hijab, body proportions, outfit cut, colors, patterns, materials and side-specific accessories. A new crop, expression, camera angle or neutral lighting must not create a different person or costume.
MISSING_SOURCE: If the master image has not been generated and visually checked, mark this derivative PENDING VISUAL CHECK; do not claim it is locked to an unseen image.`;

export const nanoWorldMasterGate = `NANO_WORLD_MASTER_LOCK_V1:
CANONICAL_ASSET: Make this named location or prop a reusable master, with one stable physical design. Specify exact geometry, material, color, markings, scale, count and orientation; for locations include a fixed floorplan, doors, windows, furniture marks and light-source positions.
NO_VARIANTS: Do not produce alternate layouts, duplicate props or changing materials in this master. Future shot prompts must cite this same @ID and attach the actual generated master image; a typed ID alone is not a visual reference.`;

export const omniMasterReferenceGate = `OMNI_MASTER_REFERENCE_LOCK_V1:
OUTPUT_ASPECT_RATIO: 9:16 vertical portrait video, full-frame from first to last frame. No landscape framing, letterbox, split screen, storyboard cards, labels or captions.
MASTER_AUTHORITY: Use the approved @CHAR_*, @LOC_* and @PROP_* masters represented by the attached shot keyframe or storyboard as immutable identity and world references. A typed @ID alone is not an attachment. Preserve facial geometry, skin undertone, hair/hijab, body proportions, left/right details, outfit layers and materials, location geometry, light direction and every prop's design and owner.
TEMPORAL_IDENTITY: Keep one continuous version of each person and object through motion, turns, occlusion and cuts. Do not morph, beautify, recast, duplicate, mirror, swap wardrobe, change set layout or introduce extras. Animate only the actions explicitly planned for this shot; inherit the prior approved physical end-state when supplied.
REFERENCE_PRIORITY: Approved masters > attached shot keyframe/storyboard > continuity state > camera/style variation. If the attached image already disagrees with a master, reject it as a continuity anchor and regenerate the image before video. Text instructions cannot repair an incorrect visual anchor.`;
