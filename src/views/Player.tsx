import { useEffect, useRef, useState } from 'preact/hooks';
import { useWakeLock } from '../lib/wakelock';
import { PianoKeyboard, type KeyMark } from '../components/PianoKeyboard';
import { Segmented } from '../components/Segmented';
import { useT } from '../i18n';
import { Follower, expectedNotes, hasHandNotes, otherHand, type Hand } from '../lib/follower';
import { Accompanist, synthScheduler } from '../lib/accompanist';
import { bus } from '../lib/input/bus';
import { colorUnderCursor, createOsmd, extractMeters, extractSteps, moveCursor, type Osmd } from '../lib/osmd';
import { settings } from '../lib/settings';
import { loadScore } from '../lib/sources';
import { logSession } from '../lib/srs';
import { load, save } from '../lib/storage';
import { useStore } from '../lib/store';
import * as synth from '../lib/synth';
import { href, type ViewProps } from '../router';
import { ScorePlayback, segment, type Segment } from '../lib/playback';
import type { MeasureMeter } from '../lib/meter';
import { measureAtPoint, measureBoxes, toOsmdUnits } from '../lib/measurehit';
import { TapDetector } from '../lib/tap';
import { TempoRun } from '../lib/temporun';
import { issueMeasures } from '../components/QualityBadge';
import { findServerPiece, type ServerPiece } from '../lib/library';

const PREFS = 'doremifaaa.player';
const OK_COLOR = '#1f8a4c';
const MISS_COLOR = '#c2372f';

type Mode = 'wait' | 'tempo';

interface RunResult {
  hits: number;
  misses: number;
  wrongs: number;
  worst: { measure: number; errors: number }[];
}

interface Prefs {
  hand: Hand;
  zoom: number;
  hint: boolean;
  keys: boolean;
  speed: number;
  countIn: boolean;
  metronome: boolean;
  mode: Mode;
  accompany: boolean;
}

interface PlayOptions {
  speed?: number;
  countIn?: boolean;
  metronome?: boolean;
}

