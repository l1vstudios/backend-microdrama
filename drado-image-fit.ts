export async function fitImageToAspect(
  data: string,
  mimeType: string,
  aspectRatio: string,
  targetSize?: string
): Promise<{ data: string; mimeType: string; width: number; height: number; upscaled?: boolean }> {
  try {
    const input = JSON.stringify({ data, mimeType, aspectRatio, targetSize });
    const proc = Bun.spawn([
      'python3',
      '-c',
      `
import sys, json, base64, io
from PIL import Image, ImageOps

try:
    req = json.load(sys.stdin)
    img_bytes = base64.b64decode(req['data'])
    img = Image.open(io.BytesIO(img_bytes)).convert('RGB')
    ratio = req.get('aspectRatio', '9:16')
    custom_size = req.get('targetSize')
    
    if custom_size and 'x' in custom_size:
        parts = custom_size.split('x')
        target = (int(parts[0]), int(parts[1]))
    else:
        standard = {
            '9:16': (1080, 1920),
            '16:9': (1920, 1080),
            '1:1': (1024, 1024),
            '4:3': (1024, 768),
            '3:4': (768, 1024),
        }
        target = standard.get(ratio, (1080, 1920))
    
    upscaled = img.width < target[0] or img.height < target[1]
    out = ImageOps.fit(img, target, method=Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    fmt = 'PNG' if req.get('mimeType') == 'image/png' else 'JPEG'
    out.save(buf, format=fmt, quality=95)
    res_b64 = base64.b64encode(buf.getvalue()).decode('ascii')
    print(json.dumps({
        'ok': True,
        'data': res_b64,
        'mimeType': 'image/png' if fmt == 'PNG' else 'image/jpeg',
        'width': target[0],
        'height': target[1],
        'upscaled': upscaled
    }))
except Exception as e:
    print(json.dumps({'ok': False, 'error': str(e)}))
`,
    ], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' });

    proc.stdin.write(input);
    proc.stdin.end();

    const outputText = await new Response(proc.stdout).text();
    const result = JSON.parse(outputText);
    if (result.ok && result.data) {
      return {
        data: result.data,
        mimeType: result.mimeType,
        width: result.width,
        height: result.height,
        upscaled: result.upscaled,
      };
    }
  } catch (err) {
    console.warn('[drado:image-fit] python fit fallback:', err);
  }

  return { data, mimeType, width: 1080, height: 1920 };
}
