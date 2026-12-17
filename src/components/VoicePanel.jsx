import React, { useEffect, useState } from 'react';
import { Play, Square, Volume2, X } from 'lucide-react';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { isNaturalVoice } from '@/lib/voice';
import { NEURAL_VOICE } from '@/lib/neuralVoice';
import { buildNextLiftCue, buildNoLiftCue } from '@/lib/cues';

export default function VoicePanel({ primary = null, fromLiftName = null, onClose }) {
  const {
    audioEnabled,
    batterySaver,
    voiceOptions,
    voicesLoading,
    selectedProvider,
    selectedVoice,
    selectedVoiceKey,
    setSelectedVoice,
    speak,
    stopSpeaking,
    speechAvailable,
    neuralSupported,
    neuralVoiceState,
    prefetchNeuralCue,
    isCueReady,
  } = useDeviceConditions();
  const [status, setStatus] = useState(null);

  const cue = buildNextLiftCue({ primary, fromLiftName });
  const noOpenCue = buildNoLiftCue({ fromLiftName });
  const cueReady = selectedProvider !== 'kokoro' || (neuralVoiceState.status === 'ready' && isCueReady(cue));

  useEffect(() => {
    prefetchNeuralCue(cue);
  }, [cue, prefetchNeuralCue]);
  const neuralOptions = voiceOptions.filter((option) => option.provider === 'kokoro');
  const browserOptions = voiceOptions.filter((option) => option.provider === 'browser');
  const natural = selectedProvider === 'browser' && isNaturalVoice(selectedVoice);
  const canSpeak = speechAvailable || neuralSupported;

  const play = async (text, label) => {
    stopSpeaking();
    const readyNow = selectedProvider !== 'kokoro' || (neuralVoiceState.status === 'ready' && isCueReady(text));
    setStatus(selectedProvider === 'kokoro' && !readyNow
      ? 'Getting the voice ready. This can take a few seconds the first time.'
      : 'Preparing the voice…');
    const ok = await speak(text, { force: true });
    setStatus(ok
      ? `Playing the ${label}.`
      : 'Could not play the voice. Pick another voice and try again.');
  };

  const handleStop = () => {
    stopSpeaking();
    setStatus('Voice stopped.');
  };

  let hint;
  if (voicesLoading && voiceOptions.length === 0) {
    hint = 'Loading voices…';
  } else if (voiceOptions.length === 0) {
    hint = 'No voices found. Test cues use the default device voice.';
  } else if (selectedProvider === 'kokoro' && selectedVoice) {
    if (neuralVoiceState.status === 'loading') {
      hint = neuralVoiceState.percent !== null && neuralVoiceState.percent < 100
        ? `Loading ${selectedVoice.name}, the neural voice, for offline use (${neuralVoiceState.percent}%). This happens once.`
        : `Preparing ${selectedVoice.name}, the neural voice, for offline use. This happens once.`;
    } else if (neuralVoiceState.status === 'error') {
      hint = `${selectedVoice.name} could not start. Tap a test button or Start voice cues to try again. The device voice is used as a fallback.`;
    } else if (neuralVoiceState.status === 'idle') {
      hint = `${selectedVoice.name} is a neural voice made on your phone. It loads for offline use when you are online and the battery is above 20%.`;
    } else if (neuralVoiceState.status === 'ready') {
      hint = cueReady
        ? `${selectedVoice.name} is loaded and ready. It is a neural voice made on your phone. It sounds natural, is free and unlimited, and works offline.`
        : `${selectedVoice.name} is loaded. Preparing the next-lift cue so it plays at once.`;
    } else {
      hint = `${selectedVoice.name} is a neural voice made on your phone. It sounds natural, is free and unlimited, and works offline.`;
    }
  } else if (natural && selectedVoice) {
    hint = `${selectedVoice.name} is a device voice marked natural. It works offline too.`;
  } else if (neuralOptions.length > 0) {
    hint = `Tip: ${NEURAL_VOICE.name} and Michael are built-in neural voices. Pick Heart for a warm voice or Michael for a calm one.`;
  } else {
    hint = 'Tip: voices marked natural, neural, or enhanced sound the most realistic. Natural voices are listed first.';
  }

  return (
    <div data-testid="voice-panel" className="mt-4 border-t border-line pt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Volume2 className="h-4 w-4" /></span>
          <div className="min-w-0">
            <div className="text-sm font-bold text-ink">Voice settings</div>
            <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">
              Pick the voice for lift cues and test it here. Tests play even when voice cues are off.
            </p>
          </div>
        </div>
        <button
          type="button"
          data-testid="voice-panel-close"
          onClick={onClose}
          aria-label="Close voice settings"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {!canSpeak && !voicesLoading ? (
        <p data-testid="voice-unsupported" className="mt-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-xs font-medium text-muted">
          This browser cannot speak text. Try Chrome, Edge, or Safari on your phone or computer.
        </p>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="min-w-0 text-xs font-bold text-ink">
              Voice
              <select
                data-testid="voice-select"
                value={selectedVoiceKey}
                onChange={(event) => { setSelectedVoice(event.target.value); setStatus(null); }}
                disabled={voiceOptions.length === 0}
                className="field mt-1"
              >
                {voiceOptions.length === 0 ? (
                  <option value="">{voicesLoading ? 'Loading voices…' : 'No voices found. Default voice will be used.'}</option>
                ) : (
                  <>
                    {neuralOptions.length > 0 && (
                      <optgroup label="Neural voices · offline & unlimited">
                        {neuralOptions.map((option) => (
                          <option key={option.key} value={option.key}>{option.label}</option>
                        ))}
                      </optgroup>
                    )}
                    {browserOptions.length > 0 && (
                      <optgroup label="Device voices">
                        {browserOptions.map((option) => (
                          <option key={option.key} value={option.key}>{option.label}</option>
                        ))}
                      </optgroup>
                    )}
                  </>
                )}
              </select>
            </label>
            <button
              type="button"
              data-testid="voice-test-next"
              onClick={() => play(cue, 'next-lift cue')}
              className="btn-primary !min-h-[44px] !px-4 !py-2"
            >
              <Play className="h-4 w-4" />
              Test next lift
            </button>
          </div>

          <p data-testid="voice-quality-hint" className="mt-2 text-[11px] leading-relaxed text-muted">
            {hint}
          </p>

          <div className="mt-3 rounded-xl border border-line bg-surface px-3 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Next-lift cue</div>
            <p data-testid="voice-cue-preview" className="mt-1 text-xs font-medium leading-relaxed text-ink">“{cue}”</p>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="voice-test-no-lift"
              onClick={() => play(noOpenCue, 'no-open-lift cue')}
              className="btn-secondary !min-h-[44px] !px-3.5 !py-2"
            >
              <Play className="h-3.5 w-3.5" />
              Test no open lifts
            </button>
            <button
              type="button"
              data-testid="voice-stop"
              onClick={handleStop}
              className="btn-secondary !min-h-[44px] !px-3.5 !py-2"
            >
              <Square className="h-3.5 w-3.5" />
              Stop
            </button>
            {(!audioEnabled || batterySaver) && (
              <span className="text-[11px] font-medium text-muted">
                {batterySaver ? 'Voice cues are paused by battery saver.' : 'Voice cues are off. Turn them on to hear cues on the mountain.'}
              </span>
            )}
          </div>

          {status && (
            <p data-testid="voice-test-status" aria-live="polite" className="mt-2 text-[11px] font-semibold text-skytext">
              {status}
            </p>
          )}
        </>
      )}
    </div>
  );
}
