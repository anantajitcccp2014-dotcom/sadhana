# Синтез звуков будильника (без чужих записей, чтобы не было вопросов с правами).
# Каждый звук — бесшовная петля LOOP секунд: всё, что выходит за конец, заворачивается в начало.
# Запуск: python3 tools/sounds.py  →  app/src/main/res/raw/*.ogg
import os, subprocess, tempfile, wave
import numpy as np

SR = 44100
LOOP = 32.0
N = int(SR * LOOP)
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
out_dir = os.path.join(root, 'app/src/main/res/raw')


def place(buf, sig, at):
    """Добавить звук в петлю начиная с секунды at (с заворотом через конец)."""
    i = int(at * SR) % N
    while len(sig):
        n = min(len(sig), N - i)
        buf[i:i + n] += sig[:n]
        sig = sig[n:]
        i = 0


def tone(freq, env, harm=(1.0, 0.12, 0.04)):
    """Синус с переменной частотой freq(t) и огибающей env(t)."""
    phase = 2 * np.pi * np.cumsum(freq) / SR
    s = sum(a * np.sin((k + 1) * phase) for k, a in enumerate(harm))
    return s * env


def smooth_env(n, attack=0.15, release=0.35):
    t = np.linspace(0, 1, n)
    a = np.clip(t / attack, 0, 1)
    r = np.clip((1 - t) / release, 0, 1)
    return (np.sin(a * np.pi / 2) ** 2) * (np.sin(r * np.pi / 2) ** 2)


# ---------- птицы ----------
def whistle(rng, f0, glide, dur):
    n = int(dur * SR); t = np.arange(n) / SR
    f = f0 + glide * np.sin(np.pi * t / dur) + 25 * np.sin(2 * np.pi * 28 * t)
    return tone(f, smooth_env(n, .2, .4))


def trill(rng, top, notes):
    parts = []
    for k in range(notes):
        d = rng.uniform(.035, .055); n = int(d * SR); t = np.arange(n) / SR
        f = top - rng.uniform(1200, 1800) * (t / d) ** .8
        parts.append(tone(f, smooth_env(n, .1, .5)) * (0.75 + 0.25 * np.sin(np.pi * k / notes)))
        parts.append(np.zeros(int(rng.uniform(.018, .03) * SR)))
    return np.concatenate(parts)


def chirp(rng, lo, hi, dur=.09):
    n = int(dur * SR); t = np.arange(n) / SR
    f = lo + (hi - lo) * (t / dur) ** 1.5
    return tone(f, smooth_env(n, .15, .5))


def warble(rng, base, dur):
    n = int(dur * SR); t = np.arange(n) / SR
    f = base + 550 * np.sin(2 * np.pi * rng.uniform(9, 14) * t) + 400 * np.sin(np.pi * t / dur)
    return tone(f, smooth_env(n, .1, .3))


def birds(rng, density=1.0):
    buf = np.zeros(N)
    # Три «птицы» со своими напевами, поют фразами с паузами.
    singers = [
        lambda: np.concatenate([whistle(rng, 2900, 700, .38), np.zeros(int(.12 * SR)), whistle(rng, 3300, -500, .3)]),
        lambda: np.concatenate([chirp(rng, 2600, 5200), np.zeros(int(.06 * SR)), trill(rng, 5600, rng.integers(7, 13))]),
        lambda: np.concatenate([warble(rng, 3600, rng.uniform(.6, .9)), np.zeros(int(.1 * SR)), chirp(rng, 3000, 4800, .07), chirp(rng, 3000, 4800, .07)]),
    ]
    for s, (gap, amp) in enumerate([(4.5, .55), (6.0, .42), (7.5, .32)]):
        t = rng.uniform(0, 3)
        while t < LOOP:
            place(buf, singers[s]() * amp * rng.uniform(.7, 1.0), t)
            t += rng.uniform(gap * .6, gap * 1.4) / density
    return buf


def ambient(rng, level):
    """Тихий шелест: розово-коричневый шум, периодичный по построению (через спектр)."""
    spec = np.fft.rfft(rng.standard_normal(N))
    f = np.fft.rfftfreq(N, 1 / SR); f[0] = 1
    spec *= 1 / f ** .9 * (f > 60) * np.exp(-f / 5000)
    s = np.fft.irfft(spec, N)
    lfo = 1 + .35 * np.sin(2 * np.pi * np.arange(N) / N * 3)   # «порывы ветра», ровно 3 за петлю
    return s / np.abs(s).max() * level * lfo


