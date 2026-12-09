/** Keep camera support notes from becoming visible objects in image/video renders. */
export function renderPromptWithoutCameraGear(prompt: string, appendFrameLock = true) {
  let changed = false;
  const cleaned = prompt.split('\n').map(line => {
    if (!/^\s*(?:[-*]\s*)?(?:CAMERA_POSITION|CAMERA_MARK|SHOT_TYPE)\s*:/i.test(line)) return line;
    const next = line.replace(/\btripod\b/gi, 'fixed viewpoint');
    if (next !== line) changed = true;
    return next;
  }).join('\n');
  return changed && appendFrameLock ? `${cleaned}\n\nFINAL FRAME CONTENT: Finished scene only. All camera and crew equipment remain outside the picture.` : cleaned;
}
