"""Create the deterministic PCM fixtures and their viewport waveforms."""

import json
import struct
import wave
from pathlib import Path


RATE = 16_000
ENVELOPE_STEP = RATE // 2
PEAK_COUNT = 96
CLIPS = (
    (1, (2200, 3500, 4200, 8400, 2800, 3500, 9400, 8200, 1700, 1800, 3600, 5600, 8900, 6000, 2400, 1000)),
    (2, (9200, 3500, 2000, 1600, 2200, 6400, 8300, 2600, 6000, 8100, 1800, 3200, 4700, 7600, 6300, 2700)),
)


def samples_for(channels, envelope):
    for frame in range(len(envelope) * ENVELOPE_STEP):
        step, local = divmod(frame, ENVELOPE_STEP)
        level = envelope[step] * min(local, ENVELOPE_STEP - local, 256) // 256
        for channel in range(channels):
            period = (80, 64)[channel]
            position = frame % period
            triangle = 4 * min(position, period - position) - period
            yield triangle * level // period


def peaks_for(samples, channels):
    frames = len(samples) // channels
    result = []
    for bucket in range(PEAK_COUNT):
        start = bucket * frames // PEAK_COUNT * channels
        end = (bucket + 1) * frames // PEAK_COUNT * channels
        window = samples[start:end]
        result.append([min(0, min(window)) / 32768, max(0, max(window)) / 32768])
    return result


def main():
    directory = Path(__file__).resolve().parents[1] / 'assets/media'
    waveforms = []
    for index, (channels, envelope) in enumerate(CLIPS, 1):
        samples = list(samples_for(channels, envelope))
        with wave.open(str(directory / f'tone-{index}.wav'), 'wb') as output:
            output.setparams((channels, 2, RATE, 0, 'NONE', 'not compressed'))
            output.writeframes(struct.pack(f'<{len(samples)}h', *samples))
        waveforms.append(peaks_for(samples, channels))
    (directory / 'audio-waveforms.json').write_text(json.dumps(waveforms, separators=(',', ':')) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
