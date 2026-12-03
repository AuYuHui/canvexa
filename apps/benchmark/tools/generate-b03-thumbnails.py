import base64
import json
import subprocess
import tempfile
from pathlib import Path


assets = Path(__file__).resolve().parents[1] / 'assets' / 'media'
for name, video_filter in (('thumbnails', 'fps=4,scale=256:144:flags=lanczos'), ('originals', 'fps=4')):
    images = []
    with tempfile.TemporaryDirectory(prefix='canvexa-b03-') as scratch:
        work = Path(scratch)
        for clip in range(1, 5):
            subprocess.run([
                'ffmpeg', '-v', 'error', '-i', str(assets / f'clip-{clip}.mp4'),
                '-vf', video_filter, '-frames:v', '25', '-q:v', '5',
                '-threads', '1', str(work / f'{clip}-%02d.jpg'),
            ], check=True)
            for index in range(1, 26):
                frame = work / f'{clip}-{index:02d}.jpg'
                images.append(base64.b64encode(frame.read_bytes()).decode('ascii'))

    if len(set(images)) != 100:
        raise ValueError(f'B03 requires 100 distinct {name}')
    (assets / f'b03-{name}.json').write_text(json.dumps(images, separators=(',', ':')) + '\n')
