import { expect, test } from 'bun:test';
import { renderPromptWithoutCameraGear } from './drado-camera-metadata';

test('camera metadata cannot turn a support device into a visible prop', () => {
  const input = 'CAMERA_POSITION: Eye-level tripod across the table.\n- CAMERA_MARK: Wide center tripod, 3.2m from table.\nOBJECT_WHITELIST: table and cup.';
  const result = renderPromptWithoutCameraGear(input);
  expect(result).toContain('Eye-level fixed viewpoint');
  expect(result).toContain('Wide center fixed viewpoint');
  expect(result).not.toMatch(/\btripod\b/i);
  expect(result).toContain('camera and crew equipment remain outside the picture');
});

test('story props and clean prompts are not silently changed', () => {
  const storyProp = 'OBJECT_WHITELIST: a photographer owns one tripod.\nCAMERA_POSITION: eye-level view from the doorway.';
  expect(renderPromptWithoutCameraGear(storyProp)).toBe(storyProp);
});
