#!/usr/bin/env python3
"""Genera una línea de narración con ElevenLabs, la recorta y la nivela.

Uso:
  ELEVENLABS_API_KEY=... python tts.py --voice <id> --out e3b1.mp3 --tag "[softly]" "Texto de la línea"
  ... --model eleven_v4 --stability 0.4 --similarity 0.85

La key nunca se imprime. Sale del entorno, así que conviene pasarla con
`vault-env run --names ELEVENLABS_API_KEY -- python tts.py ...`.
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.error
import urllib.request

API = 'https://api.elevenlabs.io/v1'


def tts(key, voice, model, text, settings):
    body = json.dumps({'text': text, 'model_id': model, 'voice_settings': settings}).encode()
    req = urllib.request.Request(f'{API}/text-to-speech/{voice}?output_format=mp3_44100_128', data=body, method='POST')
    req.add_header('xi-api-key', key)
    req.add_header('content-type', 'application/json')
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        sys.exit(f'error {e.code}: {e.read().decode()[:300]}')


def level(src, dst, lufs=-19, tp=-3):
    subprocess.run([
        'ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-af',
        ('silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,'
         'areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.07,areverse,'
         'highpass=f=85,'
         'acompressor=threshold=-20dB:ratio=2:attack=15:release=250:makeup=2,'
         f'loudnorm=I={lufs}:TP={tp}:LRA=7'),
        '-ar', '48000', '-ac', '1', dst], check=True)


def duration(path):
    out = subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                   '-of', 'csv=p=0', path])
    return float(out.decode().strip())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('text')
    ap.add_argument('--out', required=True)
    ap.add_argument('--voice', required=True)
    ap.add_argument('--model', default='eleven_v4')
    ap.add_argument('--tag', default='', help='tag de estilo al inicio del texto, por ejemplo "[softly]"')
    ap.add_argument('--stability', type=float, default=0.4)
    ap.add_argument('--similarity', type=float, default=0.85)
    ap.add_argument('--raw', action='store_true', help='dejar el mp3 sin recortar ni nivelar')
    a = ap.parse_args()
    key = os.environ.get('ELEVENLABS_API_KEY') or os.environ.get('ELEVEN_LABS_API_KEY')
    if not key:
        sys.exit('falta ELEVENLABS_API_KEY en el entorno')
    spoken = f'{a.tag} {a.text}'.strip() if a.tag else a.text
    mp3 = a.out if a.raw else a.out + '.raw.mp3'
    with open(mp3, 'wb') as f:
        f.write(tts(key, a.voice, a.model, spoken,
                    {'stability': a.stability, 'similarity_boost': a.similarity,
                     'style': 0.0, 'use_speaker_boost': False}))
    if not a.raw:
        level(mp3, a.out)
        os.remove(mp3)
    print(f'{a.out} {duration(mp3 if a.raw else a.out):.2f}s')


if __name__ == '__main__':
    main()
