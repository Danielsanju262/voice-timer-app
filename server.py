"""
Focus Keep: Local Web Server + Fast Natural Human Neural TTS (edge-tts)
Serves the local web app on http://localhost:8765 with a persistent
asyncio loop and LRU audio cache so announcements play with zero lag.
"""

import asyncio
import atexit
import base64
import ctypes
import datetime
import hashlib
import http.server
import io
import json
import os
import queue
import re
import socketserver
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from collections import OrderedDict, deque
from pathlib import Path

try:
    import numpy as _np
except ImportError:
    _np = None

try:
    import sounddevice as _sd
except ImportError:
    _sd = None

edge_tts = None
_FasterWhisperModel = None
_get_silero_vad_model = None

try:
    import soundfile as _sf
except ImportError:
    _sf = None

try:
    import requests as _requests
except ImportError:
    _requests = None

_KokoroTTS = None

try:
    import comtypes as _comtypes
    from pycaw.pycaw import AudioUtilities as _AudioUtilities
except ImportError:
    _comtypes = None
    _AudioUtilities = None

def _module_available(name: str) -> bool:
    try:
        import importlib.util
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False


def _ensure_edge_tts():
    global edge_tts
    if edge_tts is None:
        try:
            import edge_tts as _m
            edge_tts = _m
        except Exception:
            pass
    return edge_tts


def _ensure_kokoro():
    global _KokoroTTS
    if _KokoroTTS is None:
        try:
            from kokoro_onnx import Kokoro as _K
            _KokoroTTS = _K
        except Exception:
            pass
    return _KokoroTTS


def _ensure_whisper():
    global _FasterWhisperModel, _get_silero_vad_model
    if _FasterWhisperModel is None:
        try:
            from faster_whisper import WhisperModel as _W
            from faster_whisper.vad import get_vad_model as _V
            _FasterWhisperModel = _W
            _get_silero_vad_model = _V
        except Exception:
            pass
    return _FasterWhisperModel


HOST = "127.0.0.1"
PORT = int(os.environ.get("FOCUSKEEP_PORT", "8765"))
APP_DIR = Path(__file__).resolve().parent
TTS_DISK_CACHE_DIR = APP_DIR / "tts_cache"
TTS_DISK_CACHE_DIR.mkdir(exist_ok=True)
TTS_INDEX_FILE = APP_DIR / "tts_index.json"
TTS_INDEX_LOCK = threading.Lock()
LEARNED_FILE = APP_DIR / "learned_commands.json"
LEARNED_LOCK = threading.Lock()

DEFAULT_VOICE = "en-US-AvaMultilingualNeural"
ALLOWED_VOICES = {
    "en-US-AvaMultilingualNeural",
}

# In-memory LRU cache for synthesized MP3 clips (backed by permanent disk cache in tts_cache/)
TTS_CACHE: OrderedDict[str, bytes] = OrderedDict()
TTS_CACHE_LOCK = threading.Lock()
MAX_CACHE_ITEMS = 256

# Lazy-loaded free local Whisper model (only loaded if faster-whisper is installed and used)
_WHISPER_MODEL = None
_WHISPER_LOCK = threading.Lock()

# Persistent background asyncio event loop (avoids per-request loop startup overhead)
_BG_LOOP = asyncio.new_event_loop()


def _run_bg_loop():
    asyncio.set_event_loop(_BG_LOOP)
    _BG_LOOP.run_forever()


_BG_THREAD = threading.Thread(target=_run_bg_loop, daemon=True)
_BG_THREAD.start()


# =========================================================================
# Smooth Windows System-Wide Audio Ducker (pycaw, dedicated COM thread)
# =========================================================================
class WindowsAudioDucker:
    """Smoothly lowers all other Windows apps/tabs while Jerry speaks or listens,
    leaving python.exe (Jerry's own voice) at 100%, with guaranteed auto-restore."""

    def __init__(self, duck_ratio: float = 0.18):
        self.duck_ratio = max(0.05, min(0.5, float(duck_ratio)))
        self.my_pid = os.getpid()
        self._cmd_q: queue.Queue = queue.Queue()
        self._reasons: set[str] = set()
        self._is_ducked = False
        self._saved_vols: dict[int, float] = {}
        self._last_duck_ts = 0.0
        self._pending_restore_at = 0.0
        self._enabled = _comtypes is not None and _AudioUtilities is not None
        if self._enabled:
            self._thread = threading.Thread(target=self._worker, daemon=True)
            self._thread.start()

    def duck(self, reason: str = "speaking"):
        if not self._enabled:
            return
        self._cmd_q.put(("duck", str(reason or "speaking")))

    def unduck(self, reason: str = "speaking"):
        if not self._enabled:
            return
        self._cmd_q.put(("unduck", str(reason or "speaking")))

    def restore_now(self):
        if not self._enabled:
            return
        done = threading.Event()
        self._cmd_q.put(("restore_now", done))
        done.wait(timeout=1.5)

    def _get_other_sessions(self):
        result = []
        try:
            sessions = _AudioUtilities.GetAllSessions()
            for sess in sessions:
                proc = getattr(sess, "Process", None)
                if not proc:
                    continue
                pid = proc.pid
                if pid == self.my_pid:
                    continue
                vol = getattr(sess, "SimpleAudioVolume", None)
                if vol is None:
                    continue
                result.append((pid, vol))
        except Exception:
            pass
        return result

    def _apply_duck(self):
        sessions = self._get_other_sessions()
        if not sessions:
            self._is_ducked = True
            return
        # Record original volumes for any session not yet saved
        for pid, vol in sessions:
            if pid not in self._saved_vols:
                try:
                    cur = float(vol.GetMasterVolume())
                    # Safeguard: if a previous crash/restart left an app stuck at ~18% ducked volume, restore to 100%
                    self._saved_vols[pid] = 1.0 if cur <= 0.22 else cur
                except Exception:
                    pass
        # Smooth ramp down over ~150ms (5 steps x 30ms)
        steps = 5
        for step in range(1, steps + 1):
            frac = step / steps
            for pid, vol in sessions:
                orig = self._saved_vols.get(pid)
                if orig is None:
                    continue
                target = orig * (1.0 - (1.0 - self.duck_ratio) * frac)
                try:
                    vol.SetMasterVolume(max(0.0, min(1.0, target)), None)
                except Exception:
                    pass
            time.sleep(0.03)
        self._is_ducked = True

    def _apply_restore(self, immediate: bool = False):
        if not self._saved_vols:
            self._is_ducked = False
            return
        sessions = self._get_other_sessions()
        if immediate:
            for pid, vol in sessions:
                orig = self._saved_vols.get(pid)
                if orig is not None:
                    try:
                        vol.SetMasterVolume(max(0.0, min(1.0, orig)), None)
                    except Exception:
                        pass
        else:
            # Smooth ramp back up over ~240ms (6 steps x 40ms)
            steps = 6
            for step in range(1, steps + 1):
                frac = step / steps
                for pid, vol in sessions:
                    orig = self._saved_vols.get(pid)
                    if orig is None:
                        continue
                    target = orig * (self.duck_ratio + (1.0 - self.duck_ratio) * frac)
                    try:
                        vol.SetMasterVolume(max(0.0, min(1.0, target)), None)
                    except Exception:
                        pass
                time.sleep(0.04)
        self._saved_vols.clear()
        self._is_ducked = False

    def _worker(self):
        try:
            _comtypes.CoInitialize()
        except Exception:
            return
        try:
            while True:
                timeout = 0.08 if (self._pending_restore_at > 0 or self._is_ducked) else 1.0
                try:
                    cmd, arg = self._cmd_q.get(timeout=timeout)
                except queue.Empty:
                    now = time.monotonic()
                    # Grace-window restore completed
                    if self._pending_restore_at > 0 and now >= self._pending_restore_at:
                        self._pending_restore_at = 0.0
                        if not self._reasons and self._is_ducked:
                            self._apply_restore(immediate=False)
                    # Failsafe 25s watchdog in case browser closed while ducked
                    elif self._is_ducked and self._last_duck_ts > 0 and (now - self._last_duck_ts) > 25.0:
                        self._reasons.clear()
                        self._pending_restore_at = 0.0
                        self._apply_restore(immediate=False)
                    continue

                if cmd == "duck":
                    self._reasons.add(arg)
                    self._last_duck_ts = time.monotonic()
                    self._pending_restore_at = 0.0
                    if not self._is_ducked:
                        self._apply_duck()
                elif cmd == "unduck":
                    self._reasons.discard(arg)
                    if not self._reasons and self._is_ducked:
                        # 180ms grace window so speaking -> listening never bounces volume
                        self._pending_restore_at = time.monotonic() + 0.18
                elif cmd == "restore_now":
                    self._reasons.clear()
                    self._pending_restore_at = 0.0
                    self._apply_restore(immediate=True)
                    if isinstance(arg, threading.Event):
                        arg.set()
        finally:
            try:
                self._apply_restore(immediate=True)
                _comtypes.CoUninitialize()
            except Exception:
                pass


class WindowsServerAudioPlayer:
    """Plays MP3 files directly in python.exe's Windows audio session via winmm MCI
    so Jerry speaks at 100% clarity while all browser tabs & other apps are ducked."""

    def __init__(self):
        self._lock = threading.Lock()
        self._play_lock = threading.Lock()
        self._gen = 0
        self._counter = 0
        self._last_audio_ended_at = 0.0
        self._winmm = getattr(ctypes, "windll", None)
        self._mci = self._winmm.winmm.mciSendStringW if self._winmm is not None else None

    def _resolve_output_device(self):
        if _sd is None:
            return None
        try:
            try:
                default_out = _sd.default.device[1]
            except Exception:
                default_out = _sd.default.device
            devices = _sd.query_devices()
            bad_tokens = ("virtual", "hands-free", "bthhfenum", "mci")
            if default_out is not None and 0 <= int(default_out) < len(devices):
                def_name = str(devices[int(default_out)].get("name", "")).lower()
                if not any(tok in def_name for tok in bad_tokens):
                    return None  # Default output is already a real stereo speaker/headphone
            # Prefer Bluetooth Stereo Headphones if connected, else Realtek Speakers
            for prefer in ("headphones", "speakers"):
                for idx, dev in enumerate(devices):
                    if dev.get("max_output_channels", 0) <= 0:
                        continue
                    name_l = str(dev.get("name", "")).lower()
                    if any(tok in name_l for tok in bad_tokens):
                        continue
                    if prefer in name_l:
                        return idx
        except Exception:
            pass
        return None

    def _wake_bluetooth_audio_if_idle(self, out_dev=None):
        """Bluetooth headsets on Windows sleep after ~2-3s of silence and take 400-600ms to wake up,
        which clips the first syllable of Jerry's voice. Playing 550ms of inaudible (-75 dB) PCM
        right before playback starts wakes the Bluetooth DAC cleanly with zero audible click."""
        if _sd is None or _np is None:
            return
        if time.time() - self._last_audio_ended_at < 2.5:
            return
        try:
            sr = 24000
            n = int(sr * 0.55)
            # Ultra-quiet inaudible 30Hz sine (-75 dB) so Windows/Bluetooth treats the stream as active
            t = _np.arange(n, dtype=_np.float32) / sr
            wake_pcm = (0.00018 * _np.sin(2.0 * _np.pi * 30.0 * t)).astype(_np.float32)
            _sd.play(wake_pcm, samplerate=sr, device=out_dev, blocking=True)
        except Exception:
            pass

    def _decode_mp3_pcm(self, mp3_path: Path):
        if _ensure_av() is None:
            raise RuntimeError("PyAV is not installed")
        container = _av.open(str(mp3_path))
        try:
            stream = container.streams.audio[0]
            sr = int(stream.rate or 24000)
            chunks = []
            for frame in container.decode(audio=0):
                arr = frame.to_ndarray()
                # Convert planar (channels, samples) to (samples, channels) float32
                if arr.ndim == 2:
                    arr = arr.T
                if arr.dtype == _np.int16:
                    arr = arr.astype(_np.float32) / 32768.0
                elif arr.dtype == _np.int32:
                    arr = arr.astype(_np.float32) / 2147483648.0
                else:
                    arr = arr.astype(_np.float32)
                chunks.append(arr)
            if not chunks:
                return _np.zeros((0, 1), dtype=_np.float32), sr
            pcm = _np.concatenate(chunks, axis=0)
            if pcm.ndim == 2 and pcm.shape[1] == 1:
                pcm = pcm[:, 0]
            return pcm, sr
        finally:
            container.close()

    def _send(self, cmd: str) -> tuple[int, str]:
        if self._mci is None:
            return -1, ""
        buf = ctypes.create_unicode_buffer(256)
        err = self._mci(cmd, buf, 255, 0)
        return err, buf.value

    def stop(self):
        with self._lock:
            self._gen += 1

    def play_mp3_file(self, mp3_path: Path) -> bool:
        """Plays mp3 or wav file synchronously; returns True if completed, False if cancelled.
        Uses sounddevice (PyAV/soundfile) on the real stereo output device so Bluetooth headphones
        never go silent, with winmm MCI only as last-resort fallback.
        Serialized via _play_lock + generation counter so two clips can NEVER overlap."""
        if not mp3_path.exists():
            raise RuntimeError("Audio file not found")

        is_wav = mp3_path.suffix.lower() == ".wav"
        use_sd = _sd is not None and _np is not None and (
            (is_wav and _sf is not None) or (not is_wav and _ensure_av() is not None)
        )
        if not use_sd and self._mci is None:
            raise RuntimeError("Audio playback unavailable (install sounddevice + av/soundfile)")

        # Cancel any currently playing clip and claim a unique generation
        with self._lock:
            self._gen += 1
            my_gen = self._gen
            self._counter += 1
            alias = f"fk_tts_{self._counter}"

        # Wait for the previous playback thread to stop & close cleanly
        with self._play_lock:
            if self._gen != my_gen:
                return False

            out_dev = self._resolve_output_device() if use_sd else None
            self._wake_bluetooth_audio_if_idle(out_dev)
            if self._gen != my_gen:
                return False

            if use_sd:
                try:
                    if is_wav:
                        data, sr = _sf.read(str(mp3_path), dtype="float32")
                    else:
                        data, sr = self._decode_mp3_pcm(mp3_path)
                    _sd.play(data, samplerate=sr, device=out_dev, blocking=False)
                    dur = len(data) / float(sr) if sr > 0 else 0.0
                    end_at = time.monotonic() + dur
                    while self._gen == my_gen and time.monotonic() < end_at:
                        time.sleep(0.03)
                    if self._gen != my_gen:
                        _sd.stop()
                        return False
                    return True
                finally:
                    self._last_audio_ended_at = time.time()

            path_str = str(mp3_path.resolve()).replace('"', "")
            err, _ = self._send(f'open "{path_str}" type mpegvideo alias {alias}')
            if err != 0:
                raise RuntimeError(f"MCI open failed (code {err})")

            try:
                err, _ = self._send(f"play {alias}")
                if err != 0:
                    raise RuntimeError(f"MCI play failed (code {err})")

                # Poll until playback ends or a newer generation/stop arrives
                while self._gen == my_gen:
                    err, mode = self._send(f"status {alias} mode")
                    if err != 0 or mode.strip().lower() != "playing":
                        break
                    time.sleep(0.03)
                return self._gen == my_gen
            finally:
                self._last_audio_ended_at = time.time()
                self._send(f"stop {alias}")
                self._send(f"close {alias}")


