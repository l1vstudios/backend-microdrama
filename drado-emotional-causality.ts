/** Shared performance direction for copyable Omni prompts and direct video generation. */
export const omniEmotionalCausalityLock = `OMNI_EMOTIONAL_CAUSALITY_LOCK_V1:
PERFORMANCE_CHAIN: For every spoken line, an emotional trigger changes the speaker internally before a subtle facial change; the face changes before the first word. Internal emotion precedes facial expression. Facial expression precedes dialogue. Emotional intention precedes physical gesture. Physical stimulus precedes physical reaction. Show a brief, visible preacting beat before each speech window, with timing that fits the shot and its exact dialogue.
LINE_SPECIFIC_PREACTING: For each LINE_ID, name the immediate visible or audible trigger, the speaker's intention, and one playable response before the first word: for example a glance at the prop causes a held inhale, eyes return to the addressee, then the line begins. Choose breath, gaze, jaw, hand or weight shift because it reveals this line's emotion; do not paste the same inhale or generic pause before every line. Carry that cause through vocal tone, facial change during speech, and the listener's reaction after the last phoneme.
CONTINUOUS_ACTING: Characters act naturally before, during and after dialogue. Preserve the emotional and physical state through the end of the line and into the next beat or shot; do not reset the face or jump instantly to another emotion. Let changes develop through motivated hesitation, eye focus, breathing, posture and restrained, imperfect micro-expressions.
SILENT_CHARACTERS: Every non-speaker remains emotionally active through subtle listening, eye movement, breathing and posture while staying vocally silent and never lip-syncing another character's line. Their reaction follows what they actually see or hear.
MOTIVATED_MOVEMENT: No unmotivated gesture, generic repeated preacting, or instant reaction. Emotion drives dialogue and movement; dialogue alone does not create emotion. Keep the existing EXACT_LINE, speaker ownership, speech windows, duration and physical continuity intact. If time is tight, use one specific preacting cue and one clear aftermath rather than rushing speech or adding filler.`;

export function ensureOmniEmotionalCausalityLock(prompt: string): string {
  return /(?:^|\n)\s*OMNI_EMOTIONAL_CAUSALITY_LOCK_V1\s*:/i.test(prompt)
    ? prompt
    : `${omniEmotionalCausalityLock}\n\n${prompt}`;
}
