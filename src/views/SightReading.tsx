import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { PianoKeyboard, type KeyMark } from '../components/PianoKeyboard';
import { Segmented } from '../components/Segmented';
import { Staff, type StaffNote } from '../components/Staff';
import { useT } from '../i18n';
import type { Click } from '../lib/click';
import { bus } from '../lib/input/bus';
import { beatClicks, countIn as countInClicks } from '../lib/metronome';
import type { Clef } from '../lib/music';
import { midiName } from '../lib/music';
import { settings } from '../lib/settings';
import { DEFAULT_SIGHT_CONFIG, generate, judgeTempo, levelCount, noteAt, type Fragment, type SightConfig } from '../lib/sightgen';
import { logSession } from '../lib/srs';
import { load, save } from '../lib/storage';
import { useStore } from '../lib/store';
import * as synth from '../lib/synth';

const CONFIG_KEY = 'doremifaaa.sight.config';
const BEATS_PER_MEASURE = 4;
const CLICK_LOOKAHEAD_MS = 200;
const COLORS = { current: '#3c5bd6', ok: '#1f8a4c', late: '#c27a00', miss: '#c2372f' };

type NoteState = keyof typeof COLORS;
type Phase = 'ready' | 'countin' | 'play' | 'done';

function useWidth(): number {
  const [w, setW] = useState(window.innerWidth);
  useEffect(() => {
    const on = () => setW(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return w;
}

export function SightReading() {
  const t = useT();
  const { naming, feedbackSounds } = useStore(settings);
  const [cfg, setCfg] = useState<SightConfig>({ ...DEFAULT_SIGHT_CONFIG, ...load<Partial<SightConfig>>(CONFIG_KEY, {}) });
  const [fragment, setFragment] = useState<Fragment>(() => generate(cfg));
  const [phase, setPhase] = useState<Phase>('ready');
  const [index, setIndex] = useState(0);
  const [states, setStates] = useState<Map<number, NoteState>>(new Map());
  const [wrongs, setWrongs] = useState(0);
  const [lastWrong, setLastWrong] = useState<number | null>(null);
  const [countIn, setCountIn] = useState(0);
  const width = useWidth();
  const raf = useRef(0);
  const tempo = useRef({ t0: 0, judged: new Set<number>(), clicks: [] as Click[], next: 0 });
  const state = useRef({ phase, index, fragment, cfg, states });
  state.current = { phase, index, fragment, cfg, states };

  const stopLoop = () => clearTimeout(raf.current);
  useEffect(() => stopLoop, []);

  const reset = (f: Fragment) => {
    stopLoop();
    setFragment(f);
    setPhase('ready');
    setIndex(0);
    setStates(new Map());
    setWrongs(0);
    setLastWrong(null);
  };

  const update = (patch: Partial<SightConfig>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    save(CONFIG_KEY, next);
    reset(generate(next));
  };

  const finish = (finalStates: Map<number, NoteState>) => {
    stopLoop();
    setPhase('done');
    const f = state.current.fragment;
    const ok = [...finalStates.values()].filter((s) => s === 'ok').length;
    logSession({ mode: 'sight', at: Date.now(), total: f.notes.length, correct: ok, avgMs: 0 });
  };

  const loop = () => {
    const s = state.current;
    const beatMs = 60000 / s.cfg.bpm;
    const now = performance.now();
    const beat = (now - tempo.current.t0) / beatMs;
    const total = s.fragment.measures * BEATS_PER_MEASURE;
    const tp = tempo.current;
    while (tp.next < tp.clicks.length && tp.t0 + tp.clicks[tp.next].at * 1000 <= now + CLICK_LOOKAHEAD_MS) {
      const click = tp.clicks[tp.next++];
      synth.click(click.accent, synth.audioContext().currentTime + Math.max(0, (tp.t0 + click.at * 1000 - now) / 1000));
    }
    if (beat < 0) {
      setCountIn(Math.ceil(-beat));
    } else {
      if (s.phase !== 'play') setPhase('play');
      setIndex(noteAt(s.fragment, beat));
      const missed = new Map(s.states);
      let changed = false;
      s.fragment.notes.forEach((n, i) => {
        if (!tempo.current.judged.has(i) && n.onset + 0.5 < beat) {
          tempo.current.judged.add(i);
          missed.set(i, 'miss');
          changed = true;
        }
      });
      if (changed) setStates(missed);
      if (beat > total + 0.2) return finish(changed ? missed : s.states);
    }
    raf.current = window.setTimeout(loop, 15);
  };

  const start = () => {
    setStates(new Map());
    setIndex(0);
    setWrongs(0);
    setLastWrong(null);
    if (state.current.cfg.mode === 'wait') {
      setPhase('play');
      return;
    }
    const beatMs = 60000 / state.current.cfg.bpm;
    const secondsPerBeat = beatMs / 1000;
    const clicks = [
      ...countInClicks(BEATS_PER_MEASURE, secondsPerBeat, -BEATS_PER_MEASURE * secondsPerBeat),
      ...beatClicks(state.current.fragment.measures * BEATS_PER_MEASURE, BEATS_PER_MEASURE, secondsPerBeat)
    ];
    tempo.current = { t0: performance.now() + BEATS_PER_MEASURE * beatMs + 150, judged: new Set(), clicks, next: 0 };
    setPhase('countin');
    setCountIn(BEATS_PER_MEASURE);
    raf.current = window.setTimeout(loop, 15);
  };

  useEffect(
    () =>
      bus.onNote((e) => {
        if (e.type !== 'on') return;
        const s = state.current;
        if (s.phase === 'ready' && s.cfg.mode === 'wait') {
          setPhase('play');
          s.phase = 'play';
        }
        const early = s.phase === 'countin' && s.cfg.mode === 'tempo';
        if (s.phase !== 'play' && !early) return;
        if (s.cfg.mode === 'wait') {
          const target = s.fragment.notes[s.index];
          if (!target) return;
          const next = new Map(s.states);
          if (e.midi === target.midi) {
            next.set(s.index, s.states.get(s.index) === 'late' ? 'late' : 'ok');
            setStates(next);
            setLastWrong(null);
            if (feedbackSounds) synth.cue('ok');
            if (s.index + 1 >= s.fragment.notes.length) finish(next);
            else setIndex(s.index + 1);
          } else {
            next.set(s.index, 'late');
            setStates(next);
            setWrongs((w) => w + 1);
            setLastWrong(e.midi);
            if (feedbackSounds) synth.cue('bad');
          }
          return;
        }
        const beat = (performance.now() - tempo.current.t0) / (60000 / s.cfg.bpm);
        const j = judgeTempo(s.fragment, tempo.current.judged, e.midi, beat);
        if (!j) {
          if (!early) setWrongs((w) => w + 1);
          return;
        }
        tempo.current.judged.add(j.index);
        const next = new Map(s.states);
        next.set(j.index, j.hit ? 'ok' : 'miss');
        setStates(next);
        if (!j.hit) {
          setWrongs((w) => w + 1);
          setLastWrong(e.midi);
        }
      }),
    [feedbackSounds]
  );

  const perLine = width > 900 ? 4 : width > 560 ? 3 : 2;
  const lines = useMemo(() => {
    const out: { from: number; notes: StaffNote[] }[] = [];
    for (let m = 0; m < fragment.measures; m += perLine) {
      const notes: StaffNote[] = [];
      fragment.notes.forEach((n, i) => {
        if (n.measure < m || n.measure >= m + perLine) return;
        const st = states.get(i);
        const isCurrent = phase === 'play' && i === index && st !== 'miss';
        const color = isCurrent && (cfg.mode === 'tempo' || !st || st === 'late') ? COLORS.current : st ? COLORS[st] : undefined;
        const lastInMeasure = fragment.notes[i + 1]?.measure !== n.measure;
        notes.push({ keys: [n.note], duration: n.duration, color, barAfter: lastInMeasure && n.measure < Math.min(fragment.measures, m + perLine) - 1 });
      });
      out.push({ from: m, notes });
    }
    return out;
  }, [fragment, states, index, phase, perLine, cfg.mode]);

  const okCount = [...states.values()].filter((s) => s === 'ok').length;
  const target = fragment.notes[index];
  const marks = new Map<number, KeyMark>();
  if (lastWrong !== null) marks.set(lastWrong, 'bad');
  if (phase === 'play' && cfg.mode === 'wait' && target && states.get(index) === 'late') marks.set(target.midi, 'hint');

  const range = cfg.clef === 'treble' ? { low: 48, high: 91 } : { low: 28, high: 72 };

  return (
    <div class="stack">
      <div>
        <h1>{t('sight.title')}</h1>
        <p class="muted">{t('sight.lead')}</p>
      </div>
      <div class="card stack">
        <div class="sight-lines">
          {lines.map((l) => (
            <Staff
              key={l.from}
              clef={fragment.clef}
              fifths={fragment.fifths}
              timeSig={l.from === 0 ? '4/4' : undefined}
              notes={l.notes}
              final={l.from + perLine >= fragment.measures}
              scale={1.5}
              minHeight={150}
            />
          ))}
        </div>
        <div class={`feedback ${phase === 'done' ? (okCount === fragment.notes.length ? 'ok' : '') : ''}`} aria-live="polite">
          {phase === 'ready' && (
            <button class="primary" onClick={start}>
              {t('common.start')}
            </button>
          )}
          {phase === 'countin' && t('sight.countIn', { n: countIn })}
          {phase === 'play' && (lastWrong !== null ? t('sight.played', { note: midiName(lastWrong, naming) }) : t('sight.playing'))}
          {phase === 'done' && (
            <span>
              {t(cfg.mode === 'tempo' ? 'sight.resultTempo' : 'sight.result', { ok: okCount, total: fragment.notes.length })}
              {wrongs > 0 && ` · ${t('sight.wrongs', { n: wrongs })}`}
            </span>
          )}
        </div>
        <div class="row wrap" style={{ justifyContent: 'center' }}>
          <button class={phase === 'done' ? 'primary' : ''} onClick={() => reset(generate(cfg))}>
            {t('sight.new')}
          </button>
          {phase !== 'ready' && (
            <button
              onClick={() => {
                reset(fragment);
                if (cfg.mode === 'tempo') setTimeout(start, 0);
              }}
            >
              {t('sight.retry')}
            </button>
          )}
        </div>
      </div>
      <PianoKeyboard low={range.low} high={range.high} marks={marks} />
      <details class="card" open>
        <summary>{t('notes.settings')}</summary>
        <div class="form settings-grid" style={{ marginTop: '0.8rem' }}>
          <label>
            <span>{t('notes.clef')}</span>
            <Segmented<Clef>
              value={cfg.clef}
              onChange={(clef) => update({ clef })}
              options={[
                { value: 'treble', label: '𝄞 ' + t('common.treble') },
                { value: 'bass', label: '𝄢 ' + t('common.bass') }
              ]}
            />
          </label>
          <label>
            <span>
              {t('sight.level')} {cfg.level}: {t(`sight.level.${cfg.level}`)}
            </span>
            <input type="range" min={1} max={levelCount()} value={cfg.level} onInput={(e) => update({ level: Number(e.currentTarget.value) })} />
          </label>
          <label>
            <span>{cfg.keyMax === 0 ? t('sight.keyNone') : t('sight.keyMax', { n: cfg.keyMax })}</span>
            <input type="range" min={0} max={7} value={cfg.keyMax} onInput={(e) => update({ keyMax: Number(e.currentTarget.value) })} />
          </label>
          <label>
            <span>{t('sight.measures')}</span>
            <Segmented<number> value={cfg.measures} onChange={(measures) => update({ measures })} options={[2, 4, 8].map((n) => ({ value: n, label: String(n) }))} />
          </label>
          <label>
            <span>{t('sight.mode')}</span>
            <Segmented<SightConfig['mode']>
              value={cfg.mode}
              onChange={(mode) => update({ mode })}
              options={[
                { value: 'wait', label: t('sight.wait') },
                { value: 'tempo', label: t('sight.tempo') }
              ]}
            />
          </label>
          {cfg.mode === 'tempo' && (
            <label>
              <span>{t('sight.bpm', { n: cfg.bpm })}</span>
              <input type="range" min={30} max={140} step={5} value={cfg.bpm} onInput={(e) => update({ bpm: Number(e.currentTarget.value) })} />
            </label>
          )}
        </div>
      </details>
    </div>
  );
}