AUDIO_DUCKER = WindowsAudioDucker(duck_ratio=0.18)
SERVER_AUDIO_PLAYER = WindowsServerAudioPlayer()
atexit.register(AUDIO_DUCKER.restore_now)


async def _synthesize_edge_tts(text: str, voice: str, rate: str, pitch: str) -> bytes:
    if _ensure_edge_tts() is None:
        raise RuntimeError("edge-tts is not installed")
    communicate = edge_tts.Communicate(text=text, voice=voice, rate=rate, pitch=pitch)
    chunks = []
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            chunks.append(chunk["data"])
    return b"".join(chunks)


def _sanitize_pitch(pitch: str) -> str:
    p = (pitch or "+0Hz").strip()
    if re.fullmatch(r"[+-]\d{1,2}Hz", p):
        return p
    return "+0Hz"


def _record_tts_index(text: str):
    clean = (text or "").strip()
    if not clean or len(clean) > 220:
        return
    with TTS_INDEX_LOCK:
        idx = {}
        if TTS_INDEX_FILE.exists():
            try:
                idx = json.loads(TTS_INDEX_FILE.read_text(encoding="utf-8"))
                if not isinstance(idx, dict):
                    idx = {}
            except Exception:
                idx = {}
        entry = idx.get(clean) or {"hits": 0, "last": 0}
        entry["hits"] = int(entry.get("hits", 0)) + 1
        entry["last"] = int(time.time())
        idx[clean] = entry
        # Cap index size to top 500 phrases
        if len(idx) > 500:
            sorted_items = sorted(idx.items(), key=lambda kv: (kv[1].get("hits", 0), kv[1].get("last", 0)), reverse=True)
            idx = dict(sorted_items[:400])
        try:
            TTS_INDEX_FILE.write_text(json.dumps(idx, indent=2), encoding="utf-8")
        except Exception:
            pass


def _get_top_tts_phrases(limit: int = 40) -> list[str]:
    with TTS_INDEX_LOCK:
        if not TTS_INDEX_FILE.exists():
            return list(CORE_AVA_PHRASES[:limit])
        try:
            idx = json.loads(TTS_INDEX_FILE.read_text(encoding="utf-8"))
            if not isinstance(idx, dict):
                return list(CORE_AVA_PHRASES[:limit])
            ranked = sorted(idx.items(), key=lambda kv: (kv[1].get("hits", 0), kv[1].get("last", 0)), reverse=True)
            return [k for k, _ in ranked[:limit]]
        except Exception:
            return list(CORE_AVA_PHRASES[:limit])


