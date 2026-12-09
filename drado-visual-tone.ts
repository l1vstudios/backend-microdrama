/** Shared scene color direction for storyboard stills and their Omni video. */
const sharedVisualToneRules = `PALETTE_HIERARCHY: Follow the project's visual bible, selected style and approved asset colors. Use a clear dominant color family, a supporting color and, only when already present, one restrained accent on the story's focal action. Never recolor canonical wardrobe, skin, props or set dressing.
LIVING_COLOR: Give existing colors more life through clean midtone separation, selective chroma and warm/cool contrast from established light and surfaces. Keep faces readable, skin or illustrated complexion faithful, shadows dimensional and highlights controlled; avoid a flat grey wash or blanket saturation boost.
COLOR_CONTINUITY: Hold palette, white balance, exposure and material color across panels, cuts and frames. Change color only when a visible, story-motivated source or action changes it. No invented neon, colored face spill, clipped channels or automatic teal-orange grading.`;

export const storyboardVisualToneGate = `STORYBOARD_VISUAL_TONE_COLOR_LOCK_V1:
${sharedVisualToneRules}
FIVE_PANEL_GRADE: Apply the same scene palette and color treatment to all five stills, including shadows and skin/complexion. The storyboard's yellow, blue and pink label colors belong only to its graphic layout; do not tint the scene with them. Preserve the final still's color state as the starting color reference for Omni Flash and the next continuous shot.`;

export const omniVisualToneGate = `OMNI_VISUAL_TONE_COLOR_LOCK_V1:
${sharedVisualToneRules}
MATCH_STORYBOARD_COLOR: In storyboard mode, match the actual five-panel stills' scene palette, skin/complexion, material hues, light color and contrast. Animate that color treatment consistently; do not invent a new grade or inherit the storyboard's graphic label colors. If the storyboard image is not yet available, follow its written COLOR & LIGHTING specification without claiming visual verification.`;