# ---------- колокольчики и чаша ----------
def bell(freq, amp, partials, decays, dur=4.0, attack=.002, detune=0.0):
    n = int(dur * SR); t = np.arange(n) / SR
    s = np.zeros(n)
    for (r, a), d in zip(partials, decays):
        s += a * np.sin(2 * np.pi * freq * r * t) * np.exp(-t / d)
        if detune:   # пара слегка расстроенных частот даёт «пение» с биениями
            s += a * .8 * np.sin(2 * np.pi * freq * r * (1 + detune) * t) * np.exp(-t / d)
    s *= np.clip(t / attack, 0, 1)
    return s * amp


CHIME_PARTIALS = [(1, 1.0), (2.0, .35), (2.76, .3), (4.1, .15), (5.4, .1)]
CHIME_DECAYS = [2.4, 1.4, 1.0, .6, .4]
PENTA = [1046.5, 1174.7, 1318.5, 1568.0, 1760.0, 2093.0]   # до-ре-ми-соль-ля-до, 6-я октава


def chimes(rng, density=1.0):
    buf = np.zeros(N)
    t = rng.uniform(0, 1)
    while t < LOOP:
        for k in range(rng.integers(2, 5)):   # «порыв» задевает 2–4 колокольчика
            f = PENTA[rng.integers(len(PENTA))]
            place(buf, bell(f, rng.uniform(.25, .45), CHIME_PARTIALS, CHIME_DECAYS), t + k * rng.uniform(.12, .35))
        t += rng.uniform(3.0, 6.0) / density
    return buf


def bowl(rng):
    buf = np.zeros(N)
    parts = [(1, 1.0), (2.71, .5), (5.15, .22), (8.17, .08)]
    for at, f in [(0.0, 196.0), (16.0, 196.0)]:
        place(buf, bell(f, .9, parts, [9.0, 5.0, 2.5, 1.2], dur=16.0, attack=.012, detune=.0035), at)
    # маленький колокольчик-ответ между ударами
    for at in (8.0, 24.0):
        place(buf, bell(1568.0, .18, CHIME_PARTIALS, CHIME_DECAYS), at)
    return buf


def finish(x):
    x = x - x.mean()
    return x / np.abs(x).max() * .89


def save(name, x):
    os.makedirs(out_dir, exist_ok=True)
    pcm = (finish(x) * 32767).astype('<i2')
    with tempfile.TemporaryDirectory() as td:
        wav = os.path.join(td, name + '.wav')
        with wave.open(wav, 'wb') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
        subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'libvorbis', '-q:a', '4',
                        os.path.join(out_dir, name + '.ogg')], check=True)


if __name__ == '__main__':
    rng = np.random.default_rng(108)
    save('alarm_birds_bells', birds(rng) + .55 * chimes(rng, .6) + ambient(rng, .05))
    save('alarm_birds', birds(rng, 1.2) + ambient(rng, .06))
    save('alarm_bells', chimes(rng, 1.1))
    save('alarm_bowl', bowl(rng))
    # Напоминание об отбое: короткие, мягкие, без петли.
    bowl_parts = [(1, 1.0), (2.71, .45), (5.15, .18), (8.17, .06)]
    hit = bell(174.6, 1.0, bowl_parts, [6.0, 3.5, 1.8, .9], dur=10.0, attack=.015, detune=.0035)
    small = bell(1318.5, .12, CHIME_PARTIALS, CHIME_DECAYS, dur=4.0); i = int(2.2 * SR)
    hit[i:i + len(small)] += small
    fade = np.ones(len(hit)); fade[-SR:] = np.linspace(1, 0, SR)
    save('bed_bowl', hit * fade)
    ch = np.zeros(int(4.0 * SR))
    for at, f in [(0.0, 1568.0), (0.45, 1318.5)]:
        b = bell(f, .5, CHIME_PARTIALS, CHIME_DECAYS, dur=3.5); i = int(at * SR); ch[i:i + len(b)] += b[:len(ch) - i]
    save('bed_chime', ch)
    for f in sorted(os.listdir(out_dir)):
        print(f, os.path.getsize(os.path.join(out_dir, f)) // 1024, 'KB')