def _normalize_phrase(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", (text or "").lower())).strip()


DEFAULT_LEARNED_SEED = {
    "exact": {
        "pause": {"action": "pause", "params": {}, "hits": 1},
        "pause timer": {"action": "pause", "params": {}, "hits": 1},
        "pause the timer": {"action": "pause", "params": {}, "hits": 1},
        "hold on": {"action": "pause", "params": {}, "hits": 1},
        "take a break": {"action": "pause", "params": {}, "hits": 1},
        "freeze": {"action": "pause", "params": {}, "hits": 1},
        "resume": {"action": "continue", "params": {}, "hits": 1},
        "continue": {"action": "continue", "params": {}, "hits": 1},
        "unpause": {"action": "continue", "params": {}, "hits": 1},
        "resume timer": {"action": "continue", "params": {}, "hits": 1},
        "continue the timer": {"action": "continue", "params": {}, "hits": 1},
        "back to work": {"action": "continue", "params": {}, "hits": 1},
        "end timer": {"action": "end", "params": {}, "hits": 1},
        "stop timer": {"action": "end", "params": {}, "hits": 1},
        "end session": {"action": "end", "params": {}, "hits": 1},
        "stop the session": {"action": "end", "params": {}, "hits": 1},
        "im done": {"action": "complete_current", "params": {}, "hits": 1},
        "i am done": {"action": "complete_current", "params": {}, "hits": 1},
        "finished this task": {"action": "complete_current", "params": {}, "hits": 1},
        "mark this done": {"action": "complete_current", "params": {}, "hits": 1},
        "complete current task": {"action": "complete_current", "params": {}, "hits": 1},
        "done with this": {"action": "complete_current", "params": {}, "hits": 1},
        "complete all tasks": {"action": "complete_all", "params": {}, "hits": 1},
        "mark all done": {"action": "complete_all", "params": {}, "hits": 1},
        "finished everything": {"action": "complete_all", "params": {}, "hits": 1},
        "how much time left": {"action": "query_time", "params": {}, "hits": 1},
        "how long left": {"action": "query_time", "params": {}, "hits": 1},
        "time remaining": {"action": "query_time", "params": {}, "hits": 1},
        "whats my time": {"action": "query_time", "params": {}, "hits": 1},
        "what is my current task": {"action": "query_current_task", "params": {}, "hits": 1},
        "current task": {"action": "query_current_task", "params": {}, "hits": 1},
        "what am i working on": {"action": "query_current_task", "params": {}, "hits": 1},
        "whats next": {"action": "query_next_task", "params": {}, "hits": 1},
        "what is my next task": {"action": "query_next_task", "params": {}, "hits": 1},
        "next task": {"action": "query_next_task", "params": {}, "hits": 1},
        "how many tasks left": {"action": "query_task_count", "params": {}, "hits": 1},
        "task count": {"action": "query_task_count", "params": {}, "hits": 1},
        "list my tasks": {"action": "query_task_list", "params": {}, "hits": 1},
        "read my tasks": {"action": "query_task_list", "params": {}, "hits": 1},
        "what tasks are left": {"action": "query_task_list", "params": {}, "hits": 1},
        "how many announcements left": {"action": "query_announcement_count", "params": {}, "hits": 1},
        "unsnooze all": {"action": "unsnooze_all", "params": {}, "hits": 1},
        "turn announcements back on": {"action": "unsnooze_all", "params": {}, "hits": 1},
        "shuffle tasks": {"action": "shuffle_tasks", "params": {}, "hits": 1},
        "randomize tasks": {"action": "shuffle_tasks", "params": {}, "hits": 1},
        "am i on track": {"action": "query_pace", "params": {}, "hits": 1},
        "how is my pace": {"action": "query_pace", "params": {}, "hits": 1},
        "am i behind": {"action": "query_pace", "params": {}, "hits": 1},
    },
    "templates": [
        {"pattern": "add {duration}", "action": "extend_timer", "slot": "duration", "hits": 1},
        {"pattern": "add {duration} to the timer", "action": "extend_timer", "slot": "duration", "hits": 1},
        {"pattern": "extend by {duration}", "action": "extend_timer", "slot": "duration", "hits": 1},
        {"pattern": "push it by {duration}", "action": "extend_timer", "slot": "duration", "hits": 1},
        {"pattern": "give me {duration} more", "action": "extend_timer", "slot": "duration", "hits": 1},
        {"pattern": "pause for {duration}", "action": "pause_for", "slot": "duration", "hits": 1},
        {"pattern": "pause the timer for {duration}", "action": "pause_for", "slot": "duration", "hits": 1},
        {"pattern": "take a {duration} break", "action": "pause_for", "slot": "duration", "hits": 1},
        {"pattern": "break for {duration}", "action": "pause_for", "slot": "duration", "hits": 1},
        {"pattern": "increase pause by {duration}", "action": "adjust_pause", "slot": "duration", "hits": 1},
        {"pattern": "increase the pause by {duration}", "action": "adjust_pause", "slot": "duration", "hits": 1},
        {"pattern": "extend pause by {duration}", "action": "adjust_pause", "slot": "duration", "hits": 1},
        {"pattern": "extend pause for {duration}", "action": "adjust_pause", "slot": "duration", "hits": 1},
        {"pattern": "add {duration} to pause", "action": "adjust_pause", "slot": "duration", "hits": 1},
        {"pattern": "add {duration} to the pause", "action": "adjust_pause", "slot": "duration", "hits": 1},
        {"pattern": "decrease pause by {duration}", "action": "adjust_pause_neg", "slot": "duration", "hits": 1},
        {"pattern": "decrease the pause by {duration}", "action": "adjust_pause_neg", "slot": "duration", "hits": 1},
        {"pattern": "reduce pause by {duration}", "action": "adjust_pause_neg", "slot": "duration", "hits": 1},
        {"pattern": "shorten pause by {duration}", "action": "adjust_pause_neg", "slot": "duration", "hits": 1},
        {"pattern": "change interval to {duration}", "action": "interval_update", "slot": "duration", "hits": 1},
        {"pattern": "announce every {duration}", "action": "interval_update", "slot": "duration", "hits": 1},
        {"pattern": "remind me every {duration}", "action": "interval_update", "slot": "duration", "hits": 1},
        {"pattern": "snooze {number}", "action": "snooze", "slot": "number", "hits": 1},
        {"pattern": "snooze {number} announcements", "action": "snooze", "slot": "number", "hits": 1},
        {"pattern": "skip {number} announcements", "action": "snooze", "slot": "number", "hits": 1},
        {"pattern": "skip the next {number} announcements", "action": "snooze", "slot": "number", "hits": 1},
        {"pattern": "add task {task}", "action": "add_task", "slot": "task", "hits": 1},
        {"pattern": "add {task} to my list", "action": "add_task", "slot": "task", "hits": 1},
        {"pattern": "delete task {task}", "action": "delete_task", "slot": "task", "hits": 1},
        {"pattern": "remove task {task}", "action": "delete_task", "slot": "task", "hits": 1},
        {"pattern": "remove {task}", "action": "delete_task", "slot": "task", "hits": 1},
    ],
}


def _load_learned() -> dict:
    with LEARNED_LOCK:
        data = {
            "exact": dict(DEFAULT_LEARNED_SEED["exact"]),
            "templates": [dict(t) for t in DEFAULT_LEARNED_SEED["templates"]],
        }
        if not LEARNED_FILE.exists():
            return data
        try:
            saved = json.loads(LEARNED_FILE.read_text(encoding="utf-8"))
            if isinstance(saved, dict):
                if isinstance(saved.get("exact"), dict):
                    data["exact"].update(saved["exact"])
                if isinstance(saved.get("templates"), list):
                    existing_keys = {(t.get("pattern"), t.get("action")) for t in data["templates"]}
                    for item in saved["templates"]:
                        if not isinstance(item, dict):
                            continue
                        key = (item.get("pattern"), item.get("action"))
                        if key in existing_keys:
                            for idx, base in enumerate(data["templates"]):
                                if (base.get("pattern"), base.get("action")) == key:
                                    data["templates"][idx] = item
                                    break
                        else:
                            data["templates"].append(item)
                            existing_keys.add(key)
        except Exception:
            pass
        return data


def _save_learned(data: dict):
    with LEARNED_LOCK:
        try:
            LEARNED_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
        except Exception:
            pass


def _extract_template(norm_text: str, action: str, params: dict) -> dict | None:
    # Auto-generalize durations into {duration} templates (e.g. "push it by 10 minutes" -> "push it by {duration}")
    if action in ("extend_timer", "interval_update", "pause_for", "adjust_pause", "adjust_pause_neg"):
        dur_pat = r"\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty|half|a)\s*(?:hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)(?:\s+and\s+\d+\s*(?:minutes?|mins?|seconds?|secs?))?\b"
        if re.search(dur_pat, norm_text):
            tpl = re.sub(dur_pat, "{duration}", norm_text, count=1)
            tpl = re.sub(r"\s+", " ", tpl).strip()
            if "{duration}" in tpl and tpl != "{duration}":
                return {"pattern": tpl, "action": action, "slot": "duration"}
    # Auto-generalize snooze counts into {number} templates
    if action == "snooze":
        num_pat = r"\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b"
        if re.search(num_pat, norm_text):
            tpl = re.sub(num_pat, "{number}", norm_text, count=1)
            tpl = re.sub(r"\s+", " ", tpl).strip()
            if "{number}" in tpl and tpl != "{number}":
                return {"pattern": tpl, "action": action, "slot": "number"}
    # Auto-generalize task references into {task} templates
    if action in ("delete_task", "add_task"):
        target = _normalize_phrase(params.get("targetRef") or params.get("title") or "")
        if target and len(target) >= 2 and target in norm_text:
            tpl = norm_text.replace(target, "{task}", 1).strip()
            if "{task}" in tpl and tpl != "{task}":
                return {"pattern": tpl, "action": action, "slot": "task"}
    return None


def learn_phrase(raw_text: str, action: str, params: dict | None = None) -> dict:
    norm = _normalize_phrase(raw_text)
    if not norm or not action or action in ("unknown", "chat", "clarify"):
        return {"learned": False}
    params = params or {}
    data = _load_learned()

    # Save exact phrase for zero-param or reusable commands
    if action in (
        "pause", "continue", "end", "complete_current", "complete_all",
        "query_time", "query_current_task", "query_next_task",
        "query_task_count", "query_task_list", "query_announcement_count",
        "query_pace", "unsnooze_all", "shuffle_tasks",
    ):
        existing = data["exact"].get(norm) or {"action": action, "params": params, "hits": 0}
        existing["action"] = action
        existing["params"] = params
        existing["hits"] = int(existing.get("hits", 0)) + 1
        data["exact"][norm] = existing

    # Also extract generalized template when applicable
    tpl = _extract_template(norm, action, params)
    if tpl:
        found = False
        for item in data["templates"]:
            if item.get("pattern") == tpl["pattern"] and item.get("action") == tpl["action"]:
                item["hits"] = int(item.get("hits", 0)) + 1
                found = True
                break
        if not found:
            tpl["hits"] = 1
            data["templates"].append(tpl)
            if len(data["templates"]) > 200:
                data["templates"] = sorted(data["templates"], key=lambda x: x.get("hits", 0), reverse=True)[:160]

    _save_learned(data)
    return {"learned": True, "exactCount": len(data["exact"]), "templateCount": len(data["templates"])}


_KOKORO_MODEL = None
_KOKORO_LOCK = threading.Lock()
MODELS_DIR = APP_DIR / "models"


def _get_kokoro_tts():
    global _KOKORO_MODEL
    if _ensure_kokoro() is None or _sf is None:
        return None
    with _KOKORO_LOCK:
        if _KOKORO_MODEL is not None:
            return _KOKORO_MODEL
        model_path = Path(os.environ.get("KOKORO_MODEL_PATH", str(MODELS_DIR / "kokoro-v1.0.onnx")))
        voices_path = Path(os.environ.get("KOKORO_VOICES_PATH", str(MODELS_DIR / "voices-v1.0.bin")))
        if not model_path.is_file() or not voices_path.is_file():
            return None
        try:
            _KOKORO_MODEL = _KokoroTTS(str(model_path), str(voices_path))
            print(f"[TTS] Kokoro-82M offline neural TTS ready ({model_path.name})")
            return _KOKORO_MODEL
        except Exception as exc:
            print(f"[TTS] Kokoro-82M init failed: {exc}")
            return None


def _synthesize_kokoro_wav(text: str, rate: str = "+0%") -> bytes:
    kokoro = _get_kokoro_tts()
    if kokoro is None:
        raise RuntimeError("Kokoro-82M model files not found in models/")
    speed = 1.0
    m = re.fullmatch(r"([+-]?\d+)%", (rate or "+0%").strip())
    if m:
        speed = max(0.6, min(1.5, 1.0 + int(m.group(1)) / 100.0))
    voice = os.environ.get("FOCUSKEEP_KOKORO_VOICE", "af_heart").strip() or "af_heart"
    samples, sr = kokoro.create(text, voice=voice, speed=speed, lang="en-us")
    buf = io.BytesIO()
    _sf.write(buf, samples, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def synthesize_mp3(text: str, voice: str, rate: str, pitch: str = "+0Hz") -> tuple[bytes, str]:
    safe_voice = voice if voice in ALLOWED_VOICES else DEFAULT_VOICE
    safe_rate = rate if (rate.startswith(("+", "-")) and rate.endswith("%")) else "+0%"
    safe_pitch = _sanitize_pitch(pitch)

    prefer_kokoro = os.environ.get("FOCUSKEEP_TTS_ENGINE", "").strip().lower() == "kokoro"
    cache_key = hashlib.sha256(f"{safe_voice}|{safe_rate}|{safe_pitch}|{text}".encode("utf-8")).hexdigest()

    # 1. Instant in-memory cache hit
    with TTS_CACHE_LOCK:
        if cache_key in TTS_CACHE:
            TTS_CACHE.move_to_end(cache_key)
            return TTS_CACHE[cache_key], "memory-cache"

    # 2. Instant permanent disk cache hit (survives restarts & works offline!)
    for ext in (".wav", ".mp3") if prefer_kokoro else (".mp3", ".wav"):
        disk_path = TTS_DISK_CACHE_DIR / f"{cache_key}{ext}"
        if disk_path.exists():
            try:
                audio_bytes = disk_path.read_bytes()
                if audio_bytes:
                    with TTS_CACHE_LOCK:
                        TTS_CACHE[cache_key] = audio_bytes
                        if len(TTS_CACHE) > MAX_CACHE_ITEMS:
                            TTS_CACHE.popitem(last=False)
                    return audio_bytes, "disk-cache"
            except Exception:
                pass

    audio_bytes = b""
    source = ""
    last_err = None

    _record_tts_index(text)
    # Optional primary: Kokoro-82M (100% offline local neural TTS)
    if prefer_kokoro:
        try:
            audio_bytes = _synthesize_kokoro_wav(text, safe_rate)
            source = "kokoro-onnx"
        except Exception as exc:
            last_err = exc

    # Primary online: edge-tts (Ava Neural)
    if not audio_bytes and _ensure_edge_tts() is not None:
        for attempt in range(3):
            try:
                future = asyncio.run_coroutine_threadsafe(
                    _synthesize_edge_tts(text, safe_voice, safe_rate, safe_pitch), _BG_LOOP
                )
                audio_bytes = future.result(timeout=12)
                if audio_bytes:
                    source = "edge-tts"
                    break
            except Exception as exc:
                last_err = exc
                time.sleep(0.25 * (attempt + 1))

    # Offline fallback: Kokoro-82M (if edge-tts failed or offline)
    if not audio_bytes and not prefer_kokoro:
        try:
            audio_bytes = _synthesize_kokoro_wav(text, safe_rate)
            source = "kokoro-onnx"
        except Exception as exc:
            last_err = last_err or exc

    if not audio_bytes:
        raise RuntimeError(f"TTS failed after retries: {last_err}")

    # Save permanently to disk + memory cache
    ext = ".wav" if audio_bytes[:4] == b"RIFF" else ".mp3"
    disk_path = TTS_DISK_CACHE_DIR / f"{cache_key}{ext}"
    try:
        disk_path.write_bytes(audio_bytes)
    except Exception:
        pass

    with TTS_CACHE_LOCK:
        TTS_CACHE[cache_key] = audio_bytes
        if len(TTS_CACHE) > MAX_CACHE_ITEMS:
            TTS_CACHE.popitem(last=False)

    return audio_bytes, source


CORE_AVA_PHRASES = [
    # Instant acknowledgments & wake cues
    "Got it.",
    "Done.",
    "On it.",
    "Yes?",
    "Sure.",
    "Okay.",
    "Did you say something?",
    "Do you want to say anything?",
    "Hi, I am Jerry. Whenever you need anything during your focus session, just say Hey Jerry.",
    # Timer controls & confirmations (exact app.js strings)
    "Do you want to pause the timer?",
    "Do you want to continue the timer?",
    "Do you want to end the timer now?",
    "The timer is already paused.",
    "The timer is already running.",
    "The timer has been paused. Take your time.",
    "Got it, the timer is paused.",
    "Timer paused. Just let me know when you are ready to continue.",
    "The timer has started again. Welcome back!",
    "Alright, we are back on. The timer is running again.",
    "Timer resumed. You have got this.",
    "The timer has ended.",
    # Snooze, interval, extensions & milestones (exact app.js strings)
    "Do you want to unsnooze all announcements?",
    "Done! All announcements are unsnoozed.",
    "There are no more scheduled announcements left in this timer.",
    "There is 1 announcement left in this timer.",
    "There are no more scheduled announcements left to snooze.",
    "Got it, snoozed the last remaining announcement.",
    "Do you want to snooze the next 1 announcement?",
    "Do you want to snooze the next 2 announcements?",
    "Do you want to snooze the next 3 announcements?",
    "Do you want to add 5 minutes to the timer?",
    "Do you want to add 10 minutes to the timer?",
    "Do you want to add 15 minutes to the timer?",
    "Do you want to add 30 minutes to the timer?",
    "Done! The time announcement interval is now set to 5 minutes.",
    "Done! The time announcement interval is now set to 10 minutes.",
    "Done! The time announcement interval is now set to 15 minutes.",
    "Done! The time announcement interval is now set to 30 minutes.",
    "Halfway through your timer.",
    "Halfway there.",
    "One minute remaining.",
    "Final minute remaining.",
    # Task management & status (exact app.js strings)
    "Great job, marked complete.",
    "Okay, keeping it active.",
    "Have you completed all the remaining tasks?",
    "All your tasks are completed.",
    "There is no next task after this one.",
    "Do you want to shuffle your remaining tasks?",
    "Remaining tasks shuffled.",
    "You are right on pace for your remaining tasks.",
    "All the tasks are done and you are good to go! Would you like to continue running the timer until the end, or stop it now?",
    "Got it, continuing the timer with time updates only.",
    "Stopping the timer now.",
    # Modal cancellations, timeouts & clarifications (exact app.js strings)
    "Cancelled. Continuing as is.",
    "No confirmation received. Continuing as is.",
    "No response received. Continuing as is.",
    "Sure, how many minutes should I add?",
    "Which task would you like me to update?",
    "Did you want to pause, resume, or check your time?",
    "How many announcements should I snooze?",
    "What should I name the new task?",
    # Category 1: Greetings, presence, false alarms & gratitude (0ms instant)
    "Hey there! Ready whenever you are.",
    "Right here, listening.",
    "No problem, back to focus.",
    "Take your time, I'm here.",
    "Anytime! Keep up the great focus.",
    "I'm Jerry, your focus assistant. You can ask me to pause, add time, check your pace, or manage your tasks.",
    # Category 2: Focus coaching & motivation (0ms instant)
    "Take a deep breath, grab some water, or say pause if you need a quick breather.",
    "No worries, just lock in on one small step for the next five minutes.",
    "One task at a time. Focus only on what is right in front of you.",
    "Try breaking it into the smallest possible next step, or switch to an easier task for momentum.",
    "Try racing the timer for the next ten minutes to make it a game.",
    "You're doing great. Stay locked in and finish strong!",
    "Love that energy! Keep the momentum rolling.",
    # Category 9: Focus Music voice controls (0ms instant)
    "Starting focus music.",
    "Focus music paused.",
    "Turning focus music up.",
    "Turning focus music down.",
    "Switching focus sound.",
    # Common task & announcement counts (1..10)
    "You have 1 task left.",
    "You have 2 tasks left.",
    "You have 3 tasks left.",
    "You have 4 tasks left.",
    "You have 5 tasks left.",
    "You have 6 tasks left.",
    "You have 7 tasks left.",
    "You have 8 tasks left.",
    "You have 9 tasks left.",
    "You have 10 tasks left.",
    "There are 2 announcements left in this timer.",
    "There are 3 announcements left in this timer.",
    "There are 4 announcements left in this timer.",
    "There are 5 announcements left in this timer.",
    "There are 6 announcements left in this timer.",
    "There are 8 announcements left in this timer.",
    "There are 10 announcements left in this timer.",
    # Common snooze & extension confirmations
    "Do you want to add 1 minute to the timer?",
    "Do you want to add 2 minutes to the timer?",
    "Do you want to add 3 minutes to the timer?",
    "Do you want to add 20 minutes to the timer?",
    "Do you want to add 25 minutes to the timer?",
    "Do you want to add 45 minutes to the timer?",
    "Do you want to add 1 hour to the timer?",
    "Done! The time announcement interval is now set to 1 minute.",
    "Done! The time announcement interval is now set to 2 minutes.",
    "Done! The time announcement interval is now set to 3 minutes.",
    "Done! The time announcement interval is now set to 20 minutes.",
    "Done! The time announcement interval is now set to 1 hour.",
    "Got it, skipping the next announcement. 1 will still play after that.",
    "Got it, skipping the next announcement. 2 will still play after that.",
    "Got it, skipping the next announcement. 3 will still play after that.",
    "Got it, snoozed all 2 remaining announcements.",
    "Got it, snoozed all 3 remaining announcements.",
    "Got it, snoozed all 4 remaining announcements.",
    "Got it, snoozed all 5 remaining announcements.",
]


def _prewarm_phrases_async(phrases: list[str], rate: str = "+0%", pitch: str = "+0Hz"):
    if _ensure_edge_tts() is None or not phrases:
        return

    def _worker():
        seen = set()
        for raw in phrases[:150]:
            phrase = str(raw or "").strip()[:600]
            if not phrase or phrase in seen:
                continue
            seen.add(phrase)
            try:
                _, src = synthesize_mp3(phrase, DEFAULT_VOICE, rate, pitch)
                if src == "edge-tts":
                    time.sleep(0.08)
            except Exception:
                break

    threading.Thread(target=_worker, daemon=True).start()


def _prewarm_core_ava_phrases():
    _prewarm_phrases_async(CORE_AVA_PHRASES, "+0%", "+0Hz")


def _get_whisper_model():
    global _WHISPER_MODEL
    if _ensure_whisper() is None:
        raise RuntimeError("faster-whisper is not installed")
    with _WHISPER_LOCK:
        if _WHISPER_MODEL is None:
            # tiny.en int8 on all CPU cores gives ~120-220ms transcription (vs ~900ms on base.en)
            model_name = os.environ.get("FOCUSKEEP_WHISPER_MODEL", "tiny.en")
            threads = max(2, min(8, os.cpu_count() or 4))
            _WHISPER_MODEL = _FasterWhisperModel(
                model_name,
                device="cpu",
                compute_type="int8",
                cpu_threads=threads,
            )
        return _WHISPER_MODEL


def _prewarm_whisper_model():
    """Pre-load Whisper in the background at server startup so the first 'Hey Jerry' has 0s cold-start lag."""
    if _ensure_whisper() is None:
        return
    try:
        _get_whisper_model()
    except Exception:
        pass


# Pre-computed warm 45ms stereo/mono wake chime in RAM (sub-20ms playback via sounddevice)
_WAKE_CHIME_PCM = None


def _play_instant_chime():
    global _WAKE_CHIME_PCM
    if _sd is None or _np is None:
        return
    try:
        sr = 24000
        if _WAKE_CHIME_PCM is None:
            dur = 0.095
            t = _np.linspace(0, dur, int(sr * dur), endpoint=False, dtype=_np.float32)
            # Soft two-tone warm chime (A5 -> E6, gentle exponential decay)
            env = _np.exp(-t * 28.0) * _np.minimum(1.0, t / 0.006)
            wave = 0.16 * env * (_np.sin(2 * _np.pi * 880.0 * t) * 0.65 + _np.sin(2 * _np.pi * 1318.5 * t) * 0.35)
            _WAKE_CHIME_PCM = wave.astype(_np.float32)
        _sd.play(_WAKE_CHIME_PCM, samplerate=sr, blocking=False)
    except Exception:
        pass


_av = None


def _ensure_av():
    global _av
    if _av is None:
        try:
            import av as _m
            _av = _m
        except Exception:
            pass
    return _av

_GROQ_STT_COOLDOWN_UNTIL = 0.0


def transcribe_groq_whisper(audio_bytes: bytes, filename: str = "audio.wav", initial_prompt: str = "") -> str:
    """100% free-tier Groq whisper-large-v3-turbo (~200ms, 809M params) with automatic cooldown on rate limit."""
    global _GROQ_STT_COOLDOWN_UNTIL
    key = os.environ.get("GROQ_API_KEY", "").strip()
    if not key or _requests is None or time.time() < _GROQ_STT_COOLDOWN_UNTIL:
        return ""
    try:
        data = {
            "model": os.environ.get("FOCUSKEEP_GROQ_STT_MODEL", "whisper-large-v3-turbo"),
            "language": "en",
            "response_format": "json",
            "temperature": "0",
        }
        if initial_prompt:
            data["prompt"] = initial_prompt[:220]
        resp = _requests.post(
            "https://api.groq.com/openai/v1/audio/transcriptions",
            headers={"Authorization": f"Bearer {key}"},
            data=data,
            files={"file": (filename, audio_bytes, "audio/wav" if filename.endswith(".wav") else "audio/webm")},
            timeout=4.5,
        )
        if resp.status_code in (402, 403, 429):
            _GROQ_STT_COOLDOWN_UNTIL = time.time() + 300.0
            return ""
        if resp.status_code == 200:
            return str((resp.json() or {}).get("text") or "").strip()
    except Exception:
        pass
    return ""


def transcribe_local_whisper(audio_bytes: bytes, suffix: str = ".webm", initial_prompt: str = "") -> str:
    # Try free Groq whisper-large-v3-turbo first (~200ms, Alexa/Google-level accuracy), fall back to local faster-whisper
    groq_text = transcribe_groq_whisper(audio_bytes, filename=f"audio{suffix}", initial_prompt=initial_prompt)
    if groq_text:
        return groq_text
    model = _get_whisper_model()
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name
    try:
        kwargs = {"beam_size": 1, "vad_filter": True, "language": "en"}
        if initial_prompt:
            kwargs["initial_prompt"] = initial_prompt
        segments, _ = model.transcribe(tmp_path, **kwargs)
        return " ".join(seg.text.strip() for seg in segments).strip()
    finally:
        try:
            os.remove(tmp_path)
        except Exception:
            pass


# =========================================================================
# Server-Sent Events (SSE) Broker for Real-Time Any-Screen Voice Push
# =========================================================================
class SSEBroker:
    def __init__(self):
        self._lock = threading.Lock()
        self._clients: list[queue.Queue] = []

    def subscribe(self) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=64)
        with self._lock:
            self._clients.append(q)
        return q

    def unsubscribe(self, q: queue.Queue):
        with self._lock:
            try:
                self._clients.remove(q)
            except ValueError:
                pass

    def publish(self, event_name: str, data: dict):
        payload = f"event: {event_name}\ndata: {json.dumps(data)}\n\n".encode("utf-8")
        with self._lock:
            dead = []
            for q in self._clients:
                try:
                    q.put_nowait(payload)
                except queue.Full:
                    dead.append(q)
            for q in dead:
                try:
                    self._clients.remove(q)
                except ValueError:
                    pass


SSE_BROKER = SSEBroker()


# =========================================================================
# OS-Level Always-On Voice Listener (Works on ANY Screen / Monitor / App)
# =========================================================================
_OS_WAKE_REGEX = re.compile(
    r"\b(?:(?:hey|hi|hello|okay|ok|yo)\s+"
    r"(?:jerry|gerry|jery|jeri|jerri|jerrie|gerri|geri|jarin|jari|jary|jerin)"
    r"|(?:hey|hi|ok|okay)\s+(?:cherry|sherry|terry|kerry|gary)"
    r"|(?:jerry|gerry|jery|jeri|jerri|jerrie|gerri|geri)(?:'s)?)\b[,.:;!?]*",
    re.IGNORECASE,
)

_OS_PHONETIC_FIXES = [
    (re.compile(r"\bpaws\b", re.IGNORECASE), "pause"),
    (re.compile(r"\bnews\s+(?:the\s+)?(?:announcement|timer|update)", re.IGNORECASE), "snooze announcement"),
    (re.compile(r"\bat\s+(?:a\s+)?task\b", re.IGNORECASE), "add task"),
    (re.compile(r"\bfor\s+minutes\b", re.IGNORECASE), "4 minutes"),
    (re.compile(r"\bto\s+minutes\b", re.IGNORECASE), "2 minutes"),
]


def _normalize_os_transcript(text: str) -> str:
    out = (text or "").strip()
    for pat, repl in _OS_PHONETIC_FIXES:
        out = pat.sub(repl, out)
    return re.sub(r"\s+", " ", out).strip()


def list_input_audio_devices() -> list[dict]:
    if _sd is None:
        return []
    devices = []
    try:
        default_in = _sd.default.device[0] if isinstance(_sd.default.device, (list, tuple)) else _sd.default.device
        for idx, dev in enumerate(_sd.query_devices()):
            if dev.get("max_input_channels", 0) > 0:
                devices.append({
                    "index": idx,
                    "name": str(dev.get("name", f"Microphone {idx}")),
                    "isDefault": idx == default_in,
                })
    except Exception:
        pass
    return devices


WAKE_WORDS_DIR = APP_DIR / "wake_words"
WAKE_WORDS_DIR.mkdir(exist_ok=True)


class NeuralWakeEngine:
    """Priority neural wake-word engine:
    1) Picovoice Porcupine (custom .ppn + PICOVOICE_ACCESS_KEY) — highest accuracy, <50ms
    2) openWakeWord (custom .onnx in wake_words/) — 100% free unlimited local fallback
    3) Whisper fallback (handled by OSVoiceListener)
    Automatically falls back from Porcupine on quota/limit errors and retries hourly to recover."""

    RETRY_PORCUPINE_SEC = 3600.0  # Retry Porcupine every hour in case monthly limit reset

    def __init__(self):
        self.active_engine = "whisper"  # 'porcupine' | 'openwakeword' | 'whisper'
        self._porcupine = None
        self._oww = None
        self._pcm_buf = _np.array([], dtype=_np.int16) if _np is not None else None
        self._porcupine_blocked_until = 0.0
        self._last_wake_ts = 0.0
        self._sensitivity = 5

    def _find_ppn_paths(self) -> list[str]:
        env_path = os.environ.get("PORCUPINE_KEYWORD_PATH", "").strip()
        if env_path and Path(env_path).is_file():
            return [env_path]
        found = sorted(str(p) for p in WAKE_WORDS_DIR.glob("*.ppn"))
        if not found:
            found = sorted(str(p) for p in APP_DIR.glob("*jerry*.ppn"))
        return found

    def _find_oww_paths(self) -> list[str]:
        env_path = os.environ.get("OPENWAKEWORD_MODEL_PATH", "").strip()
        if env_path and Path(env_path).is_file():
            return [env_path]
        return sorted(str(p) for p in WAKE_WORDS_DIR.glob("*.onnx"))

    def _cleanup(self):
        if self._porcupine is not None:
            try:
                self._porcupine.delete()
            except Exception:
                pass
            self._porcupine = None
        self._oww = None
        if _np is not None:
            self._pcm_buf = _np.array([], dtype=_np.int16)
        self.active_engine = "whisper"

    def init_best_engine(self, sensitivity: int = 5):
        self._cleanup()
        self._sensitivity = max(1, min(10, int(sensitivity)))
        now = time.time()

        # Priority 1: Picovoice Porcupine
        access_key = os.environ.get("PICOVOICE_ACCESS_KEY", "").strip()
        ppn_paths = self._find_ppn_paths()
        if access_key and ppn_paths and now >= self._porcupine_blocked_until:
            try:
                import pvporcupine
                sens_val = round(0.45 + (self._sensitivity - 1) * 0.05, 2)  # 0.45 .. 0.90
                self._porcupine = pvporcupine.create(
                    access_key=access_key,
                    keyword_paths=ppn_paths,
                    sensitivities=[sens_val] * len(ppn_paths),
                )
                self.active_engine = "porcupine"
                print(f"[WakeEngine] Priority 1 active: Picovoice Porcupine ({Path(ppn_paths[0]).name}, sens={sens_val})")
                return
            except Exception as exc:
                err_name = type(exc).__name__
                print(f"[WakeEngine] Porcupine unavailable ({err_name}: {exc}) — falling back to openWakeWord")
                if "Limit" in err_name or "Throttled" in err_name or "Refused" in err_name or "Quota" in str(exc):
                    self._porcupine_blocked_until = now + self.RETRY_PORCUPINE_SEC

        # Priority 2: openWakeWord (local ONNX — only when a custom Hey Jerry .onnx is in wake_words/)
        oww_paths = self._find_oww_paths()
        if oww_paths:
            try:
                from openwakeword.model import Model as OWWModel
                self._oww = OWWModel(wakeword_models=oww_paths, inference_framework="onnx")
                self.active_engine = "openwakeword"
                print(f"[WakeEngine] Priority 2 active: openWakeWord ({Path(oww_paths[0]).name})")
                return
            except Exception as exc:
                print(f"[WakeEngine] openWakeWord unavailable ({exc}) — falling back to Whisper")

        # Priority 3: Whisper (handled by OSVoiceListener)
        self.active_engine = "whisper"

    def maybe_upgrade_to_porcupine(self):
        """If currently on fallback and the retry window has elapsed, try switching back to Porcupine."""
        if self.active_engine == "porcupine":
            return
        if self._porcupine_blocked_until > 0 and time.time() >= self._porcupine_blocked_until:
            self.init_best_engine(self._sensitivity)

    def reset_state(self):
        if _np is not None:
            self._pcm_buf = _np.array([], dtype=_np.int16)
        self._oww_hit_streak = 0
        if self._oww is not None:
            try:
                self._oww.reset()
            except Exception:
                pass

    def process_float32(self, frame_f32) -> bool:
        if _np is None or self.active_engine == "whisper":
            return False
        now = time.time()
        if now - self._last_wake_ts < 0.5:
            self.reset_state()
            return False

        pcm16 = (_np.clip(frame_f32, -1.0, 1.0) * 32767.0).astype(_np.int16)
        self._pcm_buf = _np.concatenate([self._pcm_buf, pcm16])

        if self.active_engine == "porcupine" and self._porcupine is not None:
            fl = self._porcupine.frame_length
            while len(self._pcm_buf) >= fl:
                chunk = self._pcm_buf[:fl]
                self._pcm_buf = self._pcm_buf[fl:]
                try:
                    idx = self._porcupine.process(chunk)
                    if idx >= 0:
                        self._last_wake_ts = now
                        self.reset_state()
                        return True
                except Exception as exc:
                    err_name = type(exc).__name__
                    print(f"[WakeEngine] Porcupine runtime error ({err_name}: {exc}) — falling back")
                    self._porcupine_blocked_until = now + self.RETRY_PORCUPINE_SEC
                    self.init_best_engine(self._sensitivity)
                    return False

        elif self.active_engine == "openwakeword" and self._oww is not None:
            fl = 1280  # 80ms @ 16kHz
            thresh = max(0.40, 0.67 - (self._sensitivity - 1) * 0.03)
            while len(self._pcm_buf) >= fl:
                chunk = self._pcm_buf[:fl]
                self._pcm_buf = self._pcm_buf[fl:]
                try:
                    preds = self._oww.predict(chunk)
                    if preds and max(preds.values()) >= thresh:
                        self._oww_hit_streak = getattr(self, "_oww_hit_streak", 0) + 1
                        if self._oww_hit_streak >= 2:
                            self._oww_hit_streak = 0
                            self._last_wake_ts = now
                            self.reset_state()
                            return True
                    else:
                        self._oww_hit_streak = 0
                except Exception:
                    self.init_best_engine(self._sensitivity)
                    return False

        return False

    def close(self):
        self._cleanup()


class OSVoiceListener:
    """Continuous Windows microphone listener with 1.5s pre-roll buffer, 85Hz high-pass,
    adaptive noise floor, self-echo gating, and local faster-whisper transcription."""

    SAMPLE_RATE = 16000
    BLOCK_SAMPLES = 512  # 32ms frames (exact native frame size for Silero VAD ONNX)

    def __init__(self):
        self.available = _sd is not None and _np is not None and _module_available("faster_whisper")
        self.enabled = False
        self.device_index = None
        self.sensitivity = 5  # 1..10
        self.user_name = "Danny"
        self.context_tasks: list[str] = []
        self._speaking = False
        self._speak_ended_at = 0.0
        self._stop_event = threading.Event()
        self._thread = None
        self._lock = threading.Lock()
        self._active = False
        self._last_cmd_key = ""
        self._last_cmd_ts = 0.0
        self._noise_floor = 0.008
        self._last_transcript = ""
        self._restart_requested = False
        self._reset_wake_requested = False
        self._wake_window_until = 0.0
        self._neural_wake = NeuralWakeEngine()

    def is_active(self) -> bool:
        return bool(self.available and self.enabled and self._active)

    def set_speaking(self, speaking: bool):
        with self._lock:
            if self._speaking and not speaking:
                self._speak_ended_at = time.time()
            self._speaking = bool(speaking)

    def configure(self, **kwargs):
        need_restart = False
        with self._lock:
            if "enabled" in kwargs and kwargs["enabled"] is not None:
                new_en = bool(kwargs["enabled"])
                if new_en != self.enabled:
                    self.enabled = new_en
                    need_restart = True
            if "deviceIndex" in kwargs:
                dev = kwargs["deviceIndex"]
                new_dev = int(dev) if (dev is not None and str(dev).strip() != "" and int(dev) >= 0) else None
                if new_dev != self.device_index:
                    self.device_index = new_dev
                    need_restart = True
            if "sensitivity" in kwargs and kwargs["sensitivity"] is not None:
                self.sensitivity = max(1, min(10, int(kwargs["sensitivity"])))
            if "userName" in kwargs and kwargs["userName"]:
                self.user_name = str(kwargs["userName"]).strip()[:40]
            if "tasks" in kwargs and isinstance(kwargs["tasks"], list):
                self.context_tasks = [str(t).strip()[:80] for t in kwargs["tasks"] if str(t).strip()][:12]
            if "speaking" in kwargs and kwargs["speaking"] is not None:
                sp = bool(kwargs["speaking"])
                if self._speaking and not sp:
                    self._speak_ended_at = time.time()
                self._speaking = sp
            if "listening" in kwargs and kwargs["listening"] is not None:
                if not bool(kwargs["listening"]):
                    self._wake_window_until = 0.0
                    if self._last_cmd_key == "":
                        self._last_cmd_ts = 0.0
                    self._reset_wake_requested = True

        if not self.available:
            return
        if need_restart:
            if self.enabled:
                self.restart()
            else:
                self.stop()

    def start(self):
        if not self.available or not self.enabled:
            return
        if self._thread and self._thread.is_alive():
            return
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, daemon=True, name="OSVoiceListener")
        self._thread.start()

    def restart(self):
        self.stop()
        if self.enabled and self.available:
            self.start()

    def stop(self):
        self._stop_event.set()
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        self._thread = None
        self._active = False
        self._neural_wake.close()
        SSE_BROKER.publish("listener_status", {"active": False, "available": self.available})

    def _build_initial_prompt(self) -> str:
        base = (
            f"Hey Jerry, {self.user_name}, Focus Keep, pause timer, resume timer, "
            "extend timer, add 5 minutes, snooze, time left, complete task, next task, "
            "add task, delete task, turn on music, turn off music"
        )
        if self.context_tasks:
            base += ", " + ", ".join(self.context_tasks[:8])
        return base[:380]

    def _speech_threshold(self) -> float:
        # Sensitivity 1 (strict) -> higher multiplier; 10 (ultra-sensitive) -> lower multiplier
        sens = max(1, min(10, self.sensitivity))
        mult = 2.1 - (sens - 1) * 0.085  # 2.1 down to 1.335 for easier soft-voice wake-up
        floor_min = 0.0075 - (sens - 1) * 0.00055  # 0.0075 down to 0.00255
        return max(floor_min, self._noise_floor * mult)

    def _silero_threshold(self) -> float:
        # Sensitivity 1 (strict) -> 0.65; 10 (ultra-sensitive) -> 0.25
        sens = max(1, min(10, self.sensitivity))
        return round(0.65 - (sens - 1) * 0.044, 3)

    def _resolve_input_device(self):
        """If device_index is None (Windows Default) and the default mic is a Bluetooth Hands-Free
        headset mic, automatically pick the built-in Microphone Array instead so Bluetooth headphones
        stay in crystal-clear Stereo (A2DP) mode and never drop into muffled call mode."""
        if self.device_index is not None:
            return self.device_index
        if _sd is None:
            return None
        try:
            try:
                default_in = _sd.default.device[0]
            except Exception:
                default_in = _sd.default.device
            devices = _sd.query_devices()
            bt_tokens = ("hands-free", "bthhfenum", "buds", "airpods", "headset", "bluetooth")
            # Only switch away if Windows Default is a Bluetooth Hands-Free mic (which causes muffled audio)
            if default_in is not None and 0 <= int(default_in) < len(devices):
                def_name = str(devices[int(default_in)].get("name", "")).lower()
                if not any(tok in def_name for tok in bt_tokens):
                    return None  # Default is already non-Bluetooth (e.g. Virtual Mic or Microphone Array)
            for idx, dev in enumerate(devices):
                if dev.get("max_input_channels", 0) <= 0:
                    continue
                name_l = str(dev.get("name", "")).lower()
                if any(tok in name_l for tok in bt_tokens) or "stereo mix" in name_l:
                    continue
                if "microphone array" in name_l or "mic input" in name_l or "virtual mic" in name_l:
                    print(f"[OSVoiceListener] Using non-BT mic [{idx}] '{dev.get('name')}' to keep Bluetooth in Stereo mode")
                    return idx
        except Exception:
            pass
        return None

    def _run_loop(self):
        # Generous ~700ms pre-roll ring buffer (22 frames x 32ms) so the very start of "Hey Jerry" is never clipped
        preroll = deque(maxlen=22)
        utterance_frames: list = []
        in_speech = False
        silence_frames = 0
        speech_frames = 0
        was_in_wake_window = False
        hp_prev_x = 0.0
        hp_prev_y = 0.0
        # 1st-order high-pass filter @ ~85 Hz for 16kHz sample rate
        hp_alpha = 0.967

        # Initialize Silero VAD ONNX (bundled with faster-whisper, 100% free & offline)
        silero_vad = None
        vad_h = None
        vad_c = None
        vad_ctx = None
        if _get_silero_vad_model is None:
            _ensure_whisper()
        if _get_silero_vad_model is not None and _np is not None:
            try:
                silero_vad = _get_silero_vad_model()
                vad_h = _np.zeros((1, 1, 128), dtype=_np.float32)
                vad_c = _np.zeros((1, 1, 128), dtype=_np.float32)
                vad_ctx = _np.zeros((1, 64), dtype=_np.float32)
                print("[OSVoiceListener] Silero Neural VAD active (100% free offline)")
            except Exception as exc:
                print(f"[OSVoiceListener] Silero VAD unavailable ({exc}) — using RMS fallback")
                silero_vad = None

        try:
            self._neural_wake.init_best_engine(self.sensitivity)
        except Exception:
            pass

        while not self._stop_event.is_set() and self.enabled:
            audio_q: queue.Queue = queue.Queue(maxsize=200)

            def _callback(indata, frames, time_info, status):
                if self._stop_event.is_set():
                    return
                try:
                    audio_q.put_nowait(indata[:, 0].copy())
                except queue.Full:
                    pass

            try:
                resolved_dev = self._resolve_input_device()
                with _sd.InputStream(
                    samplerate=self.SAMPLE_RATE,
                    channels=1,
                    dtype="float32",
                    blocksize=self.BLOCK_SAMPLES,
                    device=resolved_dev,
                    callback=_callback,
                ):
                    self._active = True
                    SSE_BROKER.publish("listener_status", {
                        "active": True,
                        "available": True,
                        "deviceIndex": self.device_index,
                        "wakeEngine": self._neural_wake.active_engine,
                    })

                    while not self._stop_event.is_set() and self.enabled:
                        try:
                            frame = audio_q.get(timeout=0.25)
                        except queue.Empty:
                            continue

                        # Bluetooth-safe self-echo gate: ignore mic audio while Jerry speaks + 850ms Bluetooth latency tail
                        now_ts = time.time()
                        with self._lock:
                            gated = self._speaking or (now_ts - self._speak_ended_at < 0.85)
                            reset_req = self._reset_wake_requested
                            if reset_req:
                                self._reset_wake_requested = False
                        if reset_req:
                            self._neural_wake.reset_state()
                            was_in_wake_window = False
                        if gated:
                            self._neural_wake.reset_state()
                            preroll.clear()
                            utterance_frames.clear()
                            in_speech = False
                            silence_frames = 0
                            speech_frames = 0
                            continue

                        # Instant neural wake-word check (only when not already in an active post-wake window!)
                        self._neural_wake.maybe_upgrade_to_porcupine()
                        if now_ts <= self._wake_window_until:
                            was_in_wake_window = True
                        else:
                            if was_in_wake_window:
                                was_in_wake_window = False
                                self._neural_wake.reset_state()
                            if self._neural_wake.process_float32(frame):
                                self._wake_window_until = time.time() + 8.0
                                _play_instant_chime()
                                SSE_BROKER.publish("wake_only", {
                                    "ts": time.time(),
                                    "engine": self._neural_wake.active_engine,
                                })
                                preroll.clear()
                                utterance_frames.clear()
                                in_speech = False
                                silence_frames = 0
                                speech_frames = 0
                                continue

                        # Fast 85Hz high-pass filter to remove desk/AC rumble
                        filtered = _np.empty_like(frame)
                        x0 = hp_prev_x
                        y0 = hp_prev_y
                        for i in range(len(frame)):
                            xi = float(frame[i])
                            y0 = hp_alpha * (y0 + xi - x0)
                            x0 = xi
                            filtered[i] = y0
                        hp_prev_x = x0
                        hp_prev_y = y0

                        rms = float(_np.sqrt(_np.mean(filtered * filtered)))
                        thresh = self._speech_threshold()

                        # Neural Silero VAD check (ignores desk bumps, typing, AC/fan noise)
                        is_speech_frame = rms >= thresh
                        is_cont_frame = rms >= thresh * 0.72
                        if silero_vad is not None and len(filtered) == self.BLOCK_SAMPLES:
                            try:
                                vad_in = _np.concatenate([vad_ctx, filtered.reshape(1, -1)], axis=1).astype(_np.float32)
                                vad_ctx = filtered[-64:].reshape(1, 64).astype(_np.float32)
                                vad_out, vad_h, vad_c = silero_vad.session.run(
                                    None, {"input": vad_in, "h": vad_h, "c": vad_c}
                                )
                                prob = float(vad_out[0][0])
                                s_thresh = self._silero_threshold()
                                is_speech_frame = prob >= s_thresh
                                is_cont_frame = prob >= (s_thresh * 0.65)
                            except Exception:
                                pass

                        if not in_speech:
                            preroll.append(filtered)
                            # Slowly adapt ambient noise floor during quiet frames
                            if rms < thresh * 0.85:
                                self._noise_floor = self._noise_floor * 0.985 + rms * 0.015
                            if is_speech_frame:
                                speech_frames += 1
                                if speech_frames >= 2:  # ~64ms fast voice onset
                                    in_speech = True
                                    silence_frames = 0
                                    utterance_frames = list(preroll)
                            else:
                                speech_frames = max(0, speech_frames - 1)
                        else:
                            utterance_frames.append(filtered)
                            if is_cont_frame:
                                silence_frames = 0
                            else:
                                silence_frames += 1

                            # Adaptive silence cutoff:
                            # Short commands (<2.2s / 74 frames) fire after just 270ms (9 frames) of silence!
                            # Longer task descriptions wait 510ms (17 frames) so you are never cut off mid-sentence.
                            needed_silence = 9 if len(utterance_frames) < 74 else 17
                            if silence_frames >= needed_silence or len(utterance_frames) >= 260:
                                clip = _np.concatenate(utterance_frames)
                                utterance_frames = []
                                in_speech = False
                                silence_frames = 0
                                speech_frames = 0
                                preroll.clear()
                                # Process asynchronously so mic capture never drops frames
                                threading.Thread(
                                    target=self._process_utterance,
                                    args=(clip,),
                                    daemon=True,
                                ).start()
            except Exception as exc:
                self._active = False
                SSE_BROKER.publish("listener_status", {
                    "active": False,
                    "available": self.available,
                    "error": str(exc),
                })
                # Auto-recover after 2s (e.g. headset unplugged or PC woke from sleep)
                self._stop_event.wait(2.0)

        self._active = False
        self._neural_wake.close()

    def _process_utterance(self, audio_f32):
        try:
            # Skip ultra-short clicks (<0.22s) while still catching quick "Jerry" calls
            if len(audio_f32) < int(self.SAMPLE_RATE * 0.22):
                return
            # Light AGC normalization so soft/far-field voices transcribe cleanly
            peak = float(_np.max(_np.abs(audio_f32)))
            if peak < 0.006:
                return
            if peak < 0.35:
                audio_f32 = _np.clip(audio_f32 * (0.35 / peak), -1.0, 1.0)

            prompt = self._build_initial_prompt()
            raw_text = ""
            # Priority 1: Free Groq whisper-large-v3-turbo (~200ms, Google/Alexa-level accuracy)
            if _sf is not None and os.environ.get("GROQ_API_KEY", "").strip() and time.time() >= _GROQ_STT_COOLDOWN_UNTIL:
                try:
                    wav_buf = io.BytesIO()
                    _sf.write(wav_buf, audio_f32, self.SAMPLE_RATE, format="WAV", subtype="PCM_16")
                    raw_text = transcribe_groq_whisper(wav_buf.getvalue(), filename="utterance.wav", initial_prompt=prompt)
                except Exception:
                    raw_text = ""

            # Priority 2: 100% free offline local faster-whisper fallback
            if not raw_text:
                model = _get_whisper_model()
                segments, _ = model.transcribe(
                    audio_f32,
                    beam_size=1,
                    vad_filter=False,
                    without_timestamps=True,
                    condition_on_previous_text=False,
                    language="en",
                    initial_prompt=prompt,
                )
                raw_text = " ".join(seg.text.strip() for seg in segments).strip()
            if not raw_text:
                return

            clean_text = _normalize_os_transcript(raw_text)
            self._last_transcript = clean_text
            SSE_BROKER.publish("voice_debug", {
                "transcript": clean_text,
                "noiseFloor": round(self._noise_floor, 4),
            })

            m = _OS_WAKE_REGEX.search(clean_text)
            if not m:
                return
            after_wake = clean_text[m.end():].strip(" ,.!?;:-")
            dedup_key = f"{after_wake.lower()}"
            now = time.time()
            with self._lock:
                dedup_window = 2.5 if dedup_key else 0.6
                if dedup_key == self._last_cmd_key and (now - self._last_cmd_ts) < dedup_window:
                    return
                self._last_cmd_key = dedup_key
                self._last_cmd_ts = now

            # Instant sub-20ms wake chime
            _play_instant_chime()

            if after_wake:
                SSE_BROKER.publish("wake_command", {
                    "raw": clean_text,
                    "command": after_wake,
                    "ts": int(now * 1000),
                })
            else:
                self._wake_window_until = time.time() + 8.0
                SSE_BROKER.publish("wake_only", {
                    "raw": clean_text,
                    "ts": int(now * 1000),
                })
        except Exception:
            pass


