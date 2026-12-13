#!/usr/bin/env python3
"""Verifica un video de demo: continuidad de cuadros y voz por línea.

Uso:
  python verify.py demo.mp4 --vtt demo-es.vtt [--model large-v3]

Corta el audio del mp4 por cada cue del VTT, lo transcribe y compara con el
texto de la cue (WER). Si el WER pasa de 0,15, la línea se regenera.
Requiere ffmpeg y, para la voz, `faster-whisper` con el modelo ya descargado.
"""
import argparse
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np


def fold(text):
    text = text.lower()
    for a, b in [('á', 'a'), ('é', 'e'), ('í', 'i'), ('ó', 'o'), ('ú', 'u'), ('ü', 'u'), ('ñ', 'n')]:
        text = text.replace(a, b)
    return re.sub(r'[^a-z0-9 ]', ' ', text).split()


def wer(ref, hyp):
    r, h = fold(ref), fold(hyp)
    d = np.zeros((len(r) + 1, len(h) + 1), int)
    d[:, 0] = range(len(r) + 1)
    d[0, :] = range(len(h) + 1)
    for i in range(1, len(r) + 1):
        for j in range(1, len(h) + 1):
            d[i, j] = min(d[i - 1, j] + 1, d[i, j - 1] + 1, d[i - 1, j - 1] + (r[i - 1] != h[j - 1]))
    return d[len(r), len(h)] / max(len(r), 1)


def cues(vtt):
    out, block = [], []
    for line in Path(vtt).read_text().splitlines() + ['']:
        if line.strip() == '':
            if block and '-->' in block[0]:
                start, end = block[0].split(' --> ')
                out.append((stamp(start), stamp(end.strip()), ' '.join(block[1:])))
            block = []
        else:
            block.append(line.strip())
    return out


def stamp(t):
    h, m, rest = t.split(':')
    return int(h) * 3600 + int(m) * 60 + float(rest.replace(',', '.'))


def continuity(mp4, max_step, strict):
    raw = subprocess.check_output(['ffmpeg', '-loglevel', 'error', '-i', mp4, '-vf', 'scale=320:180',
                                   '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])
    frames = np.frombuffer(raw, np.uint8).reshape(-1, 180, 320).astype(np.int16)
    step = np.abs(np.diff(frames, axis=0)).mean(axis=(1, 2))
    top = sorted(((i, round(float(v), 1)) for i, v in enumerate(step)), key=lambda x: -x[1])[:6]
    hard = [t for t in top if t[1] > max_step]
    print(f'continuidad: {len(frames)} cuadros, salto medio {step.mean():.2f}, '
          f'picos {top}')
    if hard:
        print(f'picos > {max_step}: {hard}. Mirá si caen donde hay un corte buscado o una '
              f'animación de texto; si aparecen en medio de una toma continua, es un bug.')
    return not hard or not strict


def voice(mp4, vtt, model):
    from faster_whisper import WhisperModel
    m = WhisperModel(model, device='cpu', compute_type='int8', local_files_only=True)
    ok = True
    with tempfile.TemporaryDirectory() as tmp:
        for i, (start, end, text) in enumerate(cues(vtt), 1):
            wav = Path(tmp) / f'{i}.wav'
            subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', str(max(0, start - 0.2)),
                            '-to', str(end + 0.15), '-i', mp4, '-vn', '-ac', '1', '-ar', '16000',
                            str(wav)], check=True)
            segs, _ = m.transcribe(str(wav), language='es', beam_size=5, vad_filter=False)
            hyp = ' '.join(s.text for s in segs).strip()
            e = wer(text, hyp)
            ok = ok and e <= 0.15
            print(f'{i:02d} wer={e:.2f} {"ok " if e <= 0.15 else "REVISAR"} {hyp}')
    return ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('mp4')
    ap.add_argument('--vtt', required=True)
    ap.add_argument('--model', default='large-v3')
    ap.add_argument('--max-step', type=float, default=26.0)
    ap.add_argument('--strict', action='store_true', help='fallar si hay picos de continuidad')
    ap.add_argument('--skip-voice', action='store_true')
    a = ap.parse_args()
    ok = continuity(a.mp4, a.max_step, a.strict)
    if not a.skip_voice:
        ok = voice(a.mp4, a.vtt, a.model) and ok
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
