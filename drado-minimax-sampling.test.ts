import { expect, test } from 'bun:test';
import { parseH3SamplingLog } from './drado-minimax-sampling';

const first = 'video_gen_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const second = 'video_gen_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

test('reads the exact tqdm step for the matching H3 job despite carriage returns and GET logs', () => {
  const log = `POST /v1/videos HTTP/1.1\n  0%|          | 0/8 [00:00<?, ?it/s]INFO\nGET /v1/videos/${first} HTTP/1.1\r 12%|█▎        | 1/8 [00:45<05:18]\nGET /v1/videos/${first} HTTP/1.1\r 25%|██▌       | 2/8 [01:30<04:30]\nGET /v1/videos/${first} HTTP/1.1`;
  expect(parseH3SamplingLog(log, first)).toEqual({ step: 2, total: 8 });
  expect(parseH3SamplingLog(log, second)).toBeUndefined();
});

test('does not reuse the previous job progress for a new H3 request', () => {
  const log = `  0%|          | 0/8\nGET /v1/videos/${first} HTTP/1.1\r100%|██████████| 8/8\nPOST /v1/videos HTTP/1.1\r  0%|          | 0/8\nGET /v1/videos/${second} HTTP/1.1\r 25%|██▌       | 2/8`;
  expect(parseH3SamplingLog(log, first)).toEqual({ step: 8, total: 8 });
  expect(parseH3SamplingLog(log, second)).toEqual({ step: 2, total: 8 });
});

test('ignores logs without an unambiguous job ID', () => {
  expect(parseH3SamplingLog('  0%|          | 0/8\r 50%|█████     | 4/8', first)).toBeUndefined();
});