OS_VOICE_LISTENER = OSVoiceListener()


# =========================================================================
# OS-Level Windows Screen Keep-Awake (Prevents Screen Lock While Running)
# =========================================================================
_ES_CONTINUOUS = 0x80000000
_ES_SYSTEM_REQUIRED = 0x00000001
_ES_DISPLAY_REQUIRED = 0x00000002


class WindowsScreenKeepAwake:
    def __init__(self):
        self._active = False
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread = threading.Thread(target=self._heartbeat, daemon=True)
        self._thread.start()

    def set_active(self, active: bool):
        with self._lock:
            self._active = bool(active)
        self._apply()

    def _apply(self):
        if os.name != "nt":
            return
        try:
            with self._lock:
                flags = (_ES_CONTINUOUS | _ES_SYSTEM_REQUIRED | _ES_DISPLAY_REQUIRED) if self._active else _ES_CONTINUOUS
            ctypes.windll.kernel32.SetThreadExecutionState(flags)
        except Exception:
            pass

    def _heartbeat(self):
        # Refresh execution state every 30s while active so Windows never idles/locks the display
        while not self._stop_event.wait(30.0):
            with self._lock:
                if not self._active:
                    continue
            self._apply()

    def release(self):
        self._stop_event.set()
        with self._lock:
            self._active = False
        self._apply()