function formatTime(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function Player({ route }: ViewProps) {
  const t = useT();
  useWakeLock();
  const { feedbackSounds } = useStore(settings);
  const [source, id] = route.params;
  const [prefs, setPrefs] = useState<Prefs>({
    hand: 'both',
    zoom: 1,
    hint: false,
    keys: true,
    speed: 1,
    countIn: false,
    metronome: false,
    mode: 'wait',
    accompany: false,
    ...load<Partial<Prefs>>(PREFS, {})
  });
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [, setTick] = useState(0);
  const [flash, setFlash] = useState<'ok' | 'bad' | null>(null);
  const [loop, setLoop] = useState<{ from: number; to: number } | null>(null);
  const [loopInput, setLoopInput] = useState({ from: 1, to: 1 });
  const [lastWrong, setLastWrong] = useState<number | null>(null);
  const [server, setServer] = useState<ServerPiece | null>(null);
  const [hideQuality, setHideQuality] = useState(false);
  const [focus, setFocus] = useState(false);
  const [more, setMore] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [heard, setHeard] = useState<number[]>([]);
  const [playIndex, setPlayIndex] = useState(-1);
  const [result, setResult] = useState<RunResult | null>(null);
  const [tempoMarks, setTempoMarks] = useState<Map<number, KeyMark>>(new Map());

  useEffect(() => {
    setServer(null);
    setHideQuality(false);
    if (source === 'server') void findServerPiece(id).then(setServer);
  }, [source, id]);
  const issues = server ? issueMeasures(server) : [];
  const host = useRef<HTMLDivElement>(null);
  const scoreBox = useRef<HTMLDivElement>(null);
  const tapMeasure = useRef<(m: number) => void>(() => undefined);
  const osmd = useRef<Osmd | null>(null);
  const follower = useRef<Follower | null>(null);
  const cursorAt = useRef(0);
  const startedAt = useRef(0);
  const finishedIn = useRef(0);
  const totalMeasures = useRef(1);
  const meters = useRef<MeasureMeter[]>([]);
  const playback = useRef<ScorePlayback | null>(null);
  const run = useRef<TempoRun | null>(null);
  const rerender = () => setTick((n) => n + 1);

  const updatePrefs = (patch: Partial<Prefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    save(PREFS, next);
    return next;
  };

  const syncCursor = (target: number) => {
    const o = osmd.current;
    if (!o) return;
    moveCursor(o.cursor, cursorAt.current, target);
    cursorAt.current = target;
  };

  const redraw = (zoom = prefs.zoom) => {
    const o = osmd.current;
    if (!o) return;
    o.zoom = zoom;
    o.render();
    o.cursor.show();
    o.cursor.reset();
    cursorAt.current = 0;
    syncCursor(follower.current?.index ?? 0);
  };

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    (async () => {
      try {
        const score = await loadScore(source, id);
        if (cancelled || !host.current) return;
        setTitle(score.title);
        host.current.innerHTML = '';
        const o = await createOsmd(host.current);
        await o.load(score.content, score.title);
        if (cancelled) return;
        o.zoom = prefs.zoom;
        o.render();
        o.cursor.show();
        osmd.current = o;
        const steps = extractSteps(o.cursor);
        meters.current = extractMeters(o);
        totalMeasures.current = Math.max(1, ...steps.map((s) => s.measure + 1));
        setLoopInput({ from: 1, to: Math.min(4, totalMeasures.current) });
        follower.current = new Follower(steps, prefs.hand);
        cursorAt.current = 0;
        syncCursor(follower.current.index);
        startedAt.current = 0;
        setStatus('ready');
      } catch (e) {
        if (cancelled) return;
        setError(String((e as Error).message ?? e));
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      playback.current?.stop();
      synth.silence();
      setPlaying(false);
      setHeard([]);
      osmd.current?.clear();
      osmd.current = null;
      follower.current = null;
    };
  }, [source, id]);

  useEffect(
    () =>
      bus.onNote((e) => {
        const f = follower.current;
        const o = osmd.current;
        if (e.type !== 'on' || !f || !o) return;
        const r = run.current;
        if (r && playback.current?.playing) {
          const ev = r.judge.noteOn(e.midi, playback.current.elapsed());
          if (ev.kind === 'ignored') return;
          if (ev.kind === 'hit') {
            if (ev.complete && cursorAt.current === ev.step) colorUnderCursor(o.cursor, OK_COLOR);
            setFlash('ok');
          } else {
            setFlash('bad');
            if (feedbackSounds) synth.cue('bad');
          }
          setTempoMarks(new Map([[e.midi, ev.kind === 'hit' ? 'ok' : 'bad']]));
          rerender();
          return;
        }
        if (playback.current?.playing) return;
        if (startedAt.current === 0) startedAt.current = performance.now();
        const ev = f.noteOn(e.midi);
        if (ev.kind === 'advance' || ev.kind === 'loop' || ev.kind === 'done') {
          if (prefs.accompany) new Accompanist(f.steps, f.hand, prefs.speed, synthScheduler, meters.current).follow(ev, f.bounds());
          colorUnderCursor(o.cursor, OK_COLOR);
          setLastWrong(null);
          setFlash('ok');
          if (ev.kind === 'done') {
            finishedIn.current = performance.now() - startedAt.current;
            o.cursor.hide();
            const playable = f.steps.filter((s) => expectedNotes(s, f.hand).length > 0).length;
            logSession({ mode: 'score', at: Date.now(), total: playable, correct: Math.max(0, playable - f.wrongTotal), avgMs: 0 });
          } else syncCursor(ev.to);
        } else if (ev.kind === 'wrong') {
          setLastWrong(ev.midi);
          setFlash('bad');
          if (feedbackSounds) synth.cue('bad');
        }
        rerender();
      }),
    [feedbackSounds, prefs.accompany, prefs.speed]
  );

  useEffect(() => {
    if (!focus) return;
    const root = document.documentElement;
    root.classList.add('focus-score');
    let wasFull = false;
    const onChange = () => {
      if (document.fullscreenElement) wasFull = true;
      else if (wasFull) setFocus(false);
    };
    document.addEventListener('fullscreenchange', onChange);
    if (!document.fullscreenElement) void root.requestFullscreen?.()?.catch(() => undefined);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      root.classList.remove('focus-score');
      if (document.fullscreenElement === root) void document.exitFullscreen?.()?.catch(() => undefined);
    };
  }, [focus]);

  useEffect(() => {
    if (status !== 'ready' || !host.current) return;
    let timer = 0;
    const reveal = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => osmd.current?.cursor.cursorElement?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(host.current);
    reveal();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [status, focus, prefs.keys]);

  useEffect(() => {
    const el = scoreBox.current;
    if (status !== 'ready' || !el) return;
    const tap = new TapDetector();
    const onDown = (e: PointerEvent) => e.button === 0 && tap.down(e.pointerId, e.clientX, e.clientY, e.timeStamp, e.isPrimary);
    const onCancel = (e: PointerEvent) => tap.cancel(e.pointerId);
    const onUp = (e: PointerEvent) => {
      if (!tap.up(e.pointerId, e.clientX, e.clientY, e.timeStamp)) return;
      if ((e.target as Element | null)?.closest('a, button')) return;
      const o = osmd.current;
      const svg = host.current?.querySelector('svg');
      if (!o || !svg) return;
      const p = toOsmdUnits(svg, o.zoom, e.clientX, e.clientY);
      const measure = measureAtPoint(measureBoxes(o), p.x, p.y);
      if (measure !== null) tapMeasure.current(measure);
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onCancel);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancel);
    };
  }, [status]);

  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 220);
    return () => clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (tempoMarks.size === 0) return;
    const timer = setTimeout(() => setTempoMarks(new Map()), 250);
    return () => clearTimeout(timer);
  }, [tempoMarks]);

  const f = follower.current;

  const stopPlayback = () => {
    const index = playback.current?.stop() ?? -1;
    synth.silence();
    run.current = null;
    setResult(null);
    setPlaying(false);
    setHeard([]);
    setPlayIndex(-1);
    return index;
  };

  const pausePlayback = () => {
    if (run.current) {
      stopPlayback();
      syncCursor(follower.current?.index ?? 0);
      rerender();
      return;
    }
    const index = stopPlayback();
    if (f && index >= 0) syncCursor(f.seek(index));
    rerender();
  };

  const tempoStep = (index: number) => {
    const r = run.current;
    const pb = playback.current;
    if (!r || !pb || index === r.lastStep) return;
    const elapsed = pb.elapsed();
    r.judge.advance(elapsed);
    paintVerdict(r, r.lastStep, elapsed);
    r.lastStep = index;
  };

  const paintVerdict = (r: TempoRun, step: number, elapsed: number) => {
    const o = osmd.current;
    if (!o || step < 0 || cursorAt.current !== step) return;
    const verdict = r.judge.verdict(step, elapsed);
    if (verdict) colorUnderCursor(o.cursor, verdict === 'ok' ? OK_COLOR : MISS_COLOR);
  };

  const finishRun = (completed: boolean) => {
    const r = run.current;
    const pb = playback.current;
    if (!r || !pb) return;
    const elapsed = pb.elapsed();
    r.judge.advance(completed ? Infinity : elapsed);
    paintVerdict(r, r.lastStep, completed ? Infinity : elapsed);
    stopPlayback();
    syncCursor(follower.current?.index ?? 0);
    const { hits, misses, wrongs } = r.judge;
    if (r.judge.judged + wrongs > 0) {
      setResult({ hits, misses, wrongs, worst: r.judge.worstMeasures() });
      logSession({ mode: 'score-tempo', at: Date.now(), total: r.judge.judged, correct: hits, avgMs: 0 });
    }
    rerender();
  };

  const makePlayback = () =>
    new ScorePlayback({
      step: (index, notes) => {
        tempoStep(index);
        syncCursor(index);
        setPlayIndex(index);
        setHeard(notes);
      },
      finished: () => {
        if (run.current) return finishRun(true);
        setPlaying(false);
        setHeard([]);
        syncCursor(follower.current?.index ?? 0);
      }
    });

  const startRun = () => {
    if (!f) return;
    if (f.done) restart();
    stopPlayback();
    const { from, to } = f.bounds();
    const start = f.loop ? from : Math.max(from, Math.min(f.index, to - 1));
    const r = new TempoRun({
      steps: f.steps,
      from: start,
      to,
      hand: f.hand,
      speed: prefs.speed,
      meters: meters.current,
      metronome: prefs.metronome,
      loop: !!f.loop,
      accompany: prefs.accompany
    });
    playback.current ??= makePlayback();
    run.current = r;
    playback.current.play(r.first, r.again ? () => r.again as Segment : null);
    setPlaying(playback.current.playing);
    if (!playback.current.playing) run.current = null;
    rerender();
  };

  const startPlayback = ({ speed = prefs.speed, countIn = prefs.countIn, metronome = prefs.metronome }: PlayOptions = {}) => {
    if (!f) return;
    if (f.done) restart();
    const { from, to } = f.bounds();
    const start = Math.max(from, Math.min(f.index, to - 1));
    const hand = f.hand;
    synth.silence();
    playback.current ??= makePlayback();
    const options = { meters: meters.current, metronome };
    playback.current.play(segment(f.steps, start, to, hand, speed, { ...options, countIn }), f.loop ? () => segment(f.steps, from, to, hand, speed, options) : null);
    setPlaying(playback.current.playing);
  };

  const tempo = prefs.mode === 'tempo';

  const togglePlayback = () => {
    if (tempo) return playing ? finishRun(false) : startRun();
    return playing ? pausePlayback() : startPlayback();
  };

  const changeMode = (mode: Mode) => {
    if (mode === prefs.mode) return;
    stopPlayback();
    if (f) syncCursor(f.index);
    updatePrefs({ mode });
    rerender();
  };

  const changeSpeed = (speed: number) => {
    updatePrefs({ speed });
    if (!playing) return;
    if (run.current) return pausePlayback();
    pausePlayback();
    startPlayback({ speed, countIn: false });
  };

  const changeMetronome = (metronome: boolean) => {
    updatePrefs({ metronome });
    if (!playing) return;
    if (run.current) return pausePlayback();
    pausePlayback();
    startPlayback({ metronome, countIn: false });
  };

  const changeAccompany = (accompany: boolean) => {
    updatePrefs({ accompany });
    if (run.current && playing) return pausePlayback();
    if (!accompany) synth.silence();
  };

  const accompanied = otherHand(prefs.hand);
  const canAccompany = !!f && accompanied !== null && hasHandNotes(f.steps, accompanied);

  const restart = () => {
    if (!f) return;
    stopPlayback();
    f.restart();
    startedAt.current = 0;
    setLastWrong(null);
    redraw();
    rerender();
  };

  const applyLoop = (next: { from: number; to: number } | null) => {
    if (!f) return;
    stopPlayback();
    setLoop(next);
    f.setLoop(next ? { from: next.from - 1, to: next.to - 1 } : null);
    startedAt.current = 0;
    setLastWrong(null);
    redraw();
    rerender();
  };

  tapMeasure.current = (measure: number) => {
    if (!f) return;
    const wasPlaying = playing && !run.current;
    const hadLoop = f.loop;
    const index = f.seekMeasure(measure);
    if (index < 0) return;
    if (playing) stopPlayback();
    else synth.silence();
    if (hadLoop && !f.loop) setLoop(null);
    redrawFrom(index);
    setLastWrong(null);
    if (wasPlaying) startPlayback({ countIn: false });
    rerender();
  };

  const redrawFrom = (index: number) => {
    const o = osmd.current;
    if (!o) return;
    if (index < cursorAt.current) return redraw();
    o.cursor.show();
    syncCursor(index);
  };

  const shownResult = tempo ? result : null;
  const errorCount = run.current ? run.current.judge.wrongs + run.current.judge.misses : shownResult ? shownResult.wrongs + shownResult.misses : tempo ? 0 : (f?.wrongTotal ?? 0);
  const shownMeasure = (playing ? f?.steps[playIndex]?.measure : undefined) ?? f?.measure ?? 0;

  const marks = new Map<number, KeyMark>();
  const running = run.current !== null;
  const hinted = running && prefs.hint && f ? expectedNotes(f.steps[playIndex], f.hand) : [];
  if (running) {
    heard.forEach((m) => marks.set(m, 'play'));
    hinted.forEach((m) => marks.set(m, 'hint'));
    tempoMarks.forEach((kind, m) => marks.set(m, kind));
  } else if (playing) heard.forEach((m) => marks.set(m, 'play'));
  else if (f) {
    if (prefs.hint) f.expected.forEach((m) => marks.set(m, 'hint'));
    f.got.forEach((m) => marks.set(m, 'ok'));
  }
  if (lastWrong !== null && !playing) marks.set(lastWrong, 'bad');

  const zoomBy = (delta: number) => {
    if (playing) pausePlayback();
    redraw(updatePrefs({ zoom: Math.min(2, Math.max(0.5, +(prefs.zoom + delta).toFixed(2))) }).zoom);
  };
  const zoomButtons = (
    <div class="row" role="group" aria-label={t('player.zoom')}>
      <button class="ghost" onClick={() => zoomBy(-0.1)}>
        A−
      </button>
      <button class="ghost" onClick={() => zoomBy(0.1)}>
        A+
      </button>
    </div>
  );
  const playKey = tempo ? (playing ? 'player.runStop' : 'player.runStart') : playing ? 'player.pause' : 'player.play';
  const playButton = (label: boolean) => (
    <button class="primary" onClick={togglePlayback} aria-label={t(playKey)} title={t(playKey)}>
      {playing ? (tempo ? '⏹' : '⏸') : '▶'}
      {label && ` ${t(playKey)}`}
    </button>
  );
  const keysToggle = (label: boolean) => (
    <button
      class={prefs.keys ? 'selected' : 'ghost'}
      aria-pressed={prefs.keys}
      aria-label={t('player.keyboard')}
      title={t('player.keyboard')}
      onClick={() => updatePrefs({ keys: !prefs.keys })}
    >
      🎹{label && ` ${t('player.keyboard')}`}
    </button>
  );

  return (
    <div class="stack player">
      {focus && (
        <div class="focus-bar row spread">
          <button class="ghost" onClick={() => setFocus(false)} aria-label={t('player.focusExit')} title={t('player.focusExit')}>
            ✕
          </button>
          {f && status === 'ready' && (
            <span class="badge" title={t('player.measure', { n: shownMeasure + 1, total: totalMeasures.current })}>
              {shownMeasure + 1}/{totalMeasures.current}
            </span>
          )}
          <div class="row">
            {playButton(false)}
            {zoomButtons}
            <button class="ghost" onClick={restart} aria-label={t('player.restart')} title={t('player.restart')}>
              ⏮
            </button>
            {keysToggle(false)}
          </div>
        </div>
      )}
      <div class="row spread wrap player-head">
        <div>
          <a href={href('library')} class="small">
            ← {t('nav.library')}
          </a>
          <h1 style={{ margin: 0 }}>{title || t('nav.score')}</h1>
        </div>
        {f && status === 'ready' && (
          <div class="row wrap">
            <span class="badge">{t('player.measure', { n: shownMeasure + 1, total: totalMeasures.current })}</span>
            <span class="badge">{t('player.wrongs', { n: errorCount })}</span>
            <button class="ghost small" onClick={() => setFocus(true)}>
              ⛶ {t('player.focus')}
            </button>
          </div>
        )}
      </div>

      {issues.length > 0 && !hideQuality && server?.quality && (
        <div class="card notice row spread wrap">
          <span class="small">
            {t(server.scoreOrigin === 'omr' ? 'omr.noticeConverted' : 'omr.notice', { n: issues.length, total: server.quality.measures, list: issues.slice(0, 8).join(', ') })}
          </span>
          <span class="row wrap">
            {server.editable && (
              <a class="button small" href={href('edit', server.id)}>
                ✎ {t('editor.open')}
              </a>
            )}
            <button class="ghost small" onClick={() => setHideQuality(true)}>
              {t('omr.dismiss')}
            </button>
          </span>
        </div>
      )}

      <div class="card toolbar row wrap">
        <Segmented<Hand>
          label={t('player.hands')}
          value={prefs.hand}
          onChange={(hand) => {
            if (playing) pausePlayback();
            synth.silence();
            updatePrefs({ hand });
            if (f) syncCursor(f.setHand(hand));
            rerender();
          }}
          options={[
            { value: 'both', label: t('player.both') },
            { value: 'right', label: t('player.right') },
            { value: 'left', label: t('player.left') }
          ]}
        />
        {canAccompany && (
          <label class="row small">
            <input type="checkbox" checked={prefs.accompany} onChange={(e) => changeAccompany(e.currentTarget.checked)} />
            {t('player.accompany')}
          </label>
        )}
        <Segmented<Mode>
          label={t('player.mode')}
          value={prefs.mode}
          onChange={changeMode}
          options={[
            { value: 'wait', label: t('player.modeWait') },
            { value: 'tempo', label: t('player.modeTempo') }
          ]}
        />
        {playButton(true)}
        <Segmented<number> label={t('player.speed')} value={prefs.speed} onChange={changeSpeed} options={[0.5, 0.75, 1].map((v) => ({ value: v, label: `${v * 100} %` }))} />
        {zoomButtons}
        <button onClick={restart}>⏮ {t('player.restart')}</button>
        {keysToggle(true)}
        <button class="ghost toolbar-more" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? t('player.less') : t('player.more')}
        </button>
        <div class={`row wrap toolbar-extra ${more ? 'open' : ''}`}>
          <label class="row small">
            <input type="checkbox" checked={prefs.hint} onChange={(e) => updatePrefs({ hint: e.currentTarget.checked })} />
            {t('player.hint')}
          </label>
          <label class="row small">
            <input type="checkbox" checked={prefs.countIn} onChange={(e) => updatePrefs({ countIn: e.currentTarget.checked })} />
            {t('player.countIn')}
          </label>
          <label class="row small">
            <input type="checkbox" checked={prefs.metronome} onChange={(e) => changeMetronome(e.currentTarget.checked)} />
            {t('player.metronome')}
          </label>
          <div class="row small wrap">
            <span>{t('player.loop')}:</span>
            <input
              type="number"
              min={1}
              max={totalMeasures.current}
              value={loopInput.from}
              style={{ width: '4.5rem' }}
              onChange={(e) => setLoopInput({ ...loopInput, from: Number(e.currentTarget.value) })}
            />
            <span>{t('player.loopTo')}</span>
            <input
              type="number"
              min={loopInput.from}
              max={totalMeasures.current}
              value={loopInput.to}
              style={{ width: '4.5rem' }}
              onChange={(e) => setLoopInput({ ...loopInput, to: Number(e.currentTarget.value) })}
            />
            <button onClick={() => applyLoop({ from: Math.max(1, loopInput.from), to: Math.max(loopInput.from, loopInput.to) })}>↻</button>
            {loop && <button onClick={() => applyLoop(null)}>{t('player.loopOff')}</button>}
          </div>
        </div>
      </div>

      {status === 'loading' && <div class="card empty">{t('player.loading')}</div>}
      {status === 'error' && (
        <div class="card empty">
          <p>{error === 'not-found' ? t('player.notFound') : t('player.error')}</p>
          {error !== 'not-found' && <p class="small muted">{error}</p>}
        </div>
      )}
      {shownResult && (
        <div class="card stack">
          <div class={`feedback ${shownResult.misses + shownResult.wrongs === 0 ? 'ok' : ''}`}>
            {t('player.tempoResult', { ok: shownResult.hits, total: shownResult.hits + shownResult.misses })} · {t('player.tempoWrong', { n: shownResult.wrongs })}
          </div>
          {shownResult.worst.length > 0 && (
            <div>
              <h3>{t('player.worst')}</h3>
              <div class="row wrap">
                {shownResult.worst.map((w) => (
                  <button key={w.measure} onClick={() => applyLoop({ from: w.measure + 1, to: w.measure + 1 })}>
                    {t('player.practise', { n: w.measure + 1 })} · {w.errors}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {f?.done && !tempo && (
        <div class="card stack">
          <div class="feedback ok">{t('player.done', { n: f.wrongTotal, time: formatTime(finishedIn.current) })}</div>
          {f.worstMeasures().length > 0 && (
            <div>
              <h3>{t('player.worst')}</h3>
              <div class="row wrap">
                {f.worstMeasures().map((w) => (
                  <button key={w.measure} onClick={() => applyLoop({ from: w.measure + 1, to: w.measure + 1 })}>
                    {t('player.practise', { n: w.measure + 1 })} · {w.errors}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <div ref={scoreBox} class={`score paper ${flash ? `flash-${flash}` : ''}`} hidden={status === 'error'}>
        <div ref={host} />
      </div>
      {prefs.keys && (
        <div class="player-keys">
          <PianoKeyboard low={36} high={96} marks={marks} follow={running ? hinted : playing ? heard : f?.expected} />
        </div>
      )}
    </div>
  );
}