SCREEN_KEEP_AWAKE = WindowsScreenKeepAwake()


GROQ_MODEL = os.environ.get("FOCUSKEEP_GROQ_MODEL", "openai/gpt-oss-20b")
GEMINI_MODEL = os.environ.get("FOCUSKEEP_GEMINI_MODEL", "gemini-3.1-flash-lite")
MISTRAL_MODEL = os.environ.get("FOCUSKEEP_MISTRAL_MODEL", "mistral-small-latest")
OLLAMA_URL = os.environ.get("FOCUSKEEP_OLLAMA_URL", "http://127.0.0.1:11434").rstrip("/")
OLLAMA_MODEL = os.environ.get("FOCUSKEEP_OLLAMA_MODEL", "qwen2.5:3b")
USAGE_FILE = APP_DIR / "usage_stats.json"
USAGE_LOCK = threading.RLock()

# Free-tier reference daily request budgets (used for clean local progress display)
DAILY_BUDGET_HINT = {
    "groq": 1000,
    "gemini": 1000,
    "mistral": 500,
}


def _today_utc_str() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def _next_utc_midnight_iso() -> str:
    now = datetime.datetime.now(datetime.timezone.utc)
    nxt = (now + datetime.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return nxt.isoformat()


def _default_usage() -> dict:
    return {
        "date": _today_utc_str(),
        "providers": {
            "groq": {
                "requestsToday": 0,
                "dailyBudgetHint": DAILY_BUDGET_HINT["groq"],
                "status": "ready",
                "cooldownUntil": None,
                "lastError": "",
            },
            "gemini": {
                "requestsToday": 0,
                "dailyBudgetHint": DAILY_BUDGET_HINT["gemini"],
                "status": "ready",
                "cooldownUntil": None,
                "lastError": "",
            },
            "mistral": {
                "requestsToday": 0,
                "dailyBudgetHint": DAILY_BUDGET_HINT["mistral"],
                "status": "ready",
                "cooldownUntil": None,
                "lastError": "",
            },
        },
        "activeProvider": "groq",
    }


def _load_usage() -> dict:
    with USAGE_LOCK:
        data = _default_usage()
        if USAGE_FILE.exists():
            try:
                raw = json.loads(USAGE_FILE.read_text(encoding="utf-8"))
                if raw.get("date") == _today_utc_str():
                    merged = _default_usage()
                    merged["activeProvider"] = raw.get("activeProvider", merged["activeProvider"])
                    for k, v in (raw.get("providers") or {}).items():
                        if k in merged["providers"] and isinstance(v, dict):
                            merged["providers"][k].update(v)
                    data = merged
            except Exception:
                pass
        return data


def _save_usage(data: dict):
    with USAGE_LOCK:
        try:
            USAGE_FILE.write_text(json.dumps(data, indent=2), encoding="utf-8")
        except Exception:
            pass


def _is_provider_in_cooldown(prov_info: dict) -> bool:
    cd = prov_info.get("cooldownUntil")
    if not cd:
        return False
    try:
        until = datetime.datetime.fromisoformat(cd)
        if datetime.datetime.now(datetime.timezone.utc) < until:
            return True
        prov_info["cooldownUntil"] = None
        prov_info["status"] = "ready"
        return False
    except Exception:
        return False


def _mark_provider_success(name: str):
    with USAGE_LOCK:
        data = _load_usage()
        info = data["providers"][name]
        info["requestsToday"] = int(info.get("requestsToday", 0)) + 1
        info["status"] = "ready"
        info["cooldownUntil"] = None
        info["lastError"] = ""
        data["activeProvider"] = name
        _save_usage(data)


def _mark_provider_limit(name: str, http_code: int, retry_after_sec: int = 0):
    with USAGE_LOCK:
        data = _load_usage()
        info = data["providers"][name]
        now = datetime.datetime.now(datetime.timezone.utc)
        if retry_after_sec > 0:
            until = now + datetime.timedelta(seconds=retry_after_sec)
        elif http_code == 429:
            until = now + datetime.timedelta(minutes=5)
        else:
            until = (now + datetime.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        info["status"] = "limited"
        info["cooldownUntil"] = until.isoformat()
        info["lastError"] = f"HTTP {http_code}"
        _save_usage(data)


def _get_status_payload() -> dict:
    data = _load_usage()
    providers = []
    if os.environ.get("GROQ_API_KEY", "").strip():
        providers.append("groq")
    if os.environ.get("GEMINI_API_KEY", "").strip():
        providers.append("gemini")
    if os.environ.get("MISTRAL_API_KEY", "").strip():
        providers.append("mistral")

    # Refresh cooldown status
    for name in ("groq", "gemini", "mistral"):
        _is_provider_in_cooldown(data["providers"][name])

    try:
        cached_count = sum(1 for _ in TTS_DISK_CACHE_DIR.glob("*.mp3")) + sum(1 for _ in TTS_DISK_CACHE_DIR.glob("*.wav"))
    except Exception:
        cached_count = 0

    return {
        "aiConfigured": len(providers) > 0,
        "providers": providers,
        "activeProvider": data.get("activeProvider", "groq"),
        "nextDailyResetIso": _next_utc_midnight_iso(),
        "usage": data["providers"],
        "whisperAvailable": _module_available("faster_whisper"),
        "sileroVadAvailable": _module_available("faster_whisper"),
        "kokoroTtsAvailable": _module_available("kokoro_onnx"),
        "osVoiceAvailable": OS_VOICE_LISTENER.available,
        "osVoiceActive": OS_VOICE_LISTENER.is_active(),
        "cachedPhrasesCount": cached_count,
    }


def _load_local_env():
    env_path = APP_DIR / ".env"
    if not env_path.exists():
        return
    try:
        for line in env_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and v and k not in os.environ:
                os.environ[k] = v
    except Exception:
        pass


_load_local_env()
GROQ_MODEL = os.environ.get("FOCUSKEEP_GROQ_MODEL", GROQ_MODEL)
GEMINI_MODEL = os.environ.get("FOCUSKEEP_GEMINI_MODEL", GEMINI_MODEL)
MISTRAL_MODEL = os.environ.get("FOCUSKEEP_MISTRAL_MODEL", MISTRAL_MODEL)
OLLAMA_URL = os.environ.get("FOCUSKEEP_OLLAMA_URL", OLLAMA_URL).rstrip("/")
OLLAMA_MODEL = os.environ.get("FOCUSKEEP_OLLAMA_MODEL", OLLAMA_MODEL)

NOEL_SYSTEM_INSTRUCTION = """You are Jerry, a calm, warm, concise, human-sounding voice assistant inside a focus timer web app.
Never use em dashes, robotic phrasing, or "say yes or no". Keep replies short (1 sentence, natural spoken English).

Map the user's spoken request to one or MORE of these exact JSON actions (support compound commands like "mark this done and add 10 minutes", and use recent conversation history to resolve follow-ups like "actually make that 5 minutes"):
- "pause": pause the timer immediately
- "pause_for": pause the timer for a specific break duration (params: {"seconds": integer > 0})
- "adjust_pause": increase or decrease the current timed pause duration (params: {"deltaSeconds": integer, positive to extend, negative to shorten})
- "continue": resume/continue a paused timer
- "end": end/stop the timer session
- "complete_current": mark the current active task complete
- "complete_all": mark all remaining tasks complete
- "complete_task": mark a specific named task complete (params: {"taskName": string})
- "switch_task": switch to and do an existing named task right now (params: {"taskName": string})
- "insert_task_now": create a new task and do it right now (params: {"title": string, "minutes": integer or 0})
- "run_parallel_task": run an existing or new task simultaneously in parallel with the current task (params: {"title": string, "minutes": integer or 0})
- "switch_announcement_task": switch voice announcements to a specific running parallel task (params: {"taskName": string})
- "query_time": user asks how much time is completed or remaining
- "query_current_task": user asks what their current task is
- "query_next_task": user asks what their next task is
- "query_task_count": user asks how many tasks are left
- "query_task_list": user asks to hear/list all remaining tasks
- "query_announcement_count": user asks how many announcements are left
- "snooze": skip upcoming announcements (params: {"count": integer >= 1})
- "unsnooze_all": unsnooze all announcements
- "extend_timer": add time to the timer (params: {"seconds": integer > 0})
- "interval_update": change the time announcement interval (params: {"seconds": integer >= 0, use 0 if user did not specify duration})
- "add_task": add a new task (params: {"title": string, "position": "end"|"before"|"after"|"first", "targetRef": optional string, "estMinutes": optional integer > 0, "dueBy": optional "HH:MM" 24h clock deadline})
- "set_task_time": add, edit, increase, decrease, or clear a task's estimated duration or clock deadline (params: {"targetRef": string (use "current" for active task), "estMinutes": optional integer > 0, "deltaMinutes": optional signed integer to add/reduce side time, "dueBy": optional "HH:MM" 24h string, "clearEst": optional boolean, "clearDue": optional boolean})
- "query_pace": user asks if they are on track, ahead, behind, or how their schedule/deadlines look
- "delete_task": remove a task (params: {"targetRef": string})
- "edit_task": rename a task (params: {"targetRef": string, "newTitle": string})
- "move_task": reorder a task (params: {"sourceRef": string, "position": "first"|"before"|"after", "targetRef": optional string})
- "shuffle_tasks": randomly shuffle remaining tasks
- "clarify": the user's request is ambiguous, missing a detail (like how many minutes or which task), or partially unclear. Ask ONE short, warm, specific follow-up question in "reply" to clarify what they want (e.g. "Sure, how many minutes would you like to add?" or "Which task should I delete?" or "Did you want to pause the timer or skip an announcement?"). Prefer "clarify" over "unknown" whenever the user is clearly trying to say something!
- "chat": conversational remark (e.g. thanks, feeling tired, greeting) that does not change timer/tasks; provide a warm 1-sentence human reply
- "unknown": ONLY if completely empty, pure noise, or totally unintelligible

Return ONLY valid JSON:
{"action": "<first_action>", "params": {<first_params>}, "actions": [{"action": "...", "params": {}}], "reply": "..."}"""


def _parse_model_json(raw_text: str) -> dict:
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        cleaned = "\n".join(line for line in lines if not line.strip().startswith("```")).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        cleaned = cleaned[start : end + 1]
    parsed = json.loads(cleaned)
    return parsed if isinstance(parsed, dict) else {"action": "unknown", "params": {}, "reply": ""}


def _build_nlu_prompt(text: str, context: dict, history: list) -> str:
    hist_block = ""
    if history:
        recent = history[-3:]
        hist_block = f"Recent conversation turns: {json.dumps(recent, ensure_ascii=True)}\n"
    return (
        f"Live timer context: {json.dumps(context, ensure_ascii=True)}\n"
        f"{hist_block}"
        f"User said: \"{text}\""
    )


def understand_with_gemini(text: str, context: dict, api_key: str, history: list = None) -> dict:
    key = (api_key or os.environ.get("GEMINI_API_KEY", "")).strip()
    if not key:
        return {"action": "unknown", "params": {}, "reply": "", "configured": False}

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent?key={key}"
    user_prompt = _build_nlu_prompt(text, context, history or [])
    body = json.dumps({
        "system_instruction": {"parts": [{"text": NOEL_SYSTEM_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 260,
            "responseMimeType": "application/json",
        },
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    raw_text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "{}")
    )
    parsed = _parse_model_json(raw_text)
    parsed["configured"] = True
    return parsed


def understand_with_mistral(text: str, context: dict, api_key: str, history: list = None) -> dict:
    key = (api_key or os.environ.get("MISTRAL_API_KEY", "")).strip()
    if not key:
        return {"action": "unknown", "params": {}, "reply": "", "configured": False}

    url = "https://api.mistral.ai/v1/chat/completions"
    user_prompt = _build_nlu_prompt(text, context, history or [])
    body = json.dumps({
        "model": MISTRAL_MODEL,
        "temperature": 0.2,
        "max_tokens": 260,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": NOEL_SYSTEM_INSTRUCTION},
            {"role": "user", "content": user_prompt},
        ],
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=4.5) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    raw_text = (
        data.get("choices", [{}])[0]
        .get("message", {})
        .get("content", "{}")
    )
    parsed = json.loads(raw_text)
    if not isinstance(parsed, dict):
        return {"action": "unknown", "params": {}, "reply": "", "configured": True}
    parsed["configured"] = True
    parsed["provider"] = "mistral"
    return parsed


def understand_with_groq(text: str, context: dict, api_key: str = "", history: list = None) -> dict:
    key = (api_key or os.environ.get("GROQ_API_KEY", "")).strip()
    if not key:
        return {"action": "unknown", "params": {}, "reply": "", "configured": False}

    url = "https://api.groq.com/openai/v1/chat/completions"
    user_prompt = _build_nlu_prompt(text, context, history or [])
    body = json.dumps({
        "model": GROQ_MODEL,
        "temperature": 0.2,
        "max_tokens": 260,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": NOEL_SYSTEM_INSTRUCTION},
            {"role": "user", "content": user_prompt},
        ],
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {key}",
            "User-Agent": "FocusKeep/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=4.0) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    raw_text = (
        data.get("choices", [{}])[0]
        .get("message", {})
        .get("content", "{}")
    )
    parsed = _parse_model_json(raw_text)
    parsed["configured"] = True
    parsed["provider"] = "groq"
    return parsed


def understand_with_ollama(text: str, context: dict, history: list = None) -> dict:
    """100% free offline local LLM fallback via Ollama (if running on localhost:11434)."""
    url = f"{OLLAMA_URL}/api/chat"
    user_prompt = _build_nlu_prompt(text, context, history or [])
    body = json.dumps({
        "model": OLLAMA_MODEL,
        "stream": False,
        "format": "json",
        "options": {"temperature": 0.2, "num_predict": 240},
        "messages": [
            {"role": "system", "content": NOEL_SYSTEM_INSTRUCTION},
            {"role": "user", "content": user_prompt},
        ],
    }).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20.0) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    raw_text = (data.get("message") or {}).get("content", "{}")
    parsed = _parse_model_json(raw_text)
    parsed["configured"] = True
    parsed["provider"] = "ollama"
    return parsed


def understand_hybrid(text: str, context: dict, gemini_key: str = "", mistral_key: str = "", history: list = None) -> dict:
    has_groq = bool(os.environ.get("GROQ_API_KEY", "").strip())
    has_gemini = bool((gemini_key or os.environ.get("GEMINI_API_KEY", "")).strip())
    has_mistral = bool((mistral_key or os.environ.get("MISTRAL_API_KEY", "")).strip())

    usage = _load_usage()
    order = []
    if has_gemini and not _is_provider_in_cooldown(usage["providers"]["gemini"]):
        order.append("gemini")
    if has_groq and not _is_provider_in_cooldown(usage["providers"]["groq"]):
        order.append("groq")
    if has_mistral and not _is_provider_in_cooldown(usage["providers"]["mistral"]):
        order.append("mistral")
    # Skip cooled-down providers instead of stacking ~20-30s of failing timeouts; fall through to local Ollama.

    for provider in order:
        try:
            if provider == "groq":
                res = understand_with_groq(text, context, history=history)
            elif provider == "gemini":
                res = understand_with_gemini(text, context, gemini_key, history=history)
                res["provider"] = "gemini"
            else:
                res = understand_with_mistral(text, context, mistral_key, history=history)
                res["provider"] = "mistral"
            _mark_provider_success(provider)
            return res
        except urllib.error.HTTPError as exc:
            retry_after = 0
            try:
                ra = exc.headers.get("Retry-After")
                if ra and ra.isdigit():
                    retry_after = int(ra)
            except Exception:
                pass
            if exc.code in (402, 403, 429):
                _mark_provider_limit(provider, exc.code, retry_after)
            continue
        except Exception:
            continue

    # 100% free offline fallback: try local Ollama if running
    try:
        res = understand_with_ollama(text, context, history=history)
        if res and res.get("action") and res.get("action") != "unknown":
            return res
    except Exception:
        pass

    return {"action": "unknown", "params": {}, "reply": "", "configured": has_groq or has_gemini or has_mistral}


class FocusKeepHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(APP_DIR), **kwargs)

    def address_string(self):
        # Skip reverse DNS lookup on localhost (prevents multi-second Windows stalls)
        return self.client_address[0]

    def log_message(self, format, *args):
        pass

    def _is_local_origin(self):
        origin = (self.headers.get("Origin") or "").strip()
        if origin:
            from urllib.parse import urlsplit
            host = (urlsplit(origin).hostname or "").lower()
            if host not in ("127.0.0.1", "localhost"):
                return False
        host_hdr = (self.headers.get("Host") or "").split(":")[0].strip().lower()
        if host_hdr and host_hdr not in ("127.0.0.1", "localhost"):
            return False
        return True

    def list_directory(self, path):
        self.send_error(403, "Directory listing disabled")
        return None

    def _read_body_capped(self, cap: int) -> bytes:
        """Read up to cap bytes of request body, draining any remainder so
        HTTP/1.1 keep-alive connections stay in sync for the next request."""
        try:
            length = int(self.headers.get("Content-Length", "0") or 0)
        except (TypeError, ValueError):
            length = 0
        if length <= 0:
            return b""
        to_read = min(length, cap)
        data = self.rfile.read(to_read) if to_read > 0 else b""
        remaining = length - to_read
        while remaining > 0:
            chunk = self.rfile.read(min(remaining, 65536))
            if not chunk:
                break
            remaining -= len(chunk)
        return data

    def do_GET(self):
        from urllib.parse import urlsplit, unquote
        req_path = unquote(urlsplit(self.path).path)
        if req_path == "/api/status":
            self._send_json(200, _get_status_payload())
            return
        if req_path == "/api/learned":
            self._send_json(200, _load_learned())
            return
        if req_path == "/api/tts/top":
            self._send_json(200, {"phrases": _get_top_tts_phrases(40)})
            return
        if req_path == "/api/voice/devices":
            self._send_json(200, {
                "available": OS_VOICE_LISTENER.available,
                "active": OS_VOICE_LISTENER.is_active(),
                "selectedDevice": OS_VOICE_LISTENER.device_index,
                "devices": list_input_audio_devices(),
            })
            return
        if req_path == "/api/events":
            self._handle_sse_events()
            return
        lower_path = req_path.lower()
        if (
            lower_path.startswith("/.")
            or lower_path.endswith((".env", ".py", ".json", ".ps1", ".onnx", ".data", ".bin"))
            or lower_path.startswith(("/models/", "/wake_words/"))
        ):
            self.send_error(403, "Forbidden")
            return
        super().do_GET()

    def _handle_sse_events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = SSE_BROKER.subscribe()
        try:
            init_payload = f"event: listener_status\ndata: {json.dumps({'active': OS_VOICE_LISTENER.is_active(), 'available': OS_VOICE_LISTENER.available})}\n\n".encode("utf-8")
            self.wfile.write(init_payload)
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=15.0)
                    self.wfile.write(msg)
                    self.wfile.flush()
                except queue.Empty:
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
        except Exception:
            pass
        finally:
            SSE_BROKER.unsubscribe(q)

    def do_POST(self):
        if not self._is_local_origin():
            self.send_error(403, "Forbidden")
            return
        from urllib.parse import urlsplit, unquote
        req_path = unquote(urlsplit(self.path).path)
        if req_path == "/api/understand":
            self._handle_understand()
            return
        if req_path == "/api/learn":
            self._handle_learn()
            return
        if req_path == "/api/stt":
            self._handle_stt()
            return
        if req_path == "/api/tts/prewarm":
            self._handle_tts_prewarm()
            return
        if req_path == "/api/tts/prepare":
            self._handle_tts_prepare()
            return
        if req_path == "/api/tts/speak":
            self._handle_tts_speak()
            return
        if req_path == "/api/tts/stop":
            self._handle_tts_stop()
            return
        if req_path == "/api/audio/duck":
            self._handle_audio_duck()
            return
        if req_path == "/api/voice/config":
            self._handle_voice_config()
            return
        if req_path == "/api/system/keepawake":
            self._handle_keep_awake()
            return
        if req_path != "/api/tts":
            self.send_error(404, "Not found")
            return

        try:
            raw = self._read_body_capped(16384)
            payload = json.loads(raw.decode("utf-8"))
            text = str(payload.get("text", "")).strip()
            voice = str(payload.get("voice", DEFAULT_VOICE)).strip()
            rate = str(payload.get("rate", "+0%")).strip()
            pitch = str(payload.get("pitch", "+0Hz")).strip()

            if not text:
                self.send_error(400, "Empty text")
                return

            audio, source = synthesize_mp3(text[:600], voice, rate, pitch)
            ctype = "audio/wav" if audio[:4] == b"RIFF" else "audio/mpeg"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(audio)))
            self.send_header("X-TTS-Source", source)
            self.send_header("Cache-Control", "public, max-age=3600")
            self.end_headers()
            self.wfile.write(audio)
        except Exception as exc:
            msg = json.dumps({"error": str(exc)}).encode("utf-8")
            self.send_response(503)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)

    def _handle_stt(self):
        try:
            audio_bytes = self._read_body_capped(10 * 1024 * 1024)
            if not audio_bytes:
                self._send_json(400, {"error": "Invalid audio size"})
                return
            ctype = (self.headers.get("Content-Type") or "").lower()
            suffix = ".wav" if "wav" in ctype else ".webm"
            text = transcribe_local_whisper(audio_bytes, suffix=suffix)
            self._send_json(200, {"text": text, "engine": "faster-whisper"})
        except Exception as exc:
            self._send_json(503, {"error": str(exc), "text": ""})

    def _handle_tts_prepare(self):
        try:
            raw = self._read_body_capped(16384)
            payload = json.loads(raw.decode("utf-8"))
            text = str(payload.get("text", "")).strip()
            voice = str(payload.get("voice", DEFAULT_VOICE)).strip()
            rate = str(payload.get("rate", "+0%")).strip()
            pitch = str(payload.get("pitch", "+0Hz")).strip()
            if not text:
                self._send_json(400, {"error": "Empty text"})
                return

            safe_voice = voice if voice in ALLOWED_VOICES else DEFAULT_VOICE
            safe_rate = rate if (rate.startswith(("+", "-")) and rate.endswith("%")) else "+0%"
            safe_pitch = _sanitize_pitch(pitch)
            audio_bytes, source = synthesize_mp3(text[:600], safe_voice, safe_rate, safe_pitch)
            cache_key = hashlib.sha256(
                f"{safe_voice}|{safe_rate}|{safe_pitch}|{text[:600]}".encode("utf-8")
            ).hexdigest()
            ext = ".wav" if audio_bytes[:4] == b"RIFF" else ".mp3"
            disk_path = TTS_DISK_CACHE_DIR / f"{cache_key}{ext}"
            if not disk_path.exists():
                disk_path.write_bytes(audio_bytes)

            self._send_json(200, {"ok": True, "source": source})
        except Exception as exc:
            self._send_json(502, {"ok": False, "error": str(exc)})

    def _handle_tts_speak(self):
        try:
            raw = self._read_body_capped(16384)
            payload = json.loads(raw.decode("utf-8"))
            text = str(payload.get("text", "")).strip()
            voice = str(payload.get("voice", DEFAULT_VOICE)).strip()
            rate = str(payload.get("rate", "+0%")).strip()
            pitch = str(payload.get("pitch", "+0Hz")).strip()
            if not text:
                self._send_json(400, {"error": "Empty text"})
                return

            safe_voice = voice if voice in ALLOWED_VOICES else DEFAULT_VOICE
            safe_rate = rate if (rate.startswith(("+", "-")) and rate.endswith("%")) else "+0%"
            safe_pitch = _sanitize_pitch(pitch)
            audio_bytes, source = synthesize_mp3(text[:600], safe_voice, safe_rate, safe_pitch)
            cache_key = hashlib.sha256(
                f"{safe_voice}|{safe_rate}|{safe_pitch}|{text[:600]}".encode("utf-8")
            ).hexdigest()
            ext = ".wav" if audio_bytes[:4] == b"RIFF" else ".mp3"
            disk_path = TTS_DISK_CACHE_DIR / f"{cache_key}{ext}"
            if not disk_path.exists():
                disk_path.write_bytes(audio_bytes)

            AUDIO_DUCKER.duck("speaking")
            OS_VOICE_LISTENER.set_speaking(True)
            try:
                completed = SERVER_AUDIO_PLAYER.play_mp3_file(disk_path)
            finally:
                OS_VOICE_LISTENER.set_speaking(False)
                AUDIO_DUCKER.unduck("speaking")

            self._send_json(200, {"ok": True, "source": source, "completed": completed})
        except Exception as exc:
            OS_VOICE_LISTENER.set_speaking(False)
            AUDIO_DUCKER.unduck("speaking")
            self._send_json(503, {"error": str(exc), "ok": False})

    def _handle_voice_config(self):
        try:
            raw = self._read_body_capped(32768)
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            OS_VOICE_LISTENER.configure(**payload)
            self._send_json(200, {
                "ok": True,
                "available": OS_VOICE_LISTENER.available,
                "active": OS_VOICE_LISTENER.is_active(),
            })
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def _handle_keep_awake(self):
        try:
            raw = self._read_body_capped(4096)
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            active = bool(payload.get("active", False))
            SCREEN_KEEP_AWAKE.set_active(active)
            self._send_json(200, {"ok": True, "active": active})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def _handle_tts_stop(self):
        try:
            self._read_body_capped(4096)
            SERVER_AUDIO_PLAYER.stop()
            AUDIO_DUCKER.unduck("speaking")
            self._send_json(200, {"ok": True})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def _handle_audio_duck(self):
        try:
            raw = self._read_body_capped(4096)
            payload = json.loads(raw.decode("utf-8")) if raw else {}
            active = bool(payload.get("active", False))
            reason = str(payload.get("reason", "listening")).strip() or "listening"
            if active:
                AUDIO_DUCKER.duck(reason)
            else:
                AUDIO_DUCKER.unduck(reason)
            self._send_json(200, {"ok": True, "active": active, "reason": reason})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def _handle_tts_prewarm(self):
        try:
            raw = self._read_body_capped(65536)
            payload = json.loads(raw.decode("utf-8"))
            phrases = payload.get("phrases") or []
            if not isinstance(phrases, list):
                self._send_json(400, {"error": "phrases must be a list"})
                return
            rate = str(payload.get("rate", "+0%")).strip()
            pitch = str(payload.get("pitch", "+0Hz")).strip()
            _prewarm_phrases_async(phrases, rate, pitch)
            self._send_json(200, {"queued": min(len(phrases), 60)})
        except Exception as exc:
            self._send_json(400, {"error": str(exc)})

    def _handle_learn(self):
        try:
            raw = self._read_body_capped(16384)
            payload = json.loads(raw.decode("utf-8"))
            text = str(payload.get("text", "")).strip()
            action = str(payload.get("action", "")).strip()
            params = payload.get("params") or {}
            res = learn_phrase(text, action, params)
            self._send_json(200, res)
        except Exception as exc:
            self._send_json(400, {"error": str(exc), "learned": False})

    def _handle_understand(self):
        try:
            raw = self._read_body_capped(32768)
            payload = json.loads(raw.decode("utf-8"))
            text = str(payload.get("text", "")).strip()
            context = payload.get("context") or {}
            history = payload.get("history") or []
            api_key = str(payload.get("apiKey", "")).strip()

            if not text:
                self._send_json(400, {"error": "Empty text"})
                return

            result = understand_hybrid(text[:500], context, api_key, history=history)
            # Auto-learn single-action AI resolutions so future recalls are instant (<1ms)
            if result and result.get("action") and result.get("action") not in ("unknown", "chat", "clarify"):
                actions = result.get("actions")
                if not isinstance(actions, list) or len(actions) <= 1:
                    learn_phrase(text, result["action"], result.get("params") or {})

            # Single round-trip optimization: inline Ava's MP3 right inside the AI response for chat/clarify replies!
            reply_text = str((result or {}).get("reply") or "").strip()
            act = (result or {}).get("action")
            if reply_text and act in ("chat", "clarify") and payload.get("includeAudio", True):
                try:
                    rate = str(payload.get("rate", "+0%")).strip()
                    pitch = str(payload.get("pitch", "+0Hz")).strip()
                    mp3_bytes, src = synthesize_mp3(reply_text[:600], DEFAULT_VOICE, rate, pitch)
                    if mp3_bytes:
                        result["audioBase64"] = base64.b64encode(mp3_bytes).decode("ascii")
                        result["audioSource"] = src
                except Exception:
                    pass

            self._send_json(200, result)
        except urllib.error.HTTPError as exc:
            self._send_json(502, {"error": f"Gemini HTTP {exc.code}", "action": "unknown"})
        except Exception as exc:
            self._send_json(503, {"error": str(exc), "action": "unknown"})

    def _send_json(self, status_code: int, obj: dict):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main():
    url = f"http://{HOST}:{PORT}"
    server = ThreadingHTTPServer((HOST, PORT), FocusKeepHandler)
    print("==============================================")
    print("  Focus Keep: Local Voice & Task Timer App    ")
    print("==============================================")
    print(f"  Running at : {url}")
    print(f"  Neural TTS : {'Enabled (edge-tts)' if _module_available('edge_tts') else 'Fallback (Browser Voice)'}")
    print("  Close this window or press Ctrl+C to stop.")
    print("")

    if os.environ.get("FOCUSKEEP_NO_BROWSER") != "1":
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    # Quietly pre-warm Ava's core phrases & local Whisper model in background so first wake has 0s cold-start lag
    threading.Thread(target=_prewarm_core_ava_phrases, daemon=True).start()
    threading.Thread(target=_prewarm_whisper_model, daemon=True).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Focus Keep server...")
    finally:
        SCREEN_KEEP_AWAKE.release()
        OS_VOICE_LISTENER.stop()
        SERVER_AUDIO_PLAYER.stop()
        AUDIO_DUCKER.restore_now()
        server.server_close()


if __name__ == "__main__":
    main()
